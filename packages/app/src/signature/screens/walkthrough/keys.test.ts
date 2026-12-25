import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { dropHeldKey, tourKey } from "./keys"

let calls: string[] = []
let typed: (() => void) | undefined
let mac = false
let listener: ((event: KeyboardEvent) => void) | undefined
const button = (name: string) => document.querySelector<HTMLButtonElement>(`[name="${name}"]`)!

beforeEach(() => {
  calls = []
  typed = undefined
  mac = false
  document.body.innerHTML = `<div id="card"><button name="one"></button><button name="back"></button><button name="next"></button></div><button name="under"></button>`
  document.addEventListener("keydown", under)
  listener = (event) =>
    tourKey(
      event,
      {
        card: document.querySelector<HTMLElement>("#card")!,
        primary: button("next"),
        next: () => calls.push("next"),
        back: () => calls.push("back"),
        skip: () => calls.push("skip"),
        typed,
      },
      mac,
    )
  window.addEventListener("keydown", listener, true)
  button("next").focus()
})
afterEach(() => {
  window.removeEventListener("keydown", listener!, true)
  document.removeEventListener("keydown", under)
  document.body.replaceChildren()
})

const under = (event: KeyboardEvent) => calls.push(`under:${event.key}`)
function press(key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })
  ;(document.activeElement ?? document.body).dispatchEvent(event)
  return event
}

describe("the tour's keyboard", () => {
  test("arrows and Escape move and skip, and reach nothing under the tour", () => {
    expect(["ArrowRight", "ArrowLeft", "Escape"].map((key) => press(key).defaultPrevented)).toEqual([true, true, true])
    expect(calls).toEqual(["next", "back", "skip"])
  })

  test("Enter and Space are left to the button in focus, whichever it is", () => {
    button("back").focus()
    expect(press("Enter").defaultPrevented).toBe(false)
    expect(press(" ").defaultPrevented).toBe(false)
    expect(calls).toEqual([])
  })

  test("Enter goes on when no button of the card has the focus", () => {
    button("under").focus()
    expect(press("Enter").defaultPrevented).toBe(true)
    expect(calls).toEqual(["next"])
  })

  test("a held key goes on once", () => {
    press("ArrowRight")
    press("ArrowRight", { repeat: true })
    expect(press("Enter", { repeat: true }).defaultPrevented).toBe(true)
    expect(calls).toEqual(["next"])
  })

  test("Tab goes round inside the card, both ways", () => {
    const names = ["next"]
    const tab = (shiftKey: boolean) => {
      press("Tab", { shiftKey })
      names.push((document.activeElement as HTMLButtonElement).name)
    }
    tab(false)
    tab(false)
    tab(true)
    tab(true)
    expect(names).toEqual(["next", "one", "back", "one", "next"])
  })

  test("any other key stops here", () => {
    expect(press("a").defaultPrevented).toBe(true)
    expect(press("n", { metaKey: true }).defaultPrevented).toBe(true)
    expect(press("n", { ctrlKey: true }).defaultPrevented).toBe(true)
    expect(calls).toEqual([])
  })

  test("a letter ends a tour that came by itself and goes on to the app; other keys still move it", () => {
    typed = () => calls.push("typed")
    expect(press("f").defaultPrevented).toBe(false)
    expect(press("F", { shiftKey: true }).defaultPrevented).toBe(false)
    expect(calls).toEqual(["typed", "under:f", "typed", "under:F"])
    calls = []
    expect(press("f", { metaKey: true }).defaultPrevented).toBe(true)
    // Space presses the button in focus, as anywhere.
    expect(press(" ").defaultPrevented).toBe(false)
    press("ArrowRight")
    expect(calls).toEqual(["next"])
  })

  test("so does an accent, and a sign made with AltGr or a Mac's Option, but no shortcut", () => {
    typed = () => calls.push("typed")
    const ends = (key: string, init: KeyboardEventInit = {}) => {
      calls = []
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })
      // The test page answers "AltGraph" with the Alt key.
      event.getModifierState = (name) => name === "AltGraph" && Boolean(init.modifierAltGraph)
      button("next").dispatchEvent(event)
      return calls.includes("typed")
    }
    const both = { ctrlKey: true, altKey: true }
    expect(ends("Dead")).toBe(true)
    expect(ends("@", both)).toBe(true)
    expect(ends("@", { modifierAltGraph: true })).toBe(true)
    expect(ends("f", { altKey: true })).toBe(false)
    expect(ends("ArrowRight", both)).toBe(false)
    mac = true
    expect(ends("Dead", { altKey: true })).toBe(true)
    expect(ends("@", { altKey: true })).toBe(true)
    // VoiceOver's own keys, and a shortcut.
    expect(ends("a", both)).toBe(false)
    expect(ends("Dead", both)).toBe(false)
    expect(ends("a", { ctrlKey: true })).toBe(false)
    expect(ends("a", { metaKey: true })).toBe(false)
  })

  test("the system's keys pass", () => {
    const system: [string, KeyboardEventInit][] = [
      ["q", { metaKey: true }],
      ["h", { metaKey: true }],
      ["m", { metaKey: true }],
      ["F4", { altKey: true }],
      ["q", { ctrlKey: true }],
      ["ArrowRight", { ctrlKey: true, altKey: true }],
      ["Meta", { metaKey: true }],
    ]
    expect(system.map(([key, init]) => press(key, init).defaultPrevented)).toEqual(system.map(() => false))
    expect(calls).toEqual(system.map(([key]) => `under:${key}`))
  })
})

test("the key that ended the tour does nothing more while it is held", () => {
  window.removeEventListener("keydown", listener!, true)
  dropHeldKey()
  expect(press("Enter", { repeat: true }).defaultPrevented).toBe(true)
  expect(calls).toEqual([])
  window.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter" }))
  expect(press("Enter").defaultPrevented).toBe(false)
  expect(calls).toEqual(["under:Enter"])
})
