// Pure state machine for the permission UI.
//
// Lives outside the JSX component so it can be tested independently. The
// machine has three stages:
//
//   permission → initial view with Allow once / Always / Reject options
//   always     → confirmation step (Confirm / Cancel)
//   reject     → text input for rejection message
//
// permissionRun() is the main transition: given the current state and the
// selected option, it returns a new state and optionally a PermissionReply
// to send to the SDK. The component calls this on enter/click.
//
// permissionInfo() extracts display info (icon, title, lines, diff) from
// the request, delegating to tool.ts for tool-specific formatting.
import type { PermissionRequest } from "@vectordevai/sdk/v2"
import { PermissionV2 } from "@vectordevai/core/permission"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { canApproveOnce, connectedWriteDetails, oneTimePermissionReply } from "@vectordevai/tui/connect-presentation"
import type { PermissionReply } from "./types"
import { toolPath, toolPermissionInfo } from "./tool"

type Dict = Record<string, unknown>

export type PermissionStage = "permission" | "always" | "reject"
export type PermissionOption = "once" | "always" | "reject" | "confirm" | "cancel"

export type PermissionBodyState = {
  requestID: string
  stage: PermissionStage
  selected: PermissionOption
  message: string
  submitting: boolean
  allowOnce: boolean
  allowAlways: boolean
}

export type PermissionInfo = {
  icon: string
  title: string
  lines: string[]
  diff?: string
  file?: string
}

export type PermissionStep = {
  state: PermissionBodyState
  reply?: PermissionReply
}

function dict(v: unknown): Dict {
  if (!v || typeof v !== "object" || Array.isArray(v)) {
    return {}
  }

  return { ...v }
}

function text(v: unknown): string {
  return typeof v === "string" ? v : ""
}

function data(request: PermissionRequest): Dict {
  const meta = dict(request.metadata)
  return {
    ...meta,
    ...dict(meta.input),
  }
}

function patterns(request: PermissionRequest): string[] {
  return request.patterns.filter((item): item is string => typeof item === "string")
}

export function createPermissionBodyState(
  request: Pick<PermissionRequest, "id" | "permission" | "always" | "metadata">,
): PermissionBodyState {
  const allowOnce = canApproveOnce(request)
  return {
    requestID: request.id,
    stage: "permission",
    selected: allowOnce ? "once" : "reject",
    message: "",
    submitting: false,
    allowOnce,
    allowAlways: PermissionV2.canAlwaysApprove(request.permission, request.always),
  }
}

export function permissionOptions(state: PermissionBodyState): PermissionOption[] {
  if (state.stage === "permission") {
    if (!state.allowOnce) return ["reject"]
    return state.allowAlways ? ["once", "always", "reject"] : ["once", "reject"]
  }

  if (state.stage === "always" && state.allowAlways) {
    return ["confirm", "cancel"]
  }

  return []
}

/** What the prompt shows of a request, with the characters a terminal would act on or hide spelled out. */
export function permissionInfo(request: PermissionRequest): PermissionInfo {
  const info = describe(request)
  return { ...info, title: PermissionPolicy.readable(info.title), lines: info.lines.map(PermissionPolicy.readable) }
}

function describe(request: PermissionRequest): PermissionInfo {
  const write = connectedWriteDetails(request)
  if (write) {
    return {
      icon: "↔",
      title: "Apply review fixes",
      lines: [write.description],
      diff: write.diff,
    }
  }

  const pats = patterns(request)
  const input = data(request)
  const info = toolPermissionInfo(request.permission, input, dict(request.metadata), pats)
  if (info) {
    const link = PermissionPolicy.readLink(request)
    return link ? { ...info, lines: [...info.lines, `${link.name} is a link to ${link.target}`] } : info
  }

  if (request.permission === "external_directory") {
    const meta = dict(request.metadata)
    const raw = text(meta.parentDir) || text(meta.filepath) || pats[0] || ""
    const dir = raw.includes("*") ? raw.slice(0, raw.indexOf("*")).replace(/[\\/]+$/, "") : raw
    return {
      icon: "←",
      title: `Access external directory ${toolPath(dir, { home: true })}`,
      lines: pats.map((item) => `- ${item}`),
    }
  }

  if (request.permission === "doom_loop") {
    return {
      icon: "⟳",
      title: "Continue after repeated failures",
      lines: ["This keeps the session running despite repeated failures."],
    }
  }

  return {
    icon: "⚙",
    title: `Call tool ${request.permission}`,
    lines: [`Tool: ${request.permission}`],
  }
}

export function permissionAlwaysLines(request: PermissionRequest): string[] {
  if (request.always.length === 1 && request.always[0] === "*") {
    return [`This will allow ${request.permission} until Vector is restarted.`]
  }

  return [
    "This will allow the following patterns until Vector is restarted.",
    ...request.always.map((item) => `- ${PermissionPolicy.readable(item)}`),
    ...(PermissionPolicy.allowsByName(request.permission, request.always) ? [PermissionPolicy.BY_NAME_ASKS] : []),
  ]
}

export function permissionLabel(option: PermissionOption): string {
  if (option === "once") return "Allow once"
  if (option === "always") return "Allow always"
  if (option === "reject") return "Reject"
  if (option === "confirm") return "Confirm"
  return "Cancel"
}

export function permissionReply(requestID: string, reply: PermissionReply["reply"], message?: string): PermissionReply {
  return {
    requestID,
    reply,
    ...(message && message.trim() ? { message: message.trim() } : {}),
  }
}

export function permissionShift(state: PermissionBodyState, dir: -1 | 1): PermissionBodyState {
  const list = permissionOptions(state)
  if (list.length === 0) {
    return state
  }

  const idx = Math.max(0, list.indexOf(state.selected))
  const selected = list[(idx + dir + list.length) % list.length]
  return {
    ...state,
    selected,
  }
}

export function permissionHover(state: PermissionBodyState, option: PermissionOption): PermissionBodyState {
  return {
    ...state,
    selected: option,
  }
}

export function permissionRun(
  state: PermissionBodyState,
  request: PermissionRequest,
  option: PermissionOption,
): PermissionStep {
  if (state.submitting || state.requestID !== request.id) {
    return { state }
  }

  if (state.stage === "permission") {
    if (option === "always") {
      if (!state.allowAlways) return { state }
      return {
        state: {
          ...state,
          stage: "always",
          selected: "confirm",
        },
      }
    }

    if (option === "reject") {
      return {
        state: {
          ...state,
          stage: "reject",
          selected: "reject",
        },
      }
    }

    if (option !== "once" || !state.allowOnce) return { state }
    const reply = oneTimePermissionReply(request)
    return reply ? { state, reply } : { state }
  }

  if (state.stage !== "always" || !state.allowAlways) {
    return { state }
  }

  if (option === "cancel") {
    return {
      state: {
        ...state,
        stage: "permission",
        selected: "always",
      },
    }
  }

  return {
    state,
    reply: permissionReply(request.id, "always"),
  }
}

export function permissionReject(state: PermissionBodyState, requestID: string): PermissionReply | undefined {
  if (state.submitting) {
    return undefined
  }

  return permissionReply(requestID, "reject", state.message)
}

export function permissionCancel(state: PermissionBodyState): PermissionBodyState {
  return {
    ...state,
    stage: "permission",
    selected: "reject",
  }
}

export function permissionEscape(state: PermissionBodyState): PermissionBodyState {
  if (state.stage === "always") {
    return {
      ...state,
      stage: "permission",
      selected: "always",
    }
  }

  return {
    ...state,
    stage: "reject",
    selected: "reject",
  }
}
