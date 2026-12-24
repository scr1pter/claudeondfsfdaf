// The person's own shortcuts win over the override commands' defaults (override-keys.ts).
import { expect, test } from "bun:test"
import { keydownCommand } from "@/context/command"
import { keyStays, overrideKeymap, type OverrideOption, recordsKeys } from "./override-keys"

// In the registry's order, by id.
const defaults: OverrideOption[] = [
  { id: "session.new", title: "New session", keybind: "ctrl+n" },
  { id: "sidebar.toggle", title: "Sidebar", keybind: "ctrl+b" },
  { id: "vxs.history.back", title: "Back", keybind: "ctrl+[", replaces: "common.goBack" },
]
const press = (key: string, own?: Record<string, string>) => {
  const target = keydownCommand(new KeyboardEvent("keydown", { key, ctrlKey: true }), {
    palette: new Set(),
    keymap: overrideKeymap(defaults, own),
  })
  return typeof target === "object" ? target.id : target
}

test("nothing recorded: the defaults", () => {
  expect([press("b"), press("n")]).toEqual(["sidebar.toggle", "session.new"])
})

test("recorded again: the new keys, and no longer the old ones", () => {
  const own = { "sidebar.toggle": "ctrl+j" }
  expect([press("j", own), press("b", own), press("n", own)]).toEqual(["sidebar.toggle", undefined, "session.new"])
})

test("cleared: no keys", () => {
  expect(press("b", { "sidebar.toggle": "none" })).toBeUndefined()
})

test("the old key given to another command is that command's", () => {
  // Another override command.
  expect(press("b", { "sidebar.toggle": "none", "session.new": "ctrl+b" })).toBe("session.new")
  // Whatever their order, and with the other default never changed.
  expect(press("n", { "sidebar.toggle": "ctrl+n" })).toBe("sidebar.toggle")
  expect(press("b", { "session.new": "ctrl+b" })).toBe("session.new")
  // One of today's commands: the key is let through to it, even when the default was never changed.
  expect(press("b", { "sidebar.toggle": "ctrl+j", "file.open": "ctrl+b" })).toBeUndefined()
  expect(press("b", { "file.open": "ctrl+b" })).toBeUndefined()
})

test("what was recorded for the command of today that it replaces counts", () => {
  expect(press("[")).toBe("vxs.history.back")
  expect(press("[", { "common.goBack": "none" })).toBeUndefined()
  expect([press("j", { "common.goBack": "ctrl+j" }), press("[", { "common.goBack": "ctrl+j" })]).toEqual([
    "vxs.history.back",
    undefined,
  ])
})

test("a key recorded for a command that cannot run now does not go back to a default", () => {
  const off = defaults.map((option) => ({ ...option, disabled: option.id === "session.new" }))
  const keymap = overrideKeymap(off, { "session.new": "ctrl+b" })
  const event = new KeyboardEvent("keydown", { key: "b", ctrlKey: true })
  expect(keydownCommand(event, { palette: new Set(), keymap })).toBeUndefined()
})

/** Whether a key pressed inside `html` stays there. */
const stays = (html: string, init: KeyboardEventInit) => {
  document.body.innerHTML = html
  const seen: boolean[] = []
  document.addEventListener("keydown", (event) => seen.push(keyStays(event)), { once: true })
  document.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true }))
  return seen[0]
}

test("in a terminal, Ctrl with one key goes to the shell, and every other key to the commands", () => {
  const shell = '<div data-component="terminal"><textarea></textarea></div>'
  for (const key of ["p", "k", "n", "b", "["]) expect(stays(shell, { key, ctrlKey: true })).toBe(true)
  expect(stays(shell, { key: "k", metaKey: true })).toBe(false)
  expect(stays(shell, { key: "E", ctrlKey: true, shiftKey: true })).toBe(false)
  expect(stays(shell, { key: "ArrowUp", altKey: true })).toBe(false)
})

test("in the code editor, its own keys stay and the others are the commands'", () => {
  const code = '<div data-inline-edit><div class="monaco-editor"><textarea></textarea></div></div>'
  for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
    expect(stays(code, { key: "k", ...mod })).toBe(true)
    expect(stays(code, { key: "[", code: "BracketLeft", ...mod })).toBe(true)
    expect(stays(code, { key: "]", code: "BracketRight", ...mod })).toBe(true)
    // Dvorak.
    expect(stays(code, { key: "[", code: "Minus", ...mod })).toBe(true)
    expect(stays(code, { key: "L", shiftKey: true, ...mod })).toBe(true)
    for (const key of ["p", "n", "b"]) expect(stays(code, { key, ...mod })).toBe(false)
  }
  expect(stays(code, { key: "ArrowUp", altKey: true })).toBe(true)
  expect(stays("<textarea></textarea>", { key: "k", ctrlKey: true })).toBe(false)
})

test("a finished terminal and a watched file use no keys, and K needs Edit with Vector", () => {
  const ended = '<div data-component="terminal" data-read-only><textarea></textarea></div>'
  const watched = '<div data-read-only><div class="monaco-editor"><textarea></textarea></div></div>'
  const plain = '<div><div class="monaco-editor"><textarea></textarea></div></div>'
  for (const html of [ended, watched, plain]) expect(stays(html, { key: "k", ctrlKey: true })).toBe(false)
  expect(stays(watched, { key: "[", code: "BracketLeft", ctrlKey: true })).toBe(false)
})

test("while a new shortcut is recorded, every key is the recorder's", () => {
  document.body.innerHTML = '<input data-part="recorder" readonly /><textarea></textarea>'
  const taken = (selector: string) => {
    const seen: boolean[] = []
    window.addEventListener("keydown", (event) => seen.push(recordsKeys(event)), { once: true, capture: true })
    document
      .querySelector(selector)!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }))
    return seen[0]
  }
  expect([taken("input"), taken("textarea")]).toEqual([true, false])
})
