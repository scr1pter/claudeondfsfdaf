// What the browser's views share for one session and must outlive a closed panel: who took the page over, how the page
// is shown, where the chat card floats, and the servers started from here.
//
// In the desktop app the browser can be in a window of its own, and the chat card is a page of its own over the native
// view. Each is a second copy of the app, so what is set in one is told to the others over a channel. The main window
// says nothing until such a copy has said it is there.
import { createStore } from "solid-js/store"
import type { ImageAttachmentPart } from "@/context/prompt"
import type { OpenSources } from "@/features/research/research-model"

/** `beside` the chat, `run` (the page takes the stage) and `inspect` (elements, console, network). */
export type BrowserViewMode = "beside" | "run" | "inspect"

export type CardCorner = "br" | "bl" | "tr" | "tl"
export type RunCard = { corner: CardCorner; tab: "chat" | "steps"; minimized: boolean }

type Shared = {
  /** The user message the page was taken over under. A newer message, a "Give back" included, ends the control. */
  takenOver?: string
  card?: RunCard
  /** The page Vector works on is private: the chat card's own copy has no other way to know. */
  held?: boolean
}
/** Each window's own: a browser in its own window is not the main window's full view. */
type Control = Shared & {
  view?: BrowserViewMode
  /** How the page stood beside the chat, which leaving the full view brings back. */
  side?: Exclude<BrowserViewMode, "run">
}

/** What one copy asks of the others: the card is dragged in its own page, and the window it floats in moves it. */
export type BrowserAct =
  | { do: "drag"; dx: number; dy: number }
  | { do: "drop"; dx: number; dy: number }
  | { do: "film"; index: number }
  /** The same, by the step's id: a picture pressed in the chat. */
  | { do: "shot"; id: string }
  | { do: "review" }
  /** The chat card has no side panel: its Review (of one file, or of all) and its Sources open in the window it floats in. */
  | { do: "pane"; pane: string; sources?: OpenSources; file?: string }
  /** Asked again until it is answered with `linked`. After `until` the asker has opened it elsewhere. */
  | { do: "link"; id: string; url: string; until: number }
  | { do: "linked"; id: string }
  /** A file for the message, and the keyboard to it, asked again until `handed` (hand-over.ts). */
  | { do: "attach"; id: string; until: number; to: "card" | "window"; part: ImageAttachmentPart }
  | { do: "write"; id: string; until: number; to: "card" | "window" }
  | { do: "handed"; id: string }

type Start = { at: number; open: boolean }
type Snapshot = {
  shared: Record<string, Shared>
  started: Record<string, string | undefined>
  begun: Record<string, Start | undefined>
}
type Message =
  | { type: "hello" }
  | { type: "who" }
  | { type: "snapshot"; snapshot: Snapshot }
  | { type: "shared"; key: string; shared: Shared }
  | { type: "started"; key: string; terminal?: string }
  | { type: "begun"; key: string; start?: Start }
  | { type: "act"; key: string; act: BrowserAct }

const START: RunCard = { corner: "br", tab: "chat", minimized: false }

const [sessions, setSessions] = createStore<Record<string, Control>>({})
/** Servers started here, by directory and script: the terminal tab each runs in. */
const [started, setStarted] = createStore<Record<string, string | undefined>>({})
/** When each start was asked for, and whether its page opens here once it answers. A session switch must not lose it. */
const [begun, setBegun] = createStore<Record<string, Start | undefined>>({})
const actors = new Set<(key: string, act: BrowserAct) => void>()

/** The copy of the app this is: undefined in a main window. */
export const surface = () =>
  typeof document === "undefined"
    ? undefined
    : (document.documentElement.dataset.vxsSurface as "browser" | "chat" | undefined)

const shared = (control: Control): Shared => ({
  takenOver: control.takenOver,
  card: control.card && { ...control.card },
  held: control.held,
})
const peers = { any: !!surface() }
const channel =
  typeof document === "undefined" || typeof BroadcastChannel === "undefined"
    ? undefined
    : new BroadcastChannel("vector.browser")
const tell = (message: Message) => {
  if (peers.any) channel?.postMessage(message)
}

channel?.addEventListener("message", (event: MessageEvent<Message>) => {
  const message = event.data
  // A main window that starts anew asks whether a second copy is open already, and what it knows.
  if (message.type === "who" && !surface()) return
  if (message.type === "hello" || message.type === "who") {
    peers.any = true
    return tell({
      type: "snapshot",
      snapshot: {
        shared: Object.fromEntries(Object.entries(sessions).map(([key, control]) => [key, shared(control)])),
        started: { ...started },
        begun: Object.fromEntries(Object.entries(begun).map(([key, start]) => [key, start && { ...start }])),
      },
    })
  }
  if (message.type === "snapshot") {
    peers.any = true
    // Only what this copy does not know yet: two main windows may both answer, each for its own tasks.
    Object.entries(message.snapshot.shared).forEach(([key, value]) =>
      setSessions(key, (now) => ({
        ...now,
        takenOver: now?.takenOver ?? value.takenOver,
        card: now?.card ?? value.card,
        held: now?.held ?? value.held,
      })),
    )
    setStarted((now) => ({ ...message.snapshot.started, ...now }))
    return setBegun((now) => ({ ...message.snapshot.begun, ...now }))
  }
  if (message.type === "shared") return setSessions(message.key, (now) => ({ ...now, ...message.shared }))
  if (message.type === "started") return setStarted(message.key, message.terminal)
  if (message.type === "begun") return setBegun(message.key, message.start)
  actors.forEach((actor) => actor(message.key, message.act))
})
channel?.postMessage({ type: surface() ? "hello" : "who" } satisfies Message)

export const browserControl = (key: string): Control => sessions[key] ?? {}
const share = (key: string, change: Shared) => {
  setSessions(key, (current) => ({ ...current, ...change }))
  tell({ type: "shared", key, shared: shared(browserControl(key)) })
}
export const setTakenOver = (key: string, messageID: string | undefined) => share(key, { takenOver: messageID })
export const setHeld = (key: string, held: boolean) => share(key, { held })
export const setBrowserView = (key: string, view: BrowserViewMode) =>
  setSessions(key, (current) => ({ ...current, view, ...(view === "run" ? {} : { side: view }) }))
export const sideView = (key: string) => browserControl(key).side ?? "beside"
/** The full view is up: the page has the stage and the chat floats over it. */
export const browserRuns = (key: string) => browserControl(key).view === "run"

/** The chat is the card, in this window or as the copy over the native page. */
export const chatInCard = (key: string) => browserRuns(key) || surface() === "chat"

export const runCard = (key: string): RunCard => browserControl(key).card ?? START
export const setRunCard = (key: string, change: Partial<RunCard>) =>
  share(key, { card: { ...runCard(key), ...change } })

/** Gives the chat card the keyboard, while there is one over the page. */
export const cardKeys: { take?: () => void } = {}

export const beginningServer = (key: string) => begun[key]
export const setBeginningServer = (key: string, start: Start | undefined) => {
  setBegun(key, start)
  tell({ type: "begun", key, start })
}
export const startedServer = (key: string) => started[key]
export const setStartedServer = (key: string, terminal: string | undefined) => {
  setStarted(key, terminal)
  tell({ type: "started", key, terminal })
}

/** Asks the other copies of the app to do something for this session. */
export const askCopies = (key: string, act: BrowserAct) => tell({ type: "act", key, act })
export const onCopyAsks = (key: string, run: (act: BrowserAct) => void) => {
  const actor = (asked: string, act: BrowserAct) => (asked === key ? run(act) : undefined)
  actors.add(actor)
  return () => void actors.delete(actor)
}
