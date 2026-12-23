// The person's own shortcuts win over the override commands' defaults (override-keys.ts).
import { expect, test } from "bun:test"
import { keydownCommand, type CommandOption } from "@/context/command"
import { overrideKeymap } from "./override-keys"

const defaults: CommandOption[] = [
  { id: "sidebar.toggle", title: "Sidebar", keybind: "ctrl+b" },
  { id: "session.new", title: "New session", keybind: "ctrl+n" },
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
  // One of today's commands: the key is let through to it, even when the default was never changed.
  expect(press("b", { "sidebar.toggle": "ctrl+j", "file.open": "ctrl+b" })).toBeUndefined()
  expect(press("b", { "file.open": "ctrl+b" })).toBeUndefined()
})
