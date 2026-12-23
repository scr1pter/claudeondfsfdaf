// What takes the whole page. A small card with role="dialog" (the Help menu, "Restart to update") covers nothing.
const COVER = '[aria-modal="true"], [role="alertdialog"], [data-dialog-layer], [data-vxs="dialog-frame"]'

/**
 * True when a dialog, the tour or a full-screen surface covers the chat and its files, so Ctrl/Cmd+F must open no Find
 * behind it. The key is used up as well, or a file viewer's own Find (pierre/file-find.ts) would open there. A cover with
 * a file viewer of its own, such as a review sheet, keeps the key for that one.
 */
export function findCovered(event: KeyboardEvent) {
  const covers = [...document.querySelectorAll(COVER)].filter((element) => element.getClientRects().length > 0)
  if (covers.length > 0 && !covers.some((element) => element.querySelector('[data-component="file"]')))
    event.preventDefault()
  return covers.length > 0
}

/** The file on screen has a Find of its own, so the chat's search leaves Ctrl/Cmd+F to it. A closed panel is inert. */
export const fileFindShown = () => document.querySelector("[data-file-find]:not([inert] *)") !== null
