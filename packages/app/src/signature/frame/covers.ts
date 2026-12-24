/** What closes on Escape by itself, or has to be answered first: while one is open, no surface behind it takes Escape. */
export const ESCAPE_FIRST =
  '[data-dialog-layer], [role="dialog"], [role="alertdialog"], [aria-modal="true"], [role="menu"], [role="listbox"]'
