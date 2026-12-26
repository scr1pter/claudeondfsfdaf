import { afterEach, expect, test } from "bun:test"
import { holdsText, onLeftoverEscape } from "./escape"

// happy-dom lays nothing out, so it has no answer to this one. e2e/signature/places.spec.ts asks a real browser.
HTMLElement.prototype.checkVisibility ??= () => true

const ends: (() => void)[] = []
afterEach(() => {
  for (const end of ends.splice(0)) end()
  document.body.replaceChildren()
})

/** A place with this inside under its header, and how often its Close button was pressed. */
function place(html: string) {
  document.body.innerHTML = `<div id="place"><header data-vxs="route-header"><button data-vxs="route-close"></button>
    </header><main>${html}</main></div><div id="over"></div>`
  const closed = { times: 0 }
  find('[data-vxs="route-close"]').addEventListener("click", () => closed.times++)
  ends.push(onLeftoverEscape(() => find("#place")))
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
  press(find("main button"))
  press(find("main input"))
  expect(closed.times).toBe(3)
  press(document.body, { key: "Enter" })
  press(document.body, { repeat: true })
  press(document.body, { isComposing: true })
  expect(closed.times).toBe(3)
})

test("a place without a Close button keeps the key for whoever wants it", () => {
  place("<button>One</button>")
  find("header").remove()
  expect(press().defaultPrevented).toBe(false)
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
  find("main button").addEventListener("keydown", stop)
  press(find("main button"))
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

test("a menu that is still fading out does not keep the key", () => {
  const closed = place("<button>One</button>")
  find("#over").innerHTML = `<div role="menu" data-closed>Going</div>`
  press(find("main button"))
  expect(closed.times).toBe(1)
})

/** The person comes to a field and types. */
const type = (field: HTMLInputElement | HTMLTextAreaElement, words: string) => {
  field.focus()
  field.value = words
  field.dispatchEvent(new InputEvent("input", { bubbles: true }))
}

test("a search with words in it is emptied first", () => {
  const closed = place('<input type="search" /><button>One</button>')
  const search = find<HTMLInputElement>("input")
  type(search, "report")
  listen(() => (search.value = ""), search)
  press(search)
  expect([search.value, closed.times]).toEqual(["", 0])
  press(search)
  expect(closed.times).toBe(1)
  // From elsewhere in the place the words of a search hold nothing back.
  type(search, "report")
  find("main button").focus()
  press(find("main button"))
  expect(closed.times).toBe(2)
  // Words that were in it when the focus came are emptied first as well.
  search.focus()
  press(search)
  expect([search.value, closed.times]).toEqual(["", 2])
})

test("a field the person changed keeps the key until it is as it was", () => {
  const closed = place("<textarea></textarea>")
  const field = find<HTMLTextAreaElement>("textarea")
  type(field, "half a sentence")
  press(field)
  // Coming back to it does not make the words the page's own.
  field.blur()
  field.focus()
  press(field)
  expect(closed.times).toBe(0)
  type(field, "")
  press(field)
  expect(closed.times).toBe(1)
})

test("words the page filled in are not the person's", () => {
  place(`<input id="time" /><input id="box" type="checkbox" /><input id="range" type="range" />
    <div id="edit" contenteditable="true" tabindex="0"></div>`)
  // As Solid does it: the property, and no attribute.
  find<HTMLInputElement>("#time").value = "4:00 PM"
  const held = (id: string) => holdsText(find(`#${id}`))
  for (const id of ["time", "box", "range", "edit"]) {
    find(`#${id}`).focus()
    expect([id, held(id)]).toEqual([id, false])
  }
  type(find<HTMLInputElement>("#range"), "7")
  expect(held("range")).toBe(false)
  type(find<HTMLInputElement>("#time"), "5:00 PM")
  find("#edit").textContent = "words"
  expect([held("time"), held("edit"), holdsText(null)]).toEqual([true, true, false])
})

test("a line holds the key for what was typed since the focus came to it; longer words from anywhere", () => {
  const closed = place("<input /><textarea></textarea><button>One</button>")
  const line = find<HTMLInputElement>("input")
  type(line, "12")
  press(line)
  expect(closed.times).toBe(0)
  // To another window and back: the field stays the active one.
  line.dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
  line.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
  press(line)
  expect(closed.times).toBe(0)
  // Saved, and the focus comes back to it.
  find("main button").focus()
  line.focus()
  press(line)
  expect(closed.times).toBe(1)
  const text = find<HTMLTextAreaElement>("textarea")
  type(text, "A few sentences")
  find("main button").focus()
  press(find("main button"))
  press(document.body)
  expect(closed.times).toBe(1)
  text.remove()
  press(document.body)
  expect(closed.times).toBe(2)
})

test("with the focus beside the place a marked form stays; one that is always there does not count", () => {
  const closed = place("<form><input /></form><form data-vxs-step><input /></form>")
  find("#over").innerHTML = "<button>In the sidebar</button>"
  const beside = find("#over button")
  beside.focus()
  press(beside)
  expect(closed.times).toBe(0)
  find("[data-vxs-step]").remove()
  press(beside)
  expect(closed.times).toBe(1)
})
