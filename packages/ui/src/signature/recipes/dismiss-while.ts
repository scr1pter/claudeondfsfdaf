/**
 * For the surface of a menu, a popover or a dialog. Kobalte listens for Escape as long as the surface is drawn, also
 * while it fades out, and keeps that key from the page: Escape right after a pick closed nothing. A layer that cannot
 * be dismissed leaves the key alone. (Undefined is Kobalte's own answer, which closes the surface.)
 */
export const dismissWhile = (open: () => boolean) => ({
  get onDismiss() {
    return open() ? undefined : null
  },
})
