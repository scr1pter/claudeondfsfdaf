import { afterEach, expect, test } from "bun:test"
import { holdsText, onLeftoverEscape } from "./escape"

// happy-dom lays nothing out, so it has no answer to this one. e2e/signature/places.spec.ts asks a real browser.
HTMLElement.prototype.checkVisibility ??= () => true

const ends: (() => void)[] = []
afterEach(() => {
  for (const end of ends.splice(0)) end()
  document.body.replaceChildren()
})

/** A place with this inside, and how often it was closed. */
function place(html: string) {
  document.body.innerHTML = `<div id="place">${html}</div><div id="over"></div>`
  const closed = { times: 0 }
  ends.push(
    onLeftoverEscape(
      () => document.querySelector<HTMLElement>("#place") ?? undefined,
      () => closed.times++,
    ),
  )
  return closed
}
const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const press = (target: Element = document.body, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  return event
}
const listen = (run: (event: KeyboardEvent) => void, target: Window | Element = window) => {
  target.addEventListener("keydown", run as EventListener)
  ends.push(() => target.removeEventListener("keydown", run as EventListener))
}

test("Escape closes the place, wherever the focus is", () => {
  const closed = place("<button>One</button><input />")
  expect(press().defaultPrevented).toBe(true)
  press(find("button"))
  press(find("input"))
  expect(closed.times).toBe(3)
  press(document.body, { key: "Enter" })
  press(document.body, { repeat: true })
  press(document.body, { isComposing: true })
  expect(closed.times).toBe(3)
})

test("what the place does with the key itself comes first, also when it listens later", () => {
  const closed = place("<button>One</button>")
  const steps = ["a question", "a form"]
  listen((event) => steps.pop() && event.preventDefault())
  press()
  press()
  expect(closed.times).toBe(0)
  press()
  expect(closed.times).toBe(1)
})

test("a key that never gets here does not close the place with the next one", () => {
  const closed = place("<button>One</button>")
  const stop = (event: Event) => event.stopPropagation()
  find("button").addEventListener("keydown", stop)
  press(find("button"))
  press(document.body, { key: "a" })
  expect(closed.times).toBe(0)
})

test.each(["dialog", "alertdialog", "menu", "listbox"])(
  "an open %s has the key, though it is gone after it",
  (role) => {
    const closed = place("<button>One</button>")
    find("#over").innerHTML = `<div role="${role}">Open</div>`
    listen(() => find("#over").replaceChildren())
    press()
    expect(closed.times).toBe(0)
    press()
    expect(closed.times).toBe(1)
  },
)

test("a search with words in it is emptied first", () => {
  const closed = place('<input type="search" /><button>One</button>')
  const search = find<HTMLInputElement>("input")
  search.value = "report"
  listen(() => (search.value = ""), search)
  press(search)
  expect([search.value, closed.times]).toEqual(["", 0])
  press(search)
  expect(closed.times).toBe(1)
  // From elsewhere the words of a search hold nothing back.
  search.value = "report"
  press(find("button"))
  expect(closed.times).toBe(2)
})

test("text the person wrote is not thrown away, wherever the focus is", () => {
  const closed = place('<textarea></textarea><button>One</button><button id="outside">Two</button>')
  find<HTMLTextAreaElement>("textarea").value = "half a sentence"
  press(find("textarea"))
  press(find("button"))
  press()
  expect(closed.times).toBe(0)
  find<HTMLTextAreaElement>("textarea").value = ""
  press(find("textarea"))
  expect(closed.times).toBe(1)
})

test("only fields with words of their own count", () => {
  document.body.innerHTML = `
    <input id="plain" value="from the page" />
    <input id="box" type="checkbox" checked />
    <input id="range" type="range" value="3" />
    <input id="fixed" readonly />
    <div id="edit" contenteditable="true"></div>`
  find<HTMLInputElement>("#range").value = "7"
  find<HTMLInputElement>("#fixed").value = "written by the page"
  for (const id of ["plain", "box", "range", "fixed", "edit"])
    expect([id, holdsText(find(`#${id}`))]).toEqual([id, false])
  find<HTMLInputElement>("#plain").value = "from the person"
  find("#edit").textContent = "words"
  for (const id of ["plain", "edit"]) expect([id, holdsText(find(`#${id}`))]).toEqual([id, true])
  expect(holdsText(null)).toBe(false)
})
