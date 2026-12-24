const buttons = new WeakMap<Element, Element>()

/** Notes which button opened a menu. Kobalte names the menu on it only while the menu is open. */
export function noteMenuButton(menu: Element) {
  if (buttons.has(menu)) return
  const button = document.querySelector(`[aria-controls="${CSS.escape(menu.id)}"]`)
  if (button) buttons.set(menu, button)
}

/** Where the keyboard goes back to from `place`: a menu's row goes with its menu, so from there it is the menu's button. */
export function menuButton(place: Element): Element {
  const menu = place.closest('[role="menu"]')
  const button = menu && buttons.get(menu)
  return button ? menuButton(button) : place
}
