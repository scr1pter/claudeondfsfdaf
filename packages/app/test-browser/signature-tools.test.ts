import { describe, expect, test } from "bun:test"
import { diffText, normalizeText } from "../e2e/tools/signature-compare"
import { SETTINGS_KEY, SIGNATURE_MIRROR_KEY, signatureStorage } from "../e2e/signature/flag"
import chat from "../e2e/tools/signature-states/Chat"
import {
  expandStates,
  merge,
  outsideRegion,
  parseStateId,
  SIDEBAR_KEY,
  stateFor,
  stateId,
  withSidebarWidth,
  type BoardStates,
} from "../e2e/tools/signature-states/types"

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
    expect(JSON.parse(stateFor(chat, { glass: "0" }).storage["vector.global.dat:shell.appearance"]!)).toEqual({ translucent: false })
    expect(JSON.parse(stateFor(chat, { sidebar: "rail" }).storage["vector.global.dat:shell.sidebar"]!)).toMatchObject({ mode: "rail" })
    expect(chat.viewport).toEqual({ width: 1360, height: 860 })
  })
})


describe("signature flag seed", () => {
  test("writes the flag into settings.v3 and the first-paint mirror", () => {
    const entries = signatureStorage()
    expect(JSON.parse(entries[SETTINGS_KEY]!)).toEqual({ shell: { signature: true } })
    expect(entries[SIGNATURE_MIRROR_KEY]).toBe("1")
  })

  test("off seeds the old shell and keeps the caller's settings and entries", () => {
    const entries = signatureStorage({ on: false, settings: { general: { a: 1 }, shell: { other: 2 } }, storage: { k: "v" } })
    expect(JSON.parse(entries[SETTINGS_KEY]!)).toEqual({ general: { a: 1 }, shell: { other: 2, signature: false } })
    expect(entries[SIGNATURE_MIRROR_KEY]).toBe("0")
    expect(entries.k).toBe("v")
  })
})

describe("signature exact-copy text check", () => {
  test("normalises whitespace and drops blank lines", () => {
    expect(normalizeText("  Hello   world \n\n\t\nNext​ line  ")).toEqual(["Hello world", "Next line"])
  })

  test("equal text passes whatever the spacing", () => {
    const result = diffText("New session\n  Codium   Auto\n", "New session\nCodium Auto")
    expect(result.pass).toBe(true)
    expect(result.differences).toEqual([])
    expect(result.boardLines).toBe(2)
  })

  test("lists changed, missing and extra lines", () => {
    const result = diffText("one\ntwo\nthree\nfour", "one\n2\nthree\nfour\nfive")
    expect(result.pass).toBe(false)
    expect(result.differences).toEqual([
      { op: "board-only", text: "two", boardLine: 2 },
      { op: "app-only", text: "2", appLine: 2 },
      { op: "app-only", text: "five", appLine: 5 },
    ])
  })

  test("the order of the lines is not compared, the number of times a line shows is", () => {
    expect(diffText("Search\nMore\nLive", "Live\nSearch\nMore").pass).toBe(true)
    expect(diffText("vector\nvector\nmain", "main\nvector").differences).toEqual([
      { op: "board-only", text: "vector", boardLine: 2 },
    ])
    expect(diffText("main", "main\nmain").differences).toEqual([{ op: "app-only", text: "main", appLine: 2 }])
  })

  test("a lone case or punctuation change fails", () => {
    expect(diffText("Choose a model", "Choose a model.").pass).toBe(false)
    expect(diffText("Send", "send").pass).toBe(false)
  })
})

describe("signature run helpers", () => {
  test("the app takes the board's sidebar width only when the state seeds an expanded sidebar", () => {
    const width = (id: string) => JSON.parse(withSidebarWidth(stateFor(chat, parseStateId(id).props), 389).storage[SIDEBAR_KEY]!).width
    expect(width("Chat:default")).toBe(389)
    expect(width("Chat:sidebar=rail")).toBe(383)
    const plain = stateFor(def, {})
    expect(withSidebarWidth(plain, 389)).toBe(plain)
    const seeded = stateFor(chat, {})
    expect(withSidebarWidth(seeded, undefined)).toBe(seeded)
  })

  test("a region masks everything around it, past the window's edges", () => {
    const masks = outsideRegion({ x: 10, y: 5, width: 30, height: 20 })
    const covered = (x: number, y: number) =>
      masks.some((mask) => x >= mask.x && x < mask.x + mask.width && y >= mask.y && y < mask.y + mask.height)
    expect([covered(10, 5), covered(39, 24), covered(25, 15)]).toEqual([false, false, false])
    expect([covered(9, 5), covered(40, 5), covered(10, 4), covered(10, 25)]).toEqual([true, true, true, true])
    expect([covered(-500, 15), covered(5000, 15), covered(25, -500), covered(25, 5000)]).toEqual([true, true, true, true])
  })
})
