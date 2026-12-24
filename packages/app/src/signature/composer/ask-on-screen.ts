// "Review" of a live item goes to its session. When that session is on screen already, a route change shows nothing:
// then its ask comes up instead, with the keyboard in it. The asks (docks-session.tsx) offer themselves here, and the
// lists of what is live ask for one: the sidebar, the rail, the header's pill and Search.
import { onCleanup } from "solid-js"

const asks = new Set<(href?: string) => boolean>()
const covers = new Set<() => void>()

/** `show` brings an ask up and says true, or says false when another session's was asked for or it is out of sight. */
export function provideAsk(show: (href?: string) => boolean) {
  asks.add(show)
  onCleanup(() => asks.delete(show))
}

/** For what can hide the chat with its asks, as the editor does with its agent column closed: `open` shows it again. */
export function provideChat(open: () => void) {
  covers.add(open)
  onCleanup(() => covers.delete(open))
}

export const openChat = () => covers.forEach((open) => open())

/** The ask of the session on screen, whichever it is. */
export const showOpenAsk = () => [...asks].some((show) => show())

/** True when the session at this address is on screen with an ask, which has the keyboard now. */
export const showAsk = (href: string | undefined) => !!href && [...asks].some((show) => show(href))
