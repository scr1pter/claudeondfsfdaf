/**
 * The button that opened the menu `at` stands in; what stands in no menu is its own answer. The menu names its button
 * for as long as it is drawn, but the button names the menu only while that is open, and a row acts as it closes.
 */
export function menuButton(at: Element | null | undefined): HTMLElement | undefined {
  const menu = at?.closest('[role="menu"]')
  if (!menu) return at instanceof HTMLElement ? at : undefined
  const button = document.getElementById(menu.getAttribute("aria-labelledby") ?? "")
  // What a right click opens a menu on takes no focus. A row with a list of its own stands in a menu itself.
  return button?.matches("[aria-haspopup]") ? menuButton(button) : undefined
}
