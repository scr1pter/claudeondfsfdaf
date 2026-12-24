import { afterEach, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createFileFind } from "@vectordevai/session-ui/pierre/file-find"

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})

/** A file viewer inside `parent`, with its Find. */
function viewer(parent: HTMLElement) {
  const element = parent.appendChild(document.createElement("div"))
  element.dataset.component = "file"
  return createRoot((dispose) => {
    cleanups.push(dispose)
    return createFileFind({ wrapper: () => element, overlay: () => undefined, getRoot: () => undefined })
  })
}

function dialog() {
  const element = document.body.appendChild(document.createElement("div"))
  element.setAttribute("aria-modal", "true")
  // happy-dom lays nothing out, so an element on screen has to say so itself.
  element.getClientRects = () => [new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList
  return element
}

// Nothing else listens here, as when this listener runs before the app's.
function press() {
  const event = new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true, cancelable: true })
  document.body.dispatchEvent(event)
  return event.defaultPrevented
}

test("Ctrl+F opens a file's Find", () => {
  const file = viewer(document.body)
  expect(press()).toBe(true)
  expect(file.open()).toBe(true)
})

test("under a dialog the key is used up and no Find opens behind it", () => {
  const file = viewer(document.body)
  dialog()
  expect(press()).toBe(true)
  expect(file.open()).toBe(false)
})

test("a dialog with a file of its own searches that one", () => {
  const behind = viewer(document.body)
  const own = viewer(dialog())
  expect(press()).toBe(true)
  expect(behind.open()).toBe(false)
  expect(own.open()).toBe(true)
})
