export * as Plan from "./plan"

import { Option } from "effect"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import type { SessionV1 } from "@vectordevai/schema/session-v1"
import { MessageOrder } from "./message-order"

export type State = "empty" | "drafting" | "ready" | "running" | "done" | "stopped"

export type View = {
  state: State
  plan?: SessionPlan.Plan
  /** By step id. A step no entry names is pending. */
  status: Record<string, SessionPlan.StepStatus>
  /** By step id: the sub-step a step has reached, when the agent named one. */
  reached: Record<string, number>
  /** The step that runs, or the one a stopped run ended at. */
  current?: string
  /** The readable copy of the plan on disk. */
  file?: string
  /** The message that approved the plan, and when. */
  approved?: { messageID: string; at: number; mode?: SessionPlan.Mode }
  /** Files changed by the edit tools since the approval, relative to `root`, first change first. */
  changed: string[]
  /** Every version of this plan, oldest first, the current one last. `edit`: the person's change of the one before. */
  versions: { version: string; messageID: string; at: number; plan: SessionPlan.Plan; edit?: boolean }[]
  /** The newest plan request. */
  request?: string
}

type Message = {
  readonly info: {
    readonly id: string
    readonly role: "user" | "assistant"
    readonly agent?: string
    readonly time: { readonly created: number }
  }
  readonly parts: readonly Part[]
}
// Only what the fold reads, so both the engine's messages and the client's own message types fit.
type Part = {
  readonly id: string
  readonly type: string
  readonly text?: string
  readonly synthetic?: boolean
  readonly metadata?: Readonly<Record<string, unknown>>
  readonly tool?: string
  readonly state?: SessionV1.ToolPart["state"] | Readonly<{ status: string; input?: unknown; metadata?: unknown }>
}

type Run = {
  plan?: SessionPlan.Plan
  file?: string
  status: Record<string, SessionPlan.StepStatus>
  reached: Record<string, number>
  approved?: View["approved"]
  /** The owner's own message after a ready plan: `plan_step` turns it into the approval. */
  typed?: { messageID: string; at: number }
  drafting: boolean
  request?: string
  changed: string[]
  versions: View["versions"]
}

const NOTHING: Run = { status: {}, reached: {}, drafting: false, changed: [], versions: [] }

/**
 * Works the plan out from the conversation, so a restart, a second window and another computer agree. Anything it
 * cannot read is skipped. `revert` hides the message an undo starts at and everything after it.
 */
export function fold(input: {
  messages: readonly Message[]
  working: boolean
  revert?: { messageID: string; partID?: string }
  /** The project folder; changed files inside it are listed relative to it. */
  root?: string
}): View {
  const run = visible(input.messages, input.revert).reduce(
    (state, message) => (message.info.role === "user" ? user(state, message) : assistant(state, message, input.root)),
    NOTHING,
  )
  const state = stateOf(run, input.working)
  const next = run.approved && state !== "done" ? run.plan && currentOf(run.plan, run.status) : undefined
  return {
    state,
    status: run.status,
    reached: run.reached,
    changed: run.changed,
    versions: run.versions,
    ...(run.plan ? { plan: run.plan } : {}),
    ...(run.file ? { file: run.file } : {}),
    ...(run.approved ? { approved: run.approved } : {}),
    ...(run.request ? { request: run.request } : {}),
    ...(next ? { current: next } : {}),
  }
}

/** The op a user message carries, from its first readable marker. */
export function opOf(parts: readonly Omit<Part, "id">[]) {
  return parts
    .flatMap((part) =>
      part.type === "text" && part.metadata && Object.hasOwn(part.metadata, SessionPlan.KEY)
        ? Option.toArray(SessionPlan.decodeOp(part.metadata[SessionPlan.KEY]))
        : [],
    )
    .at(0)
}

/** Whether the person wrote this message. Vector's own notes (a finished helper, a compaction) are not them speaking. */
export function spoken(parts: readonly Omit<Part, "id">[]) {
  return !parts.every((part) => part.type === "compaction" || (part.type === "text" && part.synthetic))
}

/**
 * Whether the person is planning, by these messages: they asked for a plan here, and what they wrote last went to the
 * plan agent. Vector's own notes do not count, nor does a quick reply ("thanks"), which stays with the work before it.
 */
export function planning(
  messages: readonly {
    readonly info: { readonly role: string; readonly agent?: string }
    readonly parts: readonly Omit<Part, "id">[]
  }[],
) {
  const wrote = messages.findLast(
    (message) => message.info.role === "user" && message.info.agent !== "quick" && spoken(message.parts),
  )
  return (
    wrote?.info.agent === "plan" &&
    messages.some((message) => message.info.role === "user" && opOf(message.parts) !== undefined)
  )
}

/** Whether every step of an approved plan is done or skipped. */
export function finished(plan: SessionPlan.Plan, status: View["status"]) {
  return plan.steps.every((step) => status[step.id] === "done" || status[step.id] === "skipped")
}

/** The distinct files a plan names. */
export function files(plan: Pick<SessionPlan.Plan, "steps">) {
  return [...new Set(plan.steps.flatMap((step) => step.files.map((file) => file.path)))]
}

export function done(view: Pick<View, "plan" | "status">) {
  return view.plan?.steps.filter((step) => ["done", "skipped"].includes(view.status[step.id] ?? "")).length ?? 0
}

export function summary(view: View): SessionPlan.Summary | undefined {
  // An edit counts only on top of the plan it changed, so a reader needs the messages from the agent's own version on.
  const held = view.versions.findLast((item) => !item.edit)
  if (view.state === "drafting" && view.request)
    return {
      state: "drafting",
      // The plan that still waits when no new one comes: the turn answered in words, or was stopped.
      ...(view.plan && !view.approved ? { version: view.plan.version } : {}),
      steps: 0,
      files: 0,
      done: 0,
      messageID: held?.messageID ?? view.request,
    }
  if (!view.plan || !held || view.state === "empty" || view.state === "drafting") return undefined
  return {
    // An idle session tells its reader that a running plan has stopped.
    state: view.state === "stopped" ? "running" : view.state,
    version: view.plan.version,
    title: view.plan.title,
    steps: view.plan.steps.length,
    files: files(view.plan).length,
    done: done(view),
    messageID: held.messageID,
    ...(view.file ? { file: view.file } : {}),
  }
}

/** The plan as a document. The agent's text is written as it is; nothing here is read back. */
export function markdown(plan: SessionPlan.Plan) {
  const steps = plan.steps.map((step, index) =>
    [
      `${index + 1}. **${line(step.title)}**`,
      ...(step.description ? [indent(step.description)] : []),
      ...(step.files.length
        ? [
            indent(
              `Files: ${step.files.map((file) => `\`${line(file.path)}\`${file.isNew ? " (new)" : ""}`).join(", ")}`,
            ),
          ]
        : []),
      ...step.substeps.map((item) => indent(`- ${item.command ? `\`${line(item.text)}\`` : line(item.text)}`)),
    ].join("\n"),
  )
  return (
    [`# ${line(plan.title)}`, ...(plan.goal ? ["## Goal", plan.goal] : []), "## Steps", ...steps].join("\n\n") + "\n"
  )
}

/** One sentence for the conversation. Steps are named by the numbers the person saw before the edit. */
export function describeEdit(before: SessionPlan.Plan, after: SessionPlan.Plan) {
  const next = new Map(after.steps.map((step) => [step.id, step]))
  const numbered = before.steps.map((step, index) => ({ step, number: index + 1, now: next.get(step.id) }))
  const renamed = numbered.filter((item) => item.now && item.now.title !== item.step.title)
  const changed = numbered.filter(
    (item) => item.now && item.now.title === item.step.title && content(item.now) !== content(item.step),
  )
  const removed = numbered.filter((item) => !item.now)
  const added = after.steps.filter((step) => !before.steps.some((old) => old.id === step.id)).length
  const kept = after.steps.filter((step) => before.steps.some((old) => old.id === step.id)).map((step) => step.id)
  const moved = numbered.flatMap((item) => (item.now ? [item.step.id] : [])).some((id, index) => id !== kept[index])
  const parts = [
    ...(renamed.length ? [`renamed ${named(renamed)}`] : []),
    ...(changed.length ? [`changed ${named(changed)}`] : []),
    ...(removed.length ? [`removed ${named(removed)}`] : []),
    ...(added ? [`added ${added} ${added === 1 ? "step" : "steps"}`] : []),
    ...(moved ? ["reordered the steps"] : []),
  ]
  return parts.length ? `Edited the plan: ${parts.join(", ")}.` : "Edited the plan."
}

/** What an undo leaves: nothing from the message it starts at on, or that message up to the part it starts at. */
export function visible<
  Item extends {
    readonly info: Pick<Message["info"], "id" | "time">
    readonly parts: readonly { readonly id: string }[]
  },
>(messages: readonly Item[], revert: { messageID: string; partID?: string } | undefined): readonly Item[] {
  if (!revert) return messages
  const order = MessageOrder.to(messages, revert.messageID)
  return messages.flatMap((message) => {
    if (order(message) < 0) return [message]
    if (message.info.id !== revert.messageID || !revert.partID) return []
    const index = message.parts.findIndex((part) => part.id === revert.partID)
    return index < 0 ? [message] : [{ ...message, parts: message.parts.slice(0, index) }]
  })
}

function user(state: Run, message: Message): Run {
  const op = opOf(message.parts)
  const at = message.info.time.created
  const messageID = message.info.id
  if (!op) {
    if (!spoken(message.parts)) return state
    // A quick "thanks", or a file for the plan agent, leaves the plan it is writing to be written.
    const beside = message.info.agent === "plan" || message.info.agent === "quick"
    return { ...state, drafting: state.drafting && beside, typed: undefined }
  }
  if (op.op === "request") return { ...state, drafting: true, typed: undefined, request: messageID }
  if (op.op === "discard") return NOTHING
  if (op.op === "edit") {
    if (state.approved || state.plan?.version !== op.base || op.plan.version === op.base) return state
    return written(state, op.plan, { messageID, at, edit: true }, state.file)
  }
  if (op.op === "continue") return state.approved ? { ...state, drafting: false } : state
  if (!state.plan || state.plan.version !== op.version || state.approved) return state
  if (op.op === "typed") return { ...state, drafting: false, typed: { messageID, at } }
  return { ...state, drafting: false, typed: undefined, approved: { messageID, at, mode: op.mode } }
}

function assistant(state: Run, message: Message, root: string | undefined): Run {
  return message.parts.reduce((run, part) => {
    if (part.type !== "tool" || part.state?.status !== "completed") return run
    const metadata = part.state.metadata
    if (part.tool === "plan_write") {
      const value = Option.getOrUndefined(SessionPlan.decodeWritten(metadata))
      if (!value) return run
      return written(run, value.plan, { messageID: message.info.id, at: message.info.time.created }, value.file)
    }
    if (part.tool === "plan_step") return stepped(run, metadata)
    if (!run.approved) return run
    const paths = touched(part.tool, part.state.input, metadata).map((path) => relative(path, root))
    if (paths.length === 0) return run
    return { ...run, changed: [...new Set([...run.changed, ...paths])] }
  }, state)
}

function written(
  state: Run,
  plan: SessionPlan.Plan,
  from: { messageID: string; at: number; edit?: boolean },
  file?: string,
): Run {
  return {
    ...NOTHING,
    plan,
    ...(file ? { file } : {}),
    ...(state.request ? { request: state.request } : {}),
    versions: [...state.versions, { version: plan.version, plan, ...from }],
  }
}

function stepped(state: Run, metadata: unknown): Run {
  const value = Option.getOrUndefined(SessionPlan.decodeProgress(isRecord(metadata) ? metadata.planStep : undefined))
  const approved = state.approved ?? state.typed
  if (!value || !approved || !state.plan || state.plan.version !== value.version) return state
  if (!state.plan.steps.some((step) => step.id === value.step)) return state
  // An agent that starts the next step without closing the last one has moved on from it.
  const closed =
    value.status === "running"
      ? Object.fromEntries(
          Object.entries(state.status).map(([id, status]) => [id, status === "running" ? ("done" as const) : status]),
        )
      : state.status
  return {
    ...state,
    approved,
    typed: undefined,
    status: { ...closed, [value.step]: value.status },
    reached: value.substep === undefined ? state.reached : { ...state.reached, [value.step]: value.substep },
  }
}

function stateOf(run: Run, working: boolean): State {
  if (run.drafting && working) return "drafting"
  if (!run.plan) return "empty"
  if (!run.approved) return "ready"
  if (finished(run.plan, run.status)) return "done"
  return working ? "running" : "stopped"
}

function currentOf(plan: SessionPlan.Plan, status: View["status"]) {
  return (
    plan.steps.find((step) => status[step.id] === "running") ??
    plan.steps.find((step) => !["done", "skipped"].includes(status[step.id] ?? ""))
  )?.id
}

/** The files a finished or running edit tool names. Commands are not read: their changes cannot be known from here. */
export function touched(tool: string | undefined, input: unknown, metadata: unknown): string[] {
  if (tool === "write" || tool === "edit")
    return isRecord(input) && typeof input.filePath === "string" ? [input.filePath] : []
  if (tool !== "apply_patch" || !isRecord(metadata) || !Array.isArray(metadata.files)) return []
  return metadata.files.flatMap((file: unknown) => {
    if (!isRecord(file)) return []
    const path = file.movePath ?? file.filePath ?? file.relativePath
    return typeof path === "string" ? [path] : []
  })
}

/** A path as the plan writes it: relative to the project, with forward slashes. */
export function relative(path: string, root: string | undefined) {
  const file = path.replaceAll("\\", "/")
  const base = root?.replaceAll("\\", "/").replace(/\/+$/, "")
  return base && file.startsWith(`${base}/`) ? file.slice(base.length + 1) : file.replace(/^\.\//, "")
}

function content(step: SessionPlan.Step) {
  return JSON.stringify([
    step.description,
    step.files.map((file) => [file.path, file.isNew]),
    step.substeps.map((item) => [item.text, item.command === true]),
  ])
}

function named(items: readonly { number: number }[]) {
  const numbers = items.map((item) => String(item.number))
  if (numbers.length === 1) return `step ${numbers[0]}`
  return `steps ${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)}`
}

const line = (text: string) => text.replace(/\s+/g, " ").trim()
const indent = (text: string) =>
  text
    .split("\n")
    .map((item) => `   ${item}`)
    .join("\n")

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
