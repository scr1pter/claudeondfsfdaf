import { findCovers } from "@vectordevai/session-ui/pierre/find-cover"

/**
 * True when a dialog, the tour or a full-screen surface covers the chat and its files. The key is used up as well, so
 * nothing else opens a Find there. A cover with a file viewer of its own, such as a review sheet, keeps the key for it.
 */
export function findCovered(event: KeyboardEvent) {
  const covers = findCovers()
  if (covers.length > 0 && !covers.some((element) => element.querySelector('[data-component="file"]')))
    event.preventDefault()
  return covers.length > 0
}

/** The file on screen has a Find of its own, so the chat's search leaves Ctrl/Cmd+F to it. A closed panel is inert. */
export const fileFindShown = () => document.querySelector("[data-file-find]:not([inert] *)") !== null
