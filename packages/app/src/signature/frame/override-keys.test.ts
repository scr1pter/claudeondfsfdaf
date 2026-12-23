// The person's own shortcuts win over the override commands' defaults (override-keys.ts).
import { expect, test } from "bun:test"
import { keydownCommand } from "@/context/command"
import { overrideKeymap, type OverrideOption } from "./override-keys"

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
