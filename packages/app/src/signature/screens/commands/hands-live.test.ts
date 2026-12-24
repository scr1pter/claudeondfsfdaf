import { describe, expect, test } from "bun:test"
import type { Computer } from "@vectordevai/schema/computer"
import { dict } from "@/i18n/en"
import { hands } from "../../i18n/hands"
import { handsLive } from "./hands-live"

const words: Record<string, string> = { ...dict, ...hands }
const t = ((key: string, params?: Record<string, string>) =>
  words[key]!.replace(/{{\s*(\w+)\s*}}/g, (_, name: string) => params?.[name] ?? "")) as Parameters<typeof handsLive>[2]

const state = (patch: Partial<Computer.ComputerState>): Computer.ComputerState => ({
  phase: "working",
  backend: "local-macos",
  mode: "foreground",
  holder: { sessionID: "ses_1" as never, directory: "/repo" as never, title: "Notes", startedAt: 1, actions: 3 },
  apps: [],
  step: "Typing in Notes",
  queue: [],
  escStops: true,
  stopChord: "Command+Shift+Escape",
  lease: 1,
  reduceMotion: false,
  ...patch,
})

describe("handsLive", () => {
  test("a working run says the desktop's step", () => {
    expect(handsLive(state({}), "ses_1", t)).toEqual({ held: false, text: "Typing in Notes" })
  })

  test("taking over says who has control; another pause keeps today's sentence", () => {
    for (const pause of ["input", "button"] as const)
      expect(handsLive(state({ phase: "paused", pause }), "ses_1", t)).toEqual({
        held: true,
        text: "Paused · you have control",
      })
    expect(
      handsLive(state({ phase: "paused", pause: "secure_input", secureInputHolder: "Mail" }), "ses_1", t)?.text,
    ).toBe("Paused — secure typing is on in “Mail”")
  })

  test("a question or a handoff needs the person", () => {
    for (const phase of ["asking", "handoff"] as const)
      expect(handsLive(state({ phase }), "ses_1", t)).toEqual({ held: true, text: "Needs you" })
  })

  test("nothing for another conversation, a finished or stopped run, or no state", () => {
    expect(handsLive(state({}), "ses_2", t)).toBeUndefined()
    expect(handsLive(state({ phase: "done" }), "ses_1", t)).toBeUndefined()
    expect(handsLive(state({ phase: "stopped" }), "ses_1", t)).toBeUndefined()
    expect(handsLive(undefined, "ses_1", t)).toBeUndefined()
  })
})
