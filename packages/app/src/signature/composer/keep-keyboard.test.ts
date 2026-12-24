import { afterEach, beforeEach, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { giveToBox, keepKeyboard, WAIT_MS } from "./keep-keyboard"

const box = () => document.querySelector<HTMLElement>('[data-component="prompt-input"]')!
let end = () => {}
beforeEach(() => {
  document.body.innerHTML = `<section><p><button>Steer</button></p></section><div tabindex="0" data-component="prompt-input"></div>`
  // This DOM draws nothing, so it cannot tell what is on screen.
  box().checkVisibility = () => true
  createRoot((dispose) => {
    end = dispose
    keepKeyboard(document.querySelector("section")!)
  })
})
afterEach(() => {
  end()
  document.body.innerHTML = ""
})

/** Presses the button as a key does it, or as a mouse does. */
const press = (detail: number) => {
  const button = document.querySelector("button")!
  button.focus()
  button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail }))
  return button
}
const settled = () => Bun.sleep(50)

test("a row that goes after a key hands the keyboard to the message box", async () => {
  press(0).closest("p")!.remove()
  await settled()
  expect(document.activeElement === box()).toBe(true)
})

test("a row that goes by itself does so too, when the keyboard stands on it", async () => {
  const button = document.querySelector("button")!
  button.focus()
  button.closest("p")!.remove()
  await settled()
  expect(document.activeElement === box()).toBe(true)
})

test("not after a click", async () => {
  press(1).closest("p")!.remove()
  await settled()
  expect(document.activeElement === document.body).toBe(true)
})

test("not when the person had gone on before the row went", async () => {
  const button = press(0)
  button.blur()
  // No longer than this: after a wait the observer of this DOM reports nothing any more.
  await Promise.resolve()
  button.closest("p")!.remove()
  await settled()
  expect(document.activeElement === document.body).toBe(true)
})

test("the box takes no Enter until the presses stop, and any other key ends that", async () => {
  const taken = (key: string, rest: KeyboardEventInit = {}) =>
    box().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...rest }))
  giveToBox(box())
  expect(taken("Enter")).toBe(false)
  await Bun.sleep(WAIT_MS * 0.6)
  expect(taken("Enter")).toBe(false)
  await Bun.sleep(WAIT_MS * 0.6)
  expect(taken("Enter")).toBe(false)
  taken("Control", { ctrlKey: true })
  expect(taken("Enter", { ctrlKey: true })).toBe(false)
  await Bun.sleep(WAIT_MS + 50)
  expect(taken("Enter")).toBe(true)

  giveToBox(box())
  expect(taken("a")).toBe(true)
  expect(taken("Enter")).toBe(true)

  // Words that came without a key, as dictation writes them, are there to be sent.
  giveToBox(box())
  box().dispatchEvent(new InputEvent("input", { bubbles: true }))
  expect(taken("Enter")).toBe(true)
})
