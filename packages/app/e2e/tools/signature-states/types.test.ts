import { describe, expect, test } from "bun:test"
import chat from "./Chat"
import { expandStates, merge, parseStateId, stateFor, stateId, type BoardStates } from "./types"

const def: BoardStates = {
  board: "Demo",
  viewport: { width: 100, height: 50 },
  defaults: { view: "a", side: "open" },
  base: { route: "session", storage: { one: "1" }, masks: [{ x: 0, y: 0, width: 1, height: 1 }] },
  tweaks: {
    view: { a: {}, b: { route: "home", storage: { two: "2" }, scenarioOptions: { busy: true } } },
    side: { open: {}, shut: { actions: [{ do: "click", selector: "#toggle" }], masks: [{ x: 5, y: 5, width: 2, height: 2 }] } },
  },
  pairs: [{ view: "b", side: "shut" }],
}

describe("signature states", () => {
  test("ids sort the tweaks and drop defaults", () => {
    expect(stateId("Demo", {})).toBe("Demo:default")
    expect(stateId("Demo", { view: "b", side: "shut" })).toBe("Demo:side=shut,view=b")
    expect(parseStateId("Demo:side=shut,view=b")).toEqual({ board: "Demo", props: { side: "shut", view: "b" } })
    expect(parseStateId("Demo")).toEqual({ board: "Demo", props: {} })
    expect(parseStateId("Demo:default").props).toEqual({})
    expect(() => parseStateId("Demo:oops")).toThrow()
  })

  test("a state merges the base with each changed tweak's patch", () => {
    const state = stateFor(def, { view: "b", side: "shut" })
    expect(state.route).toBe("home")
    expect(state.storage).toEqual({ one: "1", two: "2" })
    expect(state.scenarioOptions).toEqual({ busy: true })
    expect(state.actions).toHaveLength(1)
    expect(state.masks).toHaveLength(2)
    expect(state.props).toEqual({ view: "b", side: "shut" })
  })

  test("a value equal to the default is the default state", () => {
    expect(stateFor(def, { view: "a" }).id).toBe("Demo:default")
    expect(() => stateFor(def, { nope: "x" })).toThrow()
  })

  test("the gate lists the default, each other value alone, then the pairs, once each", () => {
    expect(expandStates(def).map((state) => state.id)).toEqual(["Demo:default", "Demo:view=b", "Demo:side=shut", "Demo:side=shut,view=b"])
  })

  test("deep merge replaces arrays and scalars", () => {
    expect(merge({ a: { b: 1, c: [1] }, d: 1 }, { a: { c: [2] }, d: { e: 1 } })).toEqual({ a: { b: 1, c: [2] }, d: { e: 1 } })
  })

  test("the Chat board lists the four views and every tweak value once", () => {
    const ids = expandStates(chat).map((state) => state.id)
    for (const view of ["session", "running", "permission", "new"]) {
      expect(ids).toContain(view === "session" ? "Chat:default" : `Chat:view=${view}`)
    }
    expect(new Set(ids).size).toBe(ids.length)
    expect(stateFor(chat, { view: "new" }).route).toBe("new-session")
    expect(stateFor(chat, { glass: "0" }).storage["vector.glass"]).toBe("0")
    expect(chat.viewport).toEqual({ width: 1360, height: 860 })
  })
})
