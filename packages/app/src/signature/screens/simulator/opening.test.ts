import { describe, expect, test } from "bun:test"
import type { Message, Part } from "@vectordevai/sdk/v2"
import type { Snapshot } from "@/features/simulator/types"
import { opensSimulator, simulatorCalls, simulatorUse } from "./opening"

const snapshot = (more: Partial<Snapshot> = {}): Snapshot => ({
  hub: false,
  devices: [],
  targets: [],
  touch: "ready",
  orientation: "portrait",
  appearance: "dark",
  ...more,
})
const mine = snapshot({ lease: { sessionID: "s1", control: "agent" } })
const use = (more: Partial<Parameters<typeof simulatorUse>[0]>) =>
  simulatorUse({ sessionID: "s1", working: true, calls: [], ...more })
const nothing = { driving: false, line: false, started: false }

describe("simulatorCalls", () => {
  test("reads the turn at work only", () => {
    const messages = [
      { id: "u1", role: "user" },
      { id: "a1", role: "assistant" },
      { id: "u2", role: "user" },
      { id: "a2", role: "assistant" },
      { id: "a3", role: "assistant" },
    ] as Message[]
    const call = (tool: string, action: string, status: string) =>
      ({ type: "tool", tool, state: { status, input: { action } } }) as unknown as Part
    expect(
      simulatorCalls(messages, {
        a1: [call("simulator", "run", "completed")],
        a2: [call("simulator", "tap", "completed"), call("bash", "tap", "completed")],
        a3: [call("simulator", "type", "running")],
      }),
    ).toEqual([
      { action: "tap", status: "completed" },
      { action: "type", status: "running" },
    ])
  })
})

describe("simulatorUse", () => {
  test("a finished step with this session's lease is use", () => {
    const calls = [{ action: "tap", status: "completed" as const }]
    expect(use({ calls, snapshot: mine })).toEqual({ driving: true, line: true, started: true })
    expect(use({ calls, snapshot: mine, working: false })).toEqual(nothing)
  })

  test("a lease from an earlier turn is not, nor is another session's", () => {
    expect(use({ snapshot: mine })).toEqual({ driving: true, line: false, started: false })
    expect(
      use({
        calls: [{ action: "tap", status: "completed" }],
        snapshot: snapshot({ lease: { sessionID: "s2", control: "agent" } }),
      }),
    ).toEqual(nothing)
  })

  test("a waiting ask shows in the work line and does not open the pane", () => {
    const calls = [{ action: "run", status: "running" as const }]
    for (const permission of ["simulator", "simulator_build"])
      expect(use({ calls, permission, snapshot: mine })).toMatchObject({ line: true, started: false })
    expect(use({ permission: "bash" })).toEqual(nothing)
  })

  test("a refused call and a look at the devices do not open the pane", () => {
    expect(use({ calls: [{ action: "tap", status: "error" }], snapshot: mine }).started).toBe(false)
    expect(use({ calls: [{ action: "list", status: "running" }], snapshot: mine })).toMatchObject({
      line: true,
      started: false,
    })
  })

  test("a build counts when this session's agent runs it", () => {
    const building = snapshot({ build: { phase: "building", startedAt: 0, errors: 0 } })
    expect(use({ snapshot: building })).toEqual(nothing)
    expect(use({ snapshot: building, calls: [{ action: "run", status: "running" }] })).toEqual({
      driving: true,
      line: true,
      started: true,
    })
  })

  test("the person's control stops the chip's orbit and keeps the work line", () => {
    expect(
      use({
        calls: [{ action: "tap", status: "running" }],
        snapshot: snapshot({ lease: { sessionID: "s1", control: "person" } }),
      }),
    ).toMatchObject({ driving: false, line: true })
  })
})

describe("opensSimulator", () => {
  const now = { started: true, available: true, width: 1100, run: "u2" }

  test("once a run, at 1100 px or wider, when the pane can open", () => {
    expect(opensSimulator(now)).toBe(true)
    expect(opensSimulator({ ...now, handled: "u1" })).toBe(true)
    expect(opensSimulator({ ...now, handled: "u2" })).toBe(false)
    expect(opensSimulator({ ...now, width: 1099 })).toBe(false)
    expect(opensSimulator({ ...now, available: false })).toBe(false)
    expect(opensSimulator({ ...now, started: false })).toBe(false)
    expect(opensSimulator({ ...now, run: undefined })).toBe(false)
  })
})
