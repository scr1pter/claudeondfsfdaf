import { expect, test } from "bun:test"
import { Effect } from "effect"
import { SessionMode } from "@vectordevai/core/session/mode"
import { PermissionMode } from "@vectordevai/schema/permission-mode"

const mark = (mode: PermissionMode.Mode) => ({ metadata: { [PermissionMode.KEY]: { mode, by: "window" } } })
const effective = (sessions: Record<string, PermissionMode.Node & { parentID?: string }>, id = "own") =>
  Effect.runSync(SessionMode.effective((key) => Effect.succeed(sessions[key]), id))?.mode

test("the mode is that of the conversation at the top, whatever a session below it holds", () => {
  expect(effective({ own: {} })).toBeUndefined()
  expect(effective({ own: mark("manual") })).toBe("manual")
  expect(effective({ own: { parentID: "up" }, up: { parentID: "top" }, top: mark("manual") })).toBe("manual")
  // The latest choice for the conversation reaches a helper that has a mark of its own, both ways.
  expect(effective({ own: { parentID: "up", ...mark("full") }, up: mark("manual") })).toBe("manual")
  expect(effective({ own: { parentID: "up", ...mark("manual") }, up: mark("full") })).toBe("full")
  expect(
    effective({ own: { parentID: "up" }, up: { parentID: "top", ...mark("full") }, top: mark("manual") }),
  ).toBe("manual")
  expect(effective({ own: { parentID: "up", ...mark("manual") }, up: {} })).toBe("manual")
  expect(effective({ own: { parentID: "gone" } })).toBeUndefined()
})

test("Vector's own runs take no mode from the conversation above them", () => {
  expect(effective({ own: { parentID: "up", internal: "vectorscope" }, up: mark("manual") })).toBeUndefined()
  expect(
    effective({ own: { parentID: "run" }, run: { parentID: "up", internal: "swarm" }, up: mark("manual") }),
  ).toBeUndefined()
  expect(effective({ own: { parentID: "up", internal: "swarm", ...mark("full") }, up: mark("manual") })).toBe("full")
})

test("a window that read the sessions says the same", () => {
  expect(PermissionMode.of([])).toBeUndefined()
  expect(PermissionMode.of([{}, mark("manual")])?.mode).toBe("manual")
  expect(PermissionMode.of([mark("full"), {}, mark("manual")])?.mode).toBe("manual")
  expect(PermissionMode.of([mark("manual"), {}])?.mode).toBe("manual")
  expect(PermissionMode.of([{ internal: "swarm" }, mark("manual")])).toBeUndefined()
  expect(PermissionMode.of([{}, { internal: "swarm", ...mark("full") }, mark("manual")])?.mode).toBe("full")
})

test("what cannot be read is Manual, never a conversation without a mode", () => {
  for (const value of [
    null,
    "full",
    { mode: "full" },
    { mode: "other", by: "window" },
    // Full access is always a window's choice.
    { mode: "full", by: PermissionMode.STARTED },
    { mode: "full", by: "" },
  ])
    expect(effective({ own: { metadata: { [PermissionMode.KEY]: value } } })).toBe("manual")
  expect(effective({ own: { parentID: "up" }, up: { parentID: "own" } })).toBe("manual")
  const deep = Object.fromEntries(Array.from({ length: 80 }, (_, index) => [`${index}`, { parentID: `${index + 1}` }]))
  expect(effective(deep, "0")).toBe("manual")
})
