/** Set on a menu or a popover drawn while a Signature dialog is open, which goes above that dialog (stacking.css). */
export const overDialog = () => (document.querySelector('[data-vxs="dialog-frame"]') ? "" : undefined)
