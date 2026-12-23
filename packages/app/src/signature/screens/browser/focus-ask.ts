/** The question itself is answered in the chat's own prompt; this only brings the user to it. */
export function focusAsk() {
  const dock = document.querySelector<HTMLElement>('[data-component="dock-prompt"][data-kind="permission"]')
  dock?.scrollIntoView({ block: "nearest" })
  dock?.querySelector<HTMLElement>("button:not(:disabled)")?.focus()
}
