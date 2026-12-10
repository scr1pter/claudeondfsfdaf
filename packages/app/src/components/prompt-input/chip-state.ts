// The composer's chip state, lifted out of PromptInput's closure (COMPOSER 12.2) so today's chips and the Signature
// chips row (signature/composer) read one truth. Nothing here renders. The pure functions are unit-tested in
// chip-state.test.ts; the create* wrappers only add Solid memos and the one store the speed chip keeps.

import { createEffect, createMemo, on, type Accessor } from "solid-js"
import { createStore } from "solid-js/store"
import { modelVariantDescription, modelVariantLabel } from "@/context/model-variant"
import {
  MODES,
  modesFor,
  rememberMode,
  rememberedMode,
  sendMode,
  stickyMode,
  type Mode,
} from "@/features/research/research-model"

// ---------------------------------------------------------------------------------------------------------------
// Mode (access level): derived from plan mode and auto-accept, never stored (COMPOSER 4.1).

export type ComposerModeId = "manual" | "plan" | "full"

export type ComposerModeMeta = {
  id: ComposerModeId
  label: string
  description: string
  /** Today's hex, kept for the legacy chip. */
  dot: string
  /** The Signature token for the same dot. */
  token: string
}

export const COMPOSER_MODES: readonly ComposerModeMeta[] = [
  {
    id: "manual",
    label: "Manual",
    description: "Ask before editing files or running commands",
    dot: "#8a8595",
    token: "var(--vxs-dot-neutral)",
  },
  {
    id: "plan",
    label: "Plan",
    description: "Plan and explain only — no file changes",
    dot: "#9b6cff",
    token: "var(--vxs-dot-violet)",
  },
  {
    id: "full",
    label: "Full access",
    description: "Edit files, run commands, and use the browser without asking",
    dot: "#e6a15c",
    token: "var(--vxs-dot-full)",
  },
]

export function composerModeOf(plan: boolean, accepting: boolean): ComposerModeId {
  return plan ? "plan" : accepting ? "full" : "manual"
}

export function composerModeMeta(id: ComposerModeId) {
  return COMPOSER_MODES.find((mode) => mode.id === id) ?? COMPOSER_MODES[0]!
}

/** What a pick changes: plan mode on or off, and full access on or off (only toggled when it differs). */
export function composerModeChange(id: ComposerModeId) {
  return { plan: id === "plan", full: id === "full" }
}

type PermissionLike = {
  isAutoAccepting: (sessionID: string, directory?: string) => boolean
  isAutoAcceptingDirectory: (directory: string) => boolean
  toggleAutoAccept: (sessionID: string, directory: string) => void
  toggleAutoAcceptDirectory: (directory: string) => void
}

export function createComposerMode(input: {
  planMode: { enabled: () => boolean; setEnabled: (value: boolean) => void }
  permission: PermissionLike
  directory: Accessor<string>
  sessionID: Accessor<string | undefined>
}) {
  const accepting = createMemo(() => {
    const id = input.sessionID()
    if (!id) return input.permission.isAutoAcceptingDirectory(input.directory())
    return input.permission.isAutoAccepting(id, input.directory())
  })
  const setFullAccess = (on: boolean) => {
    if (accepting() === on) return
    const id = input.sessionID()
    if (id) input.permission.toggleAutoAccept(id, input.directory())
    else input.permission.toggleAutoAcceptDirectory(input.directory())
  }
  const value = createMemo(() => composerModeOf(input.planMode.enabled(), accepting()))
  const meta = createMemo(() => composerModeMeta(value()))
  // The order matters: plan mode is turned off before full access is turned on, and full access off before plan on.
  const set = (id: ComposerModeId) => {
    const change = composerModeChange(id)
    if (change.plan) {
      setFullAccess(false)
      input.planMode.setEnabled(true)
      return
    }
    input.planMode.setEnabled(false)
    setFullAccess(change.full)
  }
  return { value, meta, set, accepting, options: COMPOSER_MODES }
}

// ---------------------------------------------------------------------------------------------------------------
// Effort: today's variants list ("default" first, for the slider and the cycle command) and the Signature track
// (FRAME 8.2), five segments in the board's order Light, Default, Balanced, Extra, Max, mapped by label.

export const EFFORT_ORDER = ["Light", "Default", "Balanced", "Extra", "Max"] as const
export type EffortLabel = (typeof EFFORT_ORDER)[number]

export type EffortSegment = {
  label: EffortLabel
  /** The variant to set; undefined is the provider's default. */
  value: string | undefined
  lit: boolean
  current: boolean
}

/** Today's list: the UI-only "default" first, then the model's visible variants. */
export function effortVariants(list: readonly string[]) {
  return ["default", ...list]
}

export function effortIndexOf(variants: readonly string[], current: string | undefined) {
  const index = variants.indexOf(current ?? "default")
  return index < 0 ? 0 : index
}

/** The variant an index of today's list stands for; "default" becomes undefined. */
export function effortValueAt(variants: readonly string[], index: number) {
  const value = variants[Math.max(0, Math.min(index, variants.length - 1))]
  return value === "default" ? undefined : value
}

/**
 * The Signature segments for a model's variants. Each label appears once, in board order, and only when the model
 * offers it (Default always). Segments up to and including the current one are lit; at Max every segment is.
 */
export function effortSegments(list: readonly string[], current: string | undefined): EffortSegment[] {
  const byLabel = new Map<EffortLabel, string | undefined>([["Default", undefined]])
  for (const value of list) {
    const label = modelVariantLabel(value) as EffortLabel
    if (EFFORT_ORDER.includes(label) && !byLabel.has(label)) byLabel.set(label, value)
  }
  const currentLabel = modelVariantLabel(current) as EffortLabel
  const segments = EFFORT_ORDER.filter((label) => byLabel.has(label)).map((label) => ({
    label,
    value: byLabel.get(label),
  }))
  const at = segments.findIndex((segment) => segment.label === currentLabel)
  const max = currentLabel === "Max"
  return segments.map((segment, index) => ({
    ...segment,
    lit: max || (at >= 0 && index <= at),
    current: index === at,
  }))
}

export function createEffort(input: {
  list: Accessor<string[]>
  current: Accessor<string | undefined>
  set: (value: string | undefined) => void
}) {
  const variants = createMemo(() => effortVariants(input.list()))
  const index = createMemo(() => effortIndexOf(variants(), input.current()))
  const progress = createMemo(() => {
    const steps = variants().length - 1
    return steps <= 0 ? 0 : (index() / steps) * 100
  })
  // The lit run covers whole segments: the lowest level is one segment, not an
  // empty bar, because "low" is a setting rather than the absence of one.
  const fill = createMemo(() => {
    const total = variants().length
    return total <= 0 ? 0 : ((index() + 1) / total) * 100
  })
  const selectIndex = (value: number) => input.set(effortValueAt(variants(), value))
  const label = createMemo(() => modelVariantLabel(input.current()))
  const description = createMemo(() => modelVariantDescription(input.current()))
  const isMax = createMemo(() => label() === "Max")
  // Check provider variants directly: `variants` also includes the UI-only default option.
  const visible = createMemo(() => input.list().length > 0)
  const segments = createMemo(() => effortSegments(input.list(), input.current()))
  const select = (segment: Pick<EffortSegment, "value">) => input.set(segment.value)
  return { variants, index, progress, fill, selectIndex, label, description, isMax, visible, segments, select }
}

// ---------------------------------------------------------------------------------------------------------------
// Speed ("Mode" in today's copy): per session, Deep research sticky (COMPOSER 4.3). The rules stay in research-model.

export type SpeedMeta = (typeof MODES)[number]

export function speedMeta(mode: Mode): SpeedMeta {
  return MODES.find((item) => item.id === mode) ?? MODES[0]!
}

export function createSpeed(input: {
  sessionID: Accessor<string | undefined>
  directory: Accessor<string>
  /** The open session's messages, for the sticky Deep research rule. */
  messages: Accessor<Parameters<typeof stickyMode>[0]>
  /** The selected model runs on a server someone hosts (no Fast). */
  hosted: Accessor<boolean>
  /** The engine lists the research agent. */
  research: Accessor<boolean>
  /** Shell mode (a draft starting with "!"): no speed, no research. */
  shell: Accessor<boolean>
  storage: () => Parameters<typeof rememberedMode>[0]
}) {
  const [picked, setPicked] = createStore<Record<string, Mode>>({})
  const key = () => input.sessionID() ?? `new:${input.directory()}`
  const modes = createMemo(() => modesFor(input.hosted(), input.research()))
  const value = createMemo<Mode>(() => {
    const chosen = (() => {
      const mode = picked[key()]
      if (mode) return mode
      if (input.sessionID()) return stickyMode(input.messages()) ?? "normal"
      return rememberedMode(input.storage(), input.directory()) ?? "normal"
    })()
    return sendMode(chosen, input.hosted())
  })
  const set = (mode: Mode) => {
    setPicked(key(), mode)
    rememberMode(input.storage(), input.directory(), mode)
  }
  // The first message of a new session gives this composer its session: the mode picked for it stays.
  createEffect(
    on(
      () => input.sessionID(),
      (id, previous) => {
        if (!id || previous !== undefined) return
        const mode = picked[`new:${input.directory()}`]
        if (mode && !picked[id]) setPicked(id, mode)
      },
      { defer: true },
    ),
  )
  const meta = createMemo(() => speedMeta(value()))
  const researching = createMemo(() => value() === "research" && !input.shell())
  return { modes, value, set, meta, researching }
}

// ---------------------------------------------------------------------------------------------------------------
// Send, Queue, Stop (FRAME 7.4): one truth for today's button and the Signature one.

export type SendKind = "send" | "queue" | "stop" | "run"

export function sendKind(input: { working: boolean; blank: boolean; queueing: boolean; shell: boolean }): SendKind {
  if (input.working && input.blank) return "stop"
  if (input.queueing) return "queue"
  return input.shell ? "run" : "send"
}

export function createSendState(input: {
  /** The draft's text, joined. */
  text: Accessor<string>
  images: Accessor<number>
  comments: Accessor<number>
  working: Accessor<boolean>
  shell: Accessor<boolean>
  /** Whether Enter queues this draft instead of steering (Alt not held). */
  queues: (text: string) => boolean
}) {
  const blank = createMemo(() => input.text().trim().length === 0 && input.images() === 0 && input.comments() === 0)
  const stopping = createMemo(() => input.working() && blank())
  // While the agent is busy, Enter either steers the running turn or queues the message; slash commands and shell input
  // always queue. Surface which one Enter does as "Send" or "Queue".
  const queueing = createMemo(() => {
    if (!input.working() || blank()) return false
    return input.queues(input.text())
  })
  const kind = createMemo(() =>
    sendKind({ working: input.working(), blank: blank(), queueing: queueing(), shell: input.shell() }),
  )
  const disabled = createMemo(() => !input.working() && blank())
  return { blank, stopping, queueing, kind, disabled }
}
