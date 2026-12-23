const DIALOG = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-slot="dialog"], [data-vxs="dialog"]'

/** An open dialog, the tour or a full-screen surface covers the chat and its files, so Ctrl/Cmd+F must not open a Find behind it. */
export const findCovered = () => document.querySelector(DIALOG) !== null

/** The file on screen has a Find of its own, so the chat's search leaves Ctrl/Cmd+F to it. A closed panel is inert. */
export const fileFindShown = () => document.querySelector("[data-file-find]:not([inert] *)") !== null
