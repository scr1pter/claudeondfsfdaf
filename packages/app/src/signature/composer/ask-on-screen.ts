// "Review" of a live item goes to its session. When that session is on screen already, a route change shows nothing:
// then its ask comes up instead, with the keyboard in it. The asks (docks-session.tsx) offer themselves here, and the
// sidebar, the rail's Live button and the header's pill ask for one.
import { onCleanup } from "solid-js"

const asks = new Set<(session: string) => boolean>()

/** `show` brings an ask up and says true, or says false when it is another session's or out of sight. */
export function provideAsk(show: (session: string) => boolean) {
  asks.add(show)
  onCleanup(() => asks.delete(show))
}

/** True when an ask of this session is on screen and has the keyboard now. */
export const showAsk = (session: string | undefined) => !!session && [...asks].some((show) => show(session))
