// Links that wait for the panel: the very click may have opened it, and it takes them once it has the page. One that
// nobody takes in time (the panel was closed again, the page hangs) opens elsewhere, so no click is ever lost and none
// opens a page long after it was made.
import { createSignal, untrack } from "solid-js"

export const LINK_WAITS = 4_000

/** `elsewhere` runs when the browser beside the chat cannot take the link. */
type Link = { contextId: string; url: string; elsewhere: () => void }
const [waiting, setWaiting] = createSignal<Link[]>([])

export function addLink(contextId: string, url: string, elsewhere: () => void) {
  const link = { contextId, url, elsewhere }
  setWaiting((now) => [...now, link])
  setTimeout(() => {
    if (!untrack(waiting).includes(link)) return
    setWaiting((now) => now.filter((item) => item !== link))
    elsewhere()
  }, LINK_WAITS)
}

/** Tracks the queue, and empties it of this panel's links. */
export function takeLinks(contextId: string) {
  const mine = waiting().filter((link) => link.contextId === contextId)
  if (mine.length > 0) untrack(() => setWaiting((now) => now.filter((link) => !mine.includes(link))))
  return mine
}
