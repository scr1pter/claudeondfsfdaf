// "Open and sign in": a site opened from Settings in the browser of the session the person came from. Settings takes
// the session's place in the window, so the feed (feeds/sign-in.feed.ts) opens the site once the session is back.
import { createSignal } from "solid-js"

const [session, setSession] = createSignal<string>()
const [wanted, setWanted] = createSignal<string>()

/** The address of the last session shown in this window. */
export const lastSession = session
export const rememberSession = setSession

/** The site waiting for its session. */
export const wantedSite = wanted
export const wantSite = setWanted
