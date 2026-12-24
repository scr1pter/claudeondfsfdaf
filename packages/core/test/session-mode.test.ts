import { expect, test } from "bun:test"
import { Effect } from "effect"
import { SessionMode } from "@vectordevai/core/session/mode"
import { PermissionMode } from "@vectordevai/schema/permission-mode"

const mark = (mode: PermissionMode.Mode) => ({ metadata: { [PermissionMode.KEY]: { mode, by: "window" } } })
const effective = (sessions: Record<string, PermissionMode.Node & { parentID?: string }>, id = "own") =>
  Effect.runSync(SessionMode.effective((key) => Effect.succeed(sessions[key]), id))?.mode

test("the mode is the session's own, or that of the nearest one above it", () => {
  expect(effective({ own: {} })).toBeUndefined()
  expect(effective({ own: mark("manual") })).toBe("manual")
  expect(effective({ own: { parentID: "up" }, up: { parentID: "top" }, top: mark("manual") })).toBe("manual")
  expect(effective({ own: { parentID: "up", ...mark("full") }, up: mark("manual") })).toBe("full")
  expect(effective({ own: { parentID: "gone" } })).toBeUndefined()
})

test("Vector's own runs take no mode from the conversation above them", () => {
  expect(effective({ own: { parentID: "up", internal: "vectorscope" }, up: mark("manual") })).toBeUndefined()
  expect(
    effective({ own: { parentID: "run" }, run: { parentID: "up", internal: "swarm" }, up: mark("manual") }),
  ).toBeUndefined()
})

test("what cannot be read is Manual, never a conversation without a mode", () => {
  for (const value of [null, "full", { mode: "full" }, { mode: "other", by: "window" }])
    expect(effective({ own: { metadata: { [PermissionMode.KEY]: value } } })).toBe("manual")
  expect(effective({ own: { parentID: "up" }, up: { parentID: "own" } })).toBe("manual")
  const deep = Object.fromEntries(Array.from({ length: 80 }, (_, index) => [`${index}`, { parentID: `${index + 1}` }]))
  expect(effective(deep, "0")).toBe("manual")
})
