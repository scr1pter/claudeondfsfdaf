const buttons = new WeakMap<Element, HTMLElement>()

/** Notes the button of an open menu. The button names the menu only while that is open, and a row acts as it closes. */
export function noteMenuButton(menu: Element) {
  if (buttons.has(menu)) return
  const button = document.querySelector<HTMLElement>(`[aria-haspopup][aria-controls="${CSS.escape(menu.id)}"]`)
  if (button) buttons.set(menu, button)
}

/**
 * The button that opened the menu `at` stands in; what stands in no menu is its own answer. None for a menu that a
 * right click opened: what it stands on takes no focus.
 */
export function menuButton(at: Element | null | undefined): HTMLElement | undefined {
  const menu = at?.closest('[role="menu"]')
  if (!menu) return at instanceof HTMLElement ? at : undefined
  noteMenuButton(menu)
  // A row with a list of its own stands in a menu itself.
  const button = buttons.get(menu)
  return button && menuButton(button)
}
