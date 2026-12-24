// Every way something of the browser goes into the message. Each control that is one carries `toChat`, and what it adds
// goes in through the controller's `give`, which takes the name of a way: a new one has to be added here first.
// browser-inspect.spec.ts goes through this list, so it also fails for a way that no surface it opens shows.
import type { BrowserController } from "./controller"

export const TO_CHAT = {
  /** The More menu's picture of the page, whole or as a device. */
  screenshot: {},
  /** A step's picture, from the steps and from the screenshots. */
  step: {},
  film: {},
  pick: { keys: "mod+alt+p" },
  area: {},
  /** A row of the console, the network or the server's log. */
  row: {},
  /** The page's errors, from the list its button opens: one, or all of them. */
  errors: {},
} as const satisfies Record<string, { keys?: string }>
export type ToChat = keyof typeof TO_CHAT

/** What such a control is given: off while the page is private, with the reason. */
export const toChat = (browser: BrowserController, way: ToChat, own: { title?: string; disabled?: boolean } = {}) => {
  const why = browser.unshared() ? browser.t("vxs.inspect.private") : undefined
  return {
    "data-to-chat": way,
    title: why ?? own.title,
    "aria-description": why,
    disabled: !!why || !!own.disabled,
  }
}
