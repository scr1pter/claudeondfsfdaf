// Esc stops the run only while nothing of the app has to close or be answered first (escape.ts).
import { afterEach, expect, test } from "bun:test"
import { onEscape } from "./escape"

// The test page draws nothing, so it has no answer of its own.
HTMLElement.prototype.checkVisibility ??= () => true

afterEach(() => (document.body.innerHTML = ""))

const stopped = (html: string) => {
  document.body.innerHTML = html
  const stops: true[] = []
  const release = onEscape({ active: () => true, stop: () => stops.push(true) })
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
  release()
  return stops.length > 0
}

test("a question, a dialog or a menu takes Esc before the run does", () => {
  expect(stopped("<p>chat</p>")).toBe(true)
  for (const role of ["alertdialog", "dialog", "menu", "listbox"])
    expect(stopped(`<div role="${role}"></div>`)).toBe(false)
})
