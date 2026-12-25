import { createRoot } from "solid-js"
import { createStore } from "solid-js/store"
import { Persist, persisted } from "@/utils/persist"

// Which chat started which cloud computer run (U49). vectordev.ai does not know the chat, so the link is saved here, on
// the computer that started the run: a guest in a shared session, or another computer, never has one. It holds the
// run's id and nothing that opens it. The server is part of the key: two engines can hold the same session id.

export type HostedLink = { run: string; server: string; session: string; startedAt: number }

export const LINK_LIMIT = 50
export const LINK_AGE_MS = 30 * 24 * 60 * 60_000
const CHANNEL = "vector.hosted.links"

/** The links with one more, newest first: one per run, at most 50, none older than 30 days. */
export function withLink(links: readonly HostedLink[], link: HostedLink, now: number) {
  return [link, ...links.filter((item) => item.run !== link.run)]
    .filter((item) => now - item.startedAt < LINK_AGE_MS)
    .toSorted((a, b) => b.startedAt - a.startedAt)
    .slice(0, LINK_LIMIT)
}

/** The chat's newest run. Without a server (a link that names none) the session id alone decides. */
export function newestRun(links: readonly HostedLink[], server: string | undefined, session: string | undefined) {
  if (!session) return undefined
  return links
    .filter((item) => item.session === session && (server === undefined || item.server === server))
    .toSorted((a, b) => b.startedAt - a.startedAt)[0]?.run
}

type State = { links: HostedLink[] }
const [state, setState] = createStore<State>({ links: [] })
let saved: ReturnType<typeof persisted<State>> | undefined
let channel: BroadcastChannel | undefined

/** Reads the saved links once per window. Called with an owner (the platform's storage comes from its context). */
export function loadHostedLinks() {
  if (saved) return
  // Outlives the component that asks first. A root keeps its owner, and with it the platform, only when its function
  // takes the disposer.
  createRoot((_dispose) => (saved = persisted(Persist.global("hosted.links"), [state, setState])))
  if (typeof globalThis.BroadcastChannel !== "function") return
  // Another window's run is added here too, so its next save does not drop this one's and both show the same chat's run.
  channel = new BroadcastChannel(CHANNEL)
  channel.onmessage = (event: MessageEvent<HostedLink>) => add(event.data)
}

function add(link: HostedLink) {
  const write = () => (saved?.[1] ?? setState)("links", (links) => withLink(links ?? [], link, Date.now()))
  // A write before the saved links are read would replace them.
  if (saved?.[2] instanceof Promise) return void saved[2].then(write)
  write()
}

export function linkHostedRun(link: HostedLink) {
  add(link)
  channel?.postMessage(link)
}

/** The chat that started a run, when this computer knows. */
export const chatOf = (run: string) => (state.links ?? []).find((item) => item.run === run)

export const runFor = (server: string | undefined, session: string | undefined) =>
  newestRun(state.links ?? [], server, session)
