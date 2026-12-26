// The composer chips' logic, lifted out of the PromptInput closure so today's chips and the Signature row read one
// truth: the access mode (Manual, Plan, Full access), the effort level, the speed, and what the send button does.
// The pure rules sit beside the reactive wrappers, so they are tested without a browser.

import type { Message, Part } from "@vectordevai/sdk/v2/client"
import { createEffect, createMemo, on, type Accessor } from "solid-js"
import { createStore } from "solid-js/store"
import { BUDGET_STOP_CONTINUE_PROMPT } from "@/components/budget-stop-copy"
import { modelVariantDescription, modelVariantLabel } from "@/context/model-variant"
import type { ManualAsks } from "@/context/permission"
import {
  AGENT,
  MODES,
  WRAP_UP,
  browserStorage,
  modeMessage,
  modesFor,
  rememberMode,
  rememberedMode,
  sendMode,
  stickyMode,
  type Mode,
  type ModeStorage,
} from "@/features/research/research-model"
import { browser } from "@/signature/i18n/browser"

// ---------------------------------------------------------------------------------------------------------------
// Access mode

export type ComposerMode = "manual" | "plan" | "full"

// The approval modes, mapped onto Vector's real state: plan mode and auto-accept (full access).
export const COMPOSER_MODES: readonly {
  readonly id: ComposerMode
  readonly label: string
  readonly description: string
  readonly dot: string
  readonly disabled?: boolean
}[] = [
  {
    id: "manual",
    label: "Manual",
    description: "Ask before editing files or running commands",
    dot: "#8a8595",
  },
  { id: "plan", label: "Plan", description: "Plan and explain only — no file changes", dot: "#9b6cff" },
  {
    id: "full",
    label: "Full access",
    description: "Edit files, run commands, and use the browser without asking",
    dot: "#e6a15c",
  },
]

// What Manual says where it does not ask by itself.
const MANUAL_ABOUT = {
  rules: "Ask only where your permission settings say so",
  nothing: "Your settings file allows everything without asking",
}

// What the box says beside its mode until the engine has answered.
const MODE_PENDING = {
  manual: "Switching to Manual…",
  full: "Switching to Full access…",
  reading: "Checking the mode…",
}

/** The mode is derived, never stored: plan mode wins over auto-accept. */
export function composerModeOf(plan: boolean, accepting: boolean): ComposerMode {
  if (plan) return "plan"
  return accepting ? "full" : "manual"
}

/** What a mode means for the two real switches. */
export function composerModeTarget(mode: ComposerMode) {
  return { plan: mode === "plan", accepting: mode === "full" }
}

export function createComposerMode(input: {
  plan: Accessor<boolean>
  setPlan: (enabled: boolean) => void
  accepting: Accessor<boolean>
  /** What the person chose, where the engine has yet to take it; `accepting` when left out. */
  wanted?: Accessor<boolean>
  /** Sets auto-accept for the session, or for the directory before a session exists. */
  toggleAccepting: (enabled: boolean) => void
  /** What Manual asks here; "mode" when left out. */
  asks?: Accessor<ManualAsks>
  /** What the mode on screen waits for, as the permission context says it. */
  pending?: Accessor<keyof typeof MODE_PENDING | undefined>
}) {
  const asks = () => input.asks?.() ?? "mode"
  const value = createMemo(() => composerModeOf(input.plan(), input.accepting() || asks() === "nothing"))
  const options = createMemo(() => {
    const manual = asks()
    if (manual === "mode") return COMPOSER_MODES
    return COMPOSER_MODES.map((mode) =>
      mode.id === "manual" ? { ...mode, description: MANUAL_ABOUT[manual], disabled: manual === "nothing" } : mode,
    )
  })
  return {
    options,
    value,
    meta: createMemo(() => options().find((mode) => mode.id === value()) ?? options()[0]!),
    /** Words for the busy mark, while the mode on screen is not the engine's last word. */
    busy: createMemo(() => {
      const pending = input.pending?.()
      return pending && value() !== "plan" && asks() !== "nothing" ? MODE_PENDING[pending] : undefined
    }),
    set(mode: ComposerMode) {
      const target = composerModeTarget(mode)
      // Plan leaves full access first, and full access leaves plan first, so the two are never on together.
      if (target.plan) {
        if (input.accepting() || input.wanted?.()) input.toggleAccepting(false)
        input.setPlan(true)
        return
      }
      input.setPlan(false)
      // A pick is passed on even where the box says that mode already: nobody may have told the engine.
      input.toggleAccepting(target.accepting)
    },
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Effort

/** The Signature track's order. Today's slider keeps the list order, with "default" first. */
export const EFFORT_ORDER = ["Light", "Default", "Balanced", "Extra", "Max"] as const

/** The UI's own "default" option, then the model's variants. */
export function effortVariants(list: readonly string[]) {
  return ["default", ...list]
}

export function effortIndex(variants: readonly string[], current: string | undefined) {
  const index = variants.indexOf(current ?? "default")
  return index < 0 ? 0 : index
}

/** How far along the track the thumb sits, 0 to 100. */
export function effortProgress(variants: readonly string[], index: number) {
  const steps = variants.length - 1
  return steps <= 0 ? 0 : (index / steps) * 100
}

/** The lit run covers whole segments: the lowest level is one segment, not an empty bar. */
export function effortFill(variants: readonly string[], index: number) {
  return variants.length <= 0 ? 0 : ((index + 1) / variants.length) * 100
}

/** The variant a slider position or a segment stands for; undefined is the provider's default. */
export function effortValueAt(variants: readonly string[], index: number) {
  const value = variants[Math.max(0, Math.min(index, variants.length - 1))]
  return value === "default" ? undefined : value
}

export type EffortSegment = {
  label: string
  /** The variant this segment sets; undefined is the provider's default. */
  value: string | undefined
  /** Its place in `effortVariants`, which is what `select` takes. */
  index: number
  checked: boolean
  /** Lit segments run from the first up to the current one; at Max every segment is lit. */
  lit: boolean
}

/**
 * The segments in board order (Light, Default, Balanced, Extra, Max), mapped by label, so a click writes the same
 * variant the slider and the cycle command do. Levels the model does not have are left out; a variant with a label
 * of its own keeps its place after the known ones.
 */
export function effortSegments(list: readonly string[], current: string | undefined): EffortSegment[] {
  const variants = effortVariants(list)
  const rank = (label: string) => {
    const index = (EFFORT_ORDER as readonly string[]).indexOf(label)
    return index < 0 ? EFFORT_ORDER.length : index
  }
  const ordered = variants
    .map((value, index) => ({ label: modelVariantLabel(value), value: value === "default" ? undefined : value, index }))
    .filter((item, index, all) => all.findIndex((other) => other.label === item.label) === index)
    .sort((a, b) => rank(a.label) - rank(b.label) || a.index - b.index)
  const label = modelVariantLabel(current)
  const at = Math.max(
    0,
    ordered.findIndex((item) => item.label === label),
  )
  return ordered.map((item, index) => ({ ...item, checked: index === at, lit: index <= at }))
}

export function createEffort(variant: {
  list: () => string[]
  current: () => string | undefined
  set: (value: string | undefined) => void
}) {
  const variants = createMemo(() => effortVariants(variant.list()))
  const index = createMemo(() => effortIndex(variants(), variant.current()))
  const label = createMemo(() => modelVariantLabel(variant.current()))
  return {
    variants,
    index,
    progress: createMemo(() => effortProgress(variants(), index())),
    fill: createMemo(() => effortFill(variants(), index())),
    select: (next: number) => variant.set(effortValueAt(variants(), next)),
    label,
    description: createMemo(() => modelVariantDescription(variant.current())),
    isMax: createMemo(() => label() === "Max"),
    // Check provider variants directly: `variants` also includes the UI-only default option.
    visible: createMemo(() => variant.list().length > 0),
    segments: createMemo(() => effortSegments(variant.list(), variant.current())),
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Speed

/** The speed a composer shows: what was picked here, else what the session or the repository remembers. */
export function chosenSpeed(input: {
  picked: Mode | undefined
  sessionID: string | undefined
  messages: readonly Message[]
  remembered: Mode | undefined
  hosted: boolean
}): Mode {
  const chosen =
    input.picked ?? (input.sessionID ? (stickyMode(input.messages) ?? "normal") : (input.remembered ?? "normal"))
  return sendMode(chosen, input.hosted)
}

/**
 * A speed picked here, at `at` on this computer's clock. `after`: when the engine had written the last message of the conversation by then, if they had
 * been read. The time and not the ID: older ones are read later, the last can be undone, and an ID need not sort by time.
 */
export type SpeedPick = { speed: Mode; at: number; after?: number }

/**
 * When the person said a message that this window sends, or that left the queue all windows of this computer share: it
 * can leave after another pick. 0 for one said in this window, which never undoes a pick made in it.
 */
export const saidAt = new Map<string, number>()

/** Notes a message this window sends, before it is on screen. What was queued in another window is noted already. */
export const sendsHere = (messageID: string) => void (saidAt.has(messageID) || saidAt.set(messageID, 0))

/** The words that a button of the app sends to go on with a run. */
const BUTTONS = new Set([WRAP_UP, BUDGET_STOP_CONTINUE_PROMPT, browser["vxs.browser.giveBack.message"]])

/** What the engine or a button wrote to go on with a run, and a command line, say nothing about the speed. */
const asks = (parts: readonly Part[] | undefined) =>
  !!parts?.some(
    (part) => part.type !== "compaction" && !(part.type === "text" && (part.synthetic || BUTTONS.has(part.text))),
  )

// The speed each session was started with. Its page has another composer than the one its first message was written in.
const begun = new Map<string, SpeedPick>()

/**
 * The speed is per session. Deep research is sticky: a session whose latest request went to the research agent stays
 * in it, and a new session starts in it when it was the last mode picked in this repository. Normal, Quick and Fast
 * last until the composer changes session.
 */
export function createSpeed(input: {
  sessionID: Accessor<string | undefined>
  directory: Accessor<string>
  /** The selected model runs on a server someone hosts: Fast is hidden and sent as Normal. */
  hosted: Accessor<boolean>
  research: Accessor<boolean>
  /** Nothing until they are read. */
  messages: (sessionID: string) => readonly Message[] | undefined
  /** Terminal mode: research is off while the draft is a shell command. */
  shell: Accessor<boolean>
  storage?: () => ModeStorage | undefined
  /** The new design (`on`): what was picked here before the page was built again. */
  left?: {
    on: () => boolean
    get: () => SpeedPick | undefined
    set: (pick: SpeedPick | undefined) => void
    parts: (messageID: string) => readonly Part[] | undefined
  }
}) {
  const storage = input.storage ?? browserStorage
  const [picked, setPicked] = createStore<Record<string, SpeedPick | undefined>>({})
  const key = () => input.sessionID() ?? `new:${input.directory()}`
  // A phone or another window can go on in the conversation. Its newer message then says whether this is Deep research,
  // which runs long and costs more than an answer, and not what was picked here before it.
  const chosen = () => {
    const made = picked[key()] ?? input.left?.get()
    const pick = made ?? begun.get(key())
    const sessionID = input.sessionID()
    const left = input.left
    // Today's design holds what was picked on the page. The speed a conversation was started with gives way in both.
    if (pick?.after === undefined || !sessionID || !left || (made && !left.on())) return pick?.speed
    const after = pick.after
    // Its parts come after a message: until then nothing says who wrote it.
    const newer = modeMessage(
      input.messages(sessionID) ?? [],
      (message) =>
        message.time.created > after && (saidAt.get(message.id) ?? Infinity) > pick.at && asks(left.parts(message.id)),
    )
    if (!newer) return pick.speed
    return (pick.speed === "research") === (newer.agent === AGENT) ? pick.speed : undefined
  }
  const value = createMemo<Mode>(() => {
    const sessionID = input.sessionID()
    return chosenSpeed({
      picked: chosen(),
      sessionID,
      messages: (sessionID && input.messages(sessionID)) || [],
      remembered: sessionID ? undefined : rememberedMode(storage(), input.directory()),
      hosted: input.hosted(),
    })
  })
  // A pick that gave way is over. The list can be dropped and only its end read again, and then nothing says so any more.
  createEffect(() => {
    const id = input.sessionID()
    if (!id || chosen() !== undefined) return
    begun.delete(id)
    input.left?.set(undefined)
    setPicked(id, undefined)
  })
  // The first message of a new session gives this composer its session: the mode picked for it stays.
  createEffect(
    on(
      input.sessionID,
      (id, previous) => {
        if (!id || previous !== undefined) return
        const pick = picked[`new:${input.directory()}`]
        if (pick && !picked[id]) setPicked(id, { ...pick })
      },
      { defer: true },
    ),
  )
  return {
    modes: createMemo(() => modesFor(input.hosted(), input.research())),
    value,
    meta: createMemo(() => MODES.find((mode) => mode.id === value()) ?? MODES[0]!),
    /** Whether it holds before the session's messages are read, which can say that it is in Deep research. */
    known: () => chosen() !== undefined,
    /** The first message has made its session: the speed it goes out with stays. */
    begin: (sessionID: string) =>
      void begun.set(sessionID, { speed: picked[key()]?.speed ?? value(), at: Date.now(), after: 0 }),
    set(mode: Mode) {
      const sessionID = input.sessionID()
      const messages = sessionID ? input.messages(sessionID) : []
      // One of this window's own can still have the time of its clock, which need not be the engine's.
      const after = messages?.reduce(
        (last, message) => (saidAt.has(message.id) ? last : Math.max(last, message.time.created)),
        0,
      )
      const pick = { speed: mode, at: Date.now(), after }
      begun.delete(key())
      setPicked(key(), pick)
      input.left?.set(pick)
      rememberMode(storage(), input.directory(), mode)
    },
    researching: createMemo(() => value() === "research" && !input.shell()),
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Send, Queue, Stop

export type SendAction = "send" | "queue" | "stop"

/** A draft with no text, image or line comment sends nothing. */
export function draftBlank(input: { text: string; images: number; comments: number }) {
  return input.text.trim().length === 0 && input.images === 0 && input.comments === 0
}

/** What the button does: Stop while the agent works on an empty draft, Queue or Send otherwise. */
export function sendAction(input: { working: boolean; blank: boolean; queues: boolean }): SendAction {
  if (input.working && input.blank) return "stop"
  return input.working && input.queues ? "queue" : "send"
}

export function createSendState(input: {
  working: Accessor<boolean>
  text: Accessor<string>
  images: Accessor<number>
  comments: Accessor<number>
  /** Whether Enter queues this draft instead of steering the running turn (slash commands and shell input do). */
  queues: (text: string) => boolean
}) {
  const blank = createMemo(() => draftBlank({ text: input.text(), images: input.images(), comments: input.comments() }))
  const stopping = createMemo(() => input.working() && blank())
  // While the agent is busy, Enter either steers the running turn or queues the message. Surface which one as "Send"
  // or "Queue".
  const queueing = createMemo(() => {
    if (!input.working() || blank()) return false
    return input.queues(input.text())
  })
  return {
    blank,
    stopping,
    queueing,
    /** Idle with nothing to send: the button is disabled. */
    disabled: createMemo(() => !input.working() && blank()),
    action: createMemo(() => sendAction({ working: input.working(), blank: blank(), queues: queueing() })),
  }
}
