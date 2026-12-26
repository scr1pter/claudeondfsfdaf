import { afterEach, expect, test } from "bun:test"
import { createRenderEffect, createRoot } from "solid-js"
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

/** A viewer that can have the focus, with its open Find: the bar goes when Find closes, as the app draws it. */
function finding() {
  const parent = document.body.appendChild(document.createElement("div"))
  const file = viewer(parent)
  const element = parent.querySelector<HTMLElement>('[data-component="file"]')!
  element.tabIndex = 0
  const input = document.createElement("input")
  file.setInput(input)
  createRoot((dispose) => {
    cleanups.push(dispose)
    createRenderEffect(() => {
      if (!file.open()) input.remove()
    })
  })
  file.focus()
  document.body.append(input)
  input.focus()
  return { file, element }
}

test("closing Find gives the focus back to the file", () => {
  const { file, element } = finding()
  file.onInputKeyDown(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }))
  expect(file.open()).toBe(false)
  expect(document.activeElement).toBe(element)
})

test("closing Find leaves the focus where the person has put it since", () => {
  const { file } = finding()
  const other = document.body.appendChild(document.createElement("button"))
  other.focus()
  file.close()
  expect(document.activeElement).toBe(other)
})

test("the keys of an input method are its own in Find", () => {
  const { file } = finding()
  const press = (key: string) => {
    const event = new KeyboardEvent("keydown", { key, isComposing: true, cancelable: true })
    file.onInputKeyDown(event)
    return event.defaultPrevented
  }
  expect(press("Enter")).toBe(false)
  expect(press("Escape")).toBe(false)
  expect(file.open()).toBe(true)
})
