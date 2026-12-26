import { afterEach, describe, expect, test } from "bun:test"
import { SIGNATURE_MIRROR_KEY } from "@/signature/flag"
import {
  altGraphHeld,
  commandKeymap,
  formatKeybind,
  keydownCommand,
  matchKeybind,
  parseKeybind,
  recordedKeys,
  type CommandOption,
} from "./command"

/**
 * A keydown as a browser reports it. happy-dom says AltGraph is held whenever Alt is; a browser says so only for the
 * AltGr key (which Windows also reports as Ctrl+Alt), so a plain Ctrl+Alt press here reports no AltGraph.
 */
function keydown(init: KeyboardEventInit & { altGraph?: boolean }) {
  const { altGraph = false, ...rest } = init
  const event = new KeyboardEvent("keydown", rest)
  // The layout's own code for the key; happy-dom leaves it out.
  Object.defineProperty(event, "keyCode", { value: init.keyCode ?? 0 })
  const state = event.getModifierState.bind(event)
  Object.defineProperty(event, "getModifierState", {
    value: (key: string) => (key === "AltGraph" ? altGraph : state(key)),
  })
  return event
}

describe("command keybind helpers", () => {
  test("parseKeybind handles aliases and multiple combos", () => {
    const keybinds = parseKeybind("control+option+k, mod+shift+comma")

    expect(keybinds).toHaveLength(2)
    expect(keybinds[0]).toEqual({
      key: "k",
      ctrl: true,
      meta: false,
      shift: false,
      alt: true,
    })
    expect(keybinds[1]?.shift).toBe(true)
    expect(keybinds[1]?.key).toBe("comma")
    expect(Boolean(keybinds[1]?.ctrl || keybinds[1]?.meta)).toBe(true)
  })

  test("parseKeybind treats none and empty as disabled", () => {
    expect(parseKeybind("none")).toEqual([])
    expect(parseKeybind("")).toEqual([])
  })

  test("matchKeybind normalizes punctuation keys", () => {
    const keybinds = parseKeybind("ctrl+comma, shift+plus, meta+space")

    expect(matchKeybind(keybinds, new KeyboardEvent("keydown", { key: ",", ctrlKey: true }))).toBe(true)
    expect(matchKeybind(keybinds, new KeyboardEvent("keydown", { key: "+", shiftKey: true }))).toBe(true)
    expect(matchKeybind(keybinds, new KeyboardEvent("keydown", { key: " ", metaKey: true }))).toBe(true)
    expect(matchKeybind(keybinds, keydown({ key: ",", ctrlKey: true, altKey: true }))).toBe(false)
  })

  test("matchKeybind supports bracket keys", () => {
    const keybinds = parseKeybind("mod+alt+[, mod+alt+]")
    const prev = keybinds[0]
    const next = keybinds[1]

    expect(matchKeybind(keybinds, keydown({ key: "[", ctrlKey: prev?.ctrl, metaKey: prev?.meta, altKey: true }))).toBe(
      true,
    )
    expect(matchKeybind(keybinds, keydown({ key: "]", ctrlKey: next?.ctrl, metaKey: next?.meta, altKey: true }))).toBe(
      true,
    )
  })

  test("formatKeybind returns human readable output", () => {
    const display = formatKeybind("ctrl+alt+arrowup")

    expect(display).toContain("↑")
    expect(display.includes("Ctrl") || display.includes("⌃")).toBe(true)
    expect(display.includes("Alt") || display.includes("⌥")).toBe(true)
    expect(formatKeybind("none")).toBe("")
  })

  test("formatKeybind prefers the first combo", () => {
    const display = formatKeybind("mod+k,mod+p")

    expect(display.includes("K") || display.includes("k")).toBe(true)
    expect(display.includes("P") || display.includes("p")).toBe(false)
  })

  test("AltGraph+B does not fire a ctrl+alt+b binding, and Ctrl+Alt+B does", () => {
    const keybinds = parseKeybind("ctrl+alt+b")
    // Windows reports AltGr as Ctrl+Alt with AltGraph held.
    const altGr = keydown({ key: "b", ctrlKey: true, altKey: true, altGraph: true })
    const ctrlAlt = keydown({ key: "b", ctrlKey: true, altKey: true })
    expect(matchKeybind(keybinds, altGr)).toBe(false)
    expect(matchKeybind(keybinds, ctrlAlt)).toBe(true)

    // The command keymap the palette and shortcuts share skips it too, before anything runs.
    let ran = 0
    const promote: CommandOption = {
      id: "backgroundTasks.promote",
      title: "Move to background",
      keybind: "ctrl+alt+b",
      onSelect: () => ran++,
    }
    const keymap = commandKeymap([promote])
    expect(keydownCommand(altGr, { palette: new Set(), keymap })).toBeUndefined()
    expect(keydownCommand(ctrlAlt, { palette: new Set(), keymap })).toBe(promote)
    expect(ran).toBe(0)
  })

  test("AltGr is never treated as held on a Mac, where Option is Alt", () => {
    const option = keydown({ key: "b", ctrlKey: true, altKey: true, altGraph: true })
    expect(altGraphHeld(option, false)).toBe(true)
    // Firefox on macOS reports Option as AltGraph; Ctrl+Option+B still runs its binding there.
    expect(altGraphHeld(option, true)).toBe(false)
    expect(altGraphHeld(keydown({ key: "b", ctrlKey: true, altKey: true }), false)).toBe(false)
  })
})

describe("shortcuts by the place of the key, in the Signature shell", () => {
  afterEach(() => localStorage.removeItem(SIGNATURE_MIRROR_KEY))
  const browser: CommandOption = { id: "panels.open.preview", title: "Browser", keybind: "meta+alt+2" }
  const run = (option: CommandOption, init: KeyboardEventInit) =>
    keydownCommand(keydown(init), { palette: new Set(), keymap: commandKeymap([option]) })
  // Option turns the character on a Mac: a synthetic event that said key "2" would hide the fault.
  const pressed = { key: "™", code: "Digit2", metaKey: true, altKey: true }

  test("Option with a digit runs its command, and today's shell does not change", () => {
    localStorage.setItem(SIGNATURE_MIRROR_KEY, "0")
    expect(run(browser, pressed)).toBeUndefined()
    expect(matchKeybind(parseKeybind("meta+alt+2"), keydown(pressed))).toBe(false)
    localStorage.setItem(SIGNATURE_MIRROR_KEY, "1")
    expect(run(browser, pressed)).toBe(browser)
    expect(matchKeybind(parseKeybind("meta+alt+2"), keydown(pressed))).toBe(true)
    expect(run(browser, { ...pressed, code: "Digit3" })).toBeUndefined()
    expect(run(browser, { ...pressed, altKey: false })).toBeUndefined()
  })

  test("Shift with a digit, and Option with a letter or bracket, run too", () => {
    localStorage.setItem(SIGNATURE_MIRROR_KEY, "1")
    const bound = (keybind: string): CommandOption => ({ id: keybind, title: keybind, keybind })
    expect(run(bound("ctrl+shift+2"), { key: "@", code: "Digit2", ctrlKey: true, shiftKey: true })).toBeDefined()
    expect(run(bound("meta+alt+b"), { key: "∫", code: "KeyB", keyCode: 66, metaKey: true, altKey: true })).toBeDefined()
    expect(run(bound("meta+alt+["), { key: "“", code: "BracketLeft", metaKey: true, altKey: true })).toBeDefined()
    expect(run(bound("meta+alt+]"), { key: "‘", code: "BracketRight", metaKey: true, altKey: true })).toBeDefined()
  })

  test("a letter the layout did type stands, wherever its key is", () => {
    localStorage.setItem(SIGNATURE_MIRROR_KEY, "1")
    // Dvorak: the key marked N types B.
    const dvorak = { key: "b", code: "KeyN", ctrlKey: true, altKey: true }
    const bound = (keybind: string): CommandOption => ({ id: keybind, title: keybind, keybind })
    expect(run(bound("ctrl+alt+n"), dvorak)).toBeUndefined()
    expect(run(bound("ctrl+alt+b"), dvorak)).toBeDefined()
  })

  test("on a German Mac ⌥⌘5 is the 5, though it types a bracket", () => {
    localStorage.setItem(SIGNATURE_MIRROR_KEY, "1")
    const five: CommandOption = { id: "five", title: "five", keybind: "meta+alt+5" }
    const bracket: CommandOption = { id: "bracket", title: "bracket", keybind: "meta+alt+[" }
    const event = keydown({ key: "[", code: "Digit5", metaKey: true, altKey: true })
    expect(keydownCommand(event, { palette: new Set(), keymap: commandKeymap([bracket, five]) })).toBe(five)
    // With nothing on the digit, the bracket it types still works.
    expect(keydownCommand(event, { palette: new Set(), keymap: commandKeymap([bracket]) })).toBe(bracket)
  })

  test("a recorded shortcut is saved as the key pressed, so a clash is seen", () => {
    localStorage.setItem(SIGNATURE_MIRROR_KEY, "0")
    const at = keydown({ key: "@", code: "Digit2", ctrlKey: true, shiftKey: true })
    expect(recordedKeys(at)).toEqual(["@"])
    localStorage.setItem(SIGNATURE_MIRROR_KEY, "1")
    // The character too, so the shortcut still works in today's shell.
    expect(recordedKeys(at)).toEqual(["2", "@"])
    expect(recordedKeys(keydown(pressed))).toEqual(["2", "™"])
    expect(recordedKeys(keydown({ key: "[", code: "Digit5", metaKey: true, altKey: true }))).toEqual(["5"])
    expect(recordedKeys(keydown({ key: "Dead", code: "KeyE", metaKey: true, altKey: true }))).toEqual(["e"])
    expect(recordedKeys(keydown({ key: "?", code: "Slash", shiftKey: true }))).toEqual(["?"])
    expect(recordedKeys(keydown({ key: ",", code: "Comma", metaKey: true }))).toEqual(["comma"])
  })

  test("a shortcut the user saved goes before another command's default", () => {
    localStorage.setItem(SIGNATURE_MIRROR_KEY, "1")
    const own: CommandOption = { id: "own", title: "own", keybind: "meta+alt+2" }
    const options = [browser, own]
    const run = (keymap: ReturnType<typeof commandKeymap>) =>
      keydownCommand(keydown(pressed), { palette: new Set(), keymap })
    expect(run(commandKeymap(options))).toBe(browser)
    expect(run(commandKeymap(options, (option) => option.id === "own"))).toBe(own)
  })

  test("other layouts: a letter is the one on the key, and a key that is no bracket never becomes one", () => {
    const alt = { metaKey: true, altKey: true }
    localStorage.setItem(SIGNATURE_MIRROR_KEY, "1")
    // ⌥⌘A on a French Mac, where A stands at Q's place.
    expect(recordedKeys(keydown({ key: "æ", code: "KeyQ", keyCode: 65, ...alt }))).toEqual(["a", "æ"])
    // German Ü and Dvorak / stand where a US keyboard has "[".
    expect(recordedKeys(keydown({ key: "Ü", code: "BracketLeft", ctrlKey: true, shiftKey: true }))).toEqual(["ü"])
    const previous: CommandOption = { id: "previous", title: "previous", keybind: "ctrl+alt+[, meta+alt+[" }
    const run = (init: KeyboardEventInit) =>
      keydownCommand(keydown(init), { palette: new Set(), keymap: commandKeymap([previous]) })
    expect(run({ key: "/", code: "BracketLeft", ctrlKey: true, altKey: true })).toBeUndefined()
    expect(run({ key: "“", code: "BracketLeft", ...alt })).toBe(previous)
    // Dvorak has "[" at the minus key.
    expect(run({ key: "“", code: "Minus", keyCode: 219, ...alt })).toBe(previous)
  })

  test("AltGr and an input method run nothing and record nothing", () => {
    localStorage.setItem(SIGNATURE_MIRROR_KEY, "1")
    const eight: CommandOption = {
      id: "eight",
      title: "eight",
      keybind: "ctrl+alt+8, ctrl+shift+2, ctrl+shift+process",
    }
    const keymap = commandKeymap([eight])
    const bracket = keydown({ key: "[", code: "Digit8", ctrlKey: true, altKey: true, altGraph: true })
    const writing = keydown({ key: "Process", code: "Digit2", ctrlKey: true, shiftKey: true, isComposing: true })
    for (const event of [bracket, writing]) {
      expect(keydownCommand(event, { palette: new Set(), keymap })).toBeUndefined()
      expect(recordedKeys(event)).toEqual([])
    }
  })

  test("a shortcut saved earlier as the character Option made still runs", () => {
    localStorage.setItem(SIGNATURE_MIRROR_KEY, "1")
    const saved: CommandOption = { id: "saved", title: "saved", keybind: "meta+alt+™" }
    expect(keydownCommand(keydown(pressed), { palette: new Set(), keymap: commandKeymap([browser, saved]) })).toBe(
      saved,
    )
  })

  test("the character comes before the place", () => {
    localStorage.setItem(SIGNATURE_MIRROR_KEY, "1")
    const at: CommandOption = { id: "at", title: "at", keybind: "ctrl+shift+@" }
    const two: CommandOption = { id: "two", title: "two", keybind: "ctrl+shift+2" }
    const event = keydown({ key: "@", code: "Digit2", ctrlKey: true, shiftKey: true })
    expect(keydownCommand(event, { palette: new Set(), keymap: commandKeymap([two, at]) })).toBe(at)
  })
})
