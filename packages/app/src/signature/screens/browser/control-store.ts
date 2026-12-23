// What the browser's views share for one session and must outlive a closed panel: who took the page over, how the page
// is shown, and the servers started from here.
import { createStore } from "solid-js/store"

/** `beside` the chat (this unit), `run` (the page takes the stage) and `inspect` (elements, console, network). */
export type BrowserViewMode = "beside" | "run" | "inspect"

type Control = {
  /** The user message the page was taken over under. A newer message, a "Give back" included, ends the control. */
  takenOver?: string
  view?: BrowserViewMode
}

const [sessions, setSessions] = createStore<Record<string, Control>>({})

export const browserControl = (key: string): Control => sessions[key] ?? {}
export const setTakenOver = (key: string, messageID: string | undefined) =>
  setSessions(key, (current) => ({ ...current, takenOver: messageID }))
export const setBrowserView = (key: string, view: BrowserViewMode) =>
  setSessions(key, (current) => ({ ...current, view }))

/** Servers started here, by directory and script: the terminal tab each runs in. */
const [started, setStarted] = createStore<Record<string, string | undefined>>({})
/** When each start was asked for, and whether its page opens here once it answers. A session switch must not lose it. */
const [begun, setBegun] = createStore<Record<string, { at: number; open: boolean } | undefined>>({})
export const beginningServer = (key: string) => begun[key]
export const setBeginningServer = (key: string, start: { at: number; open: boolean } | undefined) => setBegun(key, start)
export const startedServer = (key: string) => started[key]
export const setStartedServer = (key: string, terminal: string | undefined) => setStarted(key, terminal)
