import { expect, test } from "bun:test"
import { readFollowup, readSignature, readStopScope, restoredSettings } from "./settings"

// A store saved before the editor settings existed has no editor block at all.
const defaults = restoredSettings({} as Parameters<typeof restoredSettings>[0])

test("Restore default settings keeps Vector Tab off for someone who switched it off", () => {
  const restored = restoredSettings({ editor: { ...defaults.editor, aiAutocomplete: false, fontSize: 22 } })
  expect(restored.editor.aiAutocomplete).toBe(false)
  // Everything else really is the default again.
  expect(restored.editor.fontSize).toBe(defaults.editor.fontSize)
  expect({ ...restored, editor: { ...restored.editor, aiAutocomplete: true } }).toEqual(defaults)
})

test("Restore default settings leaves Vector Tab at its default, on, otherwise", () => {
  expect(defaults.editor.aiAutocomplete).toBe(true)
  expect(restoredSettings({ editor: { ...defaults.editor, aiAutocomplete: true } })).toEqual(defaults)
  // Keeping it off for one reset never changes the defaults the next reset uses.
  restoredSettings({ editor: { ...defaults.editor, aiAutocomplete: false } })
  expect(restoredSettings({} as Parameters<typeof restoredSettings>[0]).editor.aiAutocomplete).toBe(true)
})

test("Codium 80% notifications require opting in and reset to off", () => {
  expect(defaults.codium.alert80).toBe(false)
  const saved = { editor: defaults.editor, codium: { alert80: true } }
  expect(restoredSettings(saved).codium.alert80).toBe(false)
})

test("follow-ups steer and Stop stops only the main turn by default, and a reset puts both back", () => {
  expect(defaults.general.followup).toBe("steer")
  expect(defaults.general.stopScope).toBe("turn")
  const saved = { editor: defaults.editor, general: { ...defaults.general, followup: "queue", stopScope: "all" } }
  const restored = restoredSettings(saved as Parameters<typeof restoredSettings>[0])
  expect(restored.general.followup).toBe("steer")
  expect(restored.general.stopScope).toBe("turn")
})

test("a stored follow-up mode reads as saved, and the steer an earlier migration wrote still reads as steer", () => {
  // An earlier version's migration wrote "steer" for everyone who had "queue".
  expect(readFollowup("steer")).toBe("steer")
  expect(readFollowup("queue")).toBe("queue")
  // Nothing saved yet, or something this version does not know, is the default.
  for (const value of [undefined, null, "", "Queue", "interrupt", 1, true]) expect(readFollowup(value)).toBe("steer")
})

test("only an explicit all makes Stop include helpers", () => {
  expect(readStopScope("all")).toBe("all")
  expect(readStopScope("turn")).toBe("turn")
  for (const value of [undefined, null, "", "helpers", "ALL", 1]) expect(readStopScope(value)).toBe("turn")
})

test("the Signature shell has no stored default, and a reset keeps what was chosen, on or off", () => {
  expect(defaults.shell).toEqual({})
  const reset = (shell: Parameters<typeof readSignature>[0]) =>
    restoredSettings({ editor: defaults.editor, ...(shell ? { shell } : {}) }).shell
  for (const byDefault of [false, true]) {
    // An old saved file has no shell group.
    expect(readSignature(reset(undefined), byDefault)).toBe(byDefault)
    // What builds before `signatureChoice` stored: on was chosen, off was only the default of the day.
    expect(readSignature(reset({ signature: true }), byDefault)).toBe(true)
    expect(readSignature(reset({ signature: false }), byDefault)).toBe(byDefault)
    for (const chosen of [true, false])
      for (const signature of [undefined, true, false])
        expect(readSignature(reset({ signature, signatureChoice: chosen }), byDefault)).toBe(chosen)
  }
})
