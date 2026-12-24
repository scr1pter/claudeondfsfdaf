// What takes the whole page. A small card with role="dialog" (the Help menu, "Restart to update") covers nothing.
const COVER = '[aria-modal="true"], [role="alertdialog"], [data-dialog-layer], [data-vxs="dialog-frame"]'

/** The dialogs, tour steps and full-screen surfaces on screen. Ctrl/Cmd+F must open no Find behind one. */
export const findCovers = () =>
  [...document.querySelectorAll(COVER)].filter((element) => element.getClientRects().length > 0)
