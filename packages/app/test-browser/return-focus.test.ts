import { afterEach, expect, mock, test } from "bun:test"
import { createRoot } from "solid-js"

// The list of overlays is gathered by the bundler, which no unit test has; giving the focus back does not ask for it.
mock.module("@/signature/frame/overlays", () => ({ openSignatureOverlays: () => [] }))
const { returnFocus } = await import("@/signature/screens/dialogs/borrow")

afterEach(() => document.body.replaceChildren())

const add = (html: string) => {
  document.body.insertAdjacentHTML("beforeend", html)
  return document.body.lastElementChild as HTMLElement
}

/** Opens a dialog from the row of a menu that is still there, and closes the menu once the dialog has the focus. */
function open() {
  const button = add(`<button aria-haspopup="true" aria-controls="help-menu">Help</button>`)
  const menu = add(`<div role="menu" id="help-menu"><div role="menuitem" tabindex="-1">Send feedback</div></div>`)
  menu.querySelector<HTMLElement>("[role=menuitem]")!.focus()
  const dialog = createRoot((close) => {
    const panel = add(`<div role="dialog"><textarea></textarea></div>`)
    returnFocus(() => panel)
    return { panel, close }
  })
  const field = dialog.panel.querySelector("textarea")!
  field.focus()
  button.removeAttribute("aria-controls")
  menu.remove()
  return {
    button,
    field,
    async close() {
      dialog.panel.remove()
      dialog.close()
      await Bun.sleep(5)
    },
  }
}

test("a dialog closed gives the focus to the button of the menu it came from, which left after it opened", async () => {
  const dialog = open()
  await dialog.close()
  expect(document.activeElement).toBe(dialog.button)
})

test("it does so too when another dialog lay over it and had the focus for a while", async () => {
  const dialog = open()
  const over = add(`<div role="dialog"><input /></div>`)
  over.querySelector("input")!.focus()
  over.remove()
  dialog.field.focus()
  await dialog.close()
  expect(document.activeElement).toBe(dialog.button)
})
