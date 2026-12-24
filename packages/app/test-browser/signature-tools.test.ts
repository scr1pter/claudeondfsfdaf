import { describe, expect, test } from "bun:test"
import { describeMasks, diffText, normalizeText, pngSize, windowChromeMasks } from "../e2e/tools/signature-compare"
import { keepPaneBeside, pinPane } from "../e2e/tools/board-shot"
import { wallCss } from "../e2e/tools/signature-shot"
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

  test("a state that stands alone takes the base and nothing of the other tweaks", () => {
    const states = { ...def, tweaks: { ...def.tweaks, side: { shut: { alone: true, storage: { three: "3" } } } } }
    const state = stateFor(states, { view: "b", side: "shut" })
    expect(state.storage).toEqual({ ...def.base.storage, three: "3" })
    expect(state.actions).toEqual(def.base.actions ?? [])
    expect(state.id).toBe("Demo:side=shut,view=b")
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
    expect(JSON.parse(entries[SETTINGS_KEY]!)).toEqual({ shell: { signatureChoice: true } })
    expect(entries[SIGNATURE_MIRROR_KEY]).toBe("1")
  })

  test("off seeds the old shell and keeps the caller's settings and entries", () => {
    const entries = signatureStorage({ on: false, settings: { general: { a: 1 }, shell: { other: 2 } }, storage: { k: "v" } })
    expect(JSON.parse(entries[SETTINGS_KEY]!)).toEqual({ general: { a: 1 }, shell: { other: 2, signatureChoice: false } })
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

describe("signature built-in masks", () => {
  const masks = windowChromeMasks(1360, 860)
  const covered = (x: number, y: number) =>
    masks.some((mask) => x >= mask.x && x < mask.x + mask.width && y >= mask.y && y < mask.y + mask.height)

  test("the four window corners are left out, 12 px each way", () => {
    expect([covered(11, 11), covered(1348, 11), covered(11, 848), covered(1359, 859)]).toEqual([true, true, true, true])
    expect([covered(12, 12), covered(1347, 12), covered(12, 847), covered(1347, 847)]).toEqual([false, false, false, false])
  })

  test("the rim is the outermost pixel of every edge and nothing more", () => {
    expect([covered(700, 0), covered(700, 859), covered(0, 400), covered(1359, 400)]).toEqual([true, true, true, true])
    expect([covered(700, 1), covered(700, 858), covered(1, 400), covered(1358, 400)]).toEqual([false, false, false, false])
  })

  test("the traffic lights are three 12 px squares from 16,16, 8 px apart", () => {
    const lights = masks.filter((mask) => mask.note?.startsWith("traffic light"))
    expect(lights.map((mask) => [mask.x, mask.y, mask.width, mask.height])).toEqual([
      [16, 16, 12, 12],
      [36, 16, 12, 12],
      [56, 16, 12, 12],
    ])
    // The gaps between the lights and the pixels round them are compared.
    expect([covered(28, 20), covered(48, 20), covered(15, 20), covered(68, 20), covered(20, 15), covered(20, 28)]).toEqual([false, false, false, false, false, false])
  })

  test("every built-in mask is named and the run's printout lists each kind once", () => {
    expect(masks).toHaveLength(11)
    expect(masks.every((mask) => !!mask.note)).toBe(true)
    const lines = describeMasks(masks)
    expect(lines).toHaveLength(3)
    expect(lines[0]).toStartWith("4 x window corner")
    expect(lines[1]).toStartWith("4 x window rim")
    expect(lines[1]).toContain("1360 x 1 at 0,859")
    expect(lines[2]).toBe("3 x traffic light (the system draws the window buttons): 12 x 12 at 16,16; 12 x 12 at 36,16; 12 x 12 at 56,16")
    expect(describeMasks([{ x: 1, y: 2, width: 3, height: 4 }])).toEqual(["1 x unnamed: 3 x 4 at 1,2"])
  })

  test("a PNG's size is read from its header", () => {
    const file = new Uint8Array(33)
    file.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
    new DataView(file.buffer).setUint32(16, 1520)
    new DataView(file.buffer).setUint32(20, 900)
    expect(pngSize(file)).toEqual({ width: 1520, height: 900 })
    // A view into a larger buffer reads from its own start.
    const padded = new Uint8Array(40)
    padded.set(file, 7)
    expect(pngSize(padded.subarray(7))).toEqual({ width: 1520, height: 900 })
  })
})

describe("signature wall", () => {
  const css = wallCss("data:image/png;base64,AAAA", { width: 1360, height: 860 })

  test("the wallpaper is the page background at the window's top left, at the window's size", () => {
    expect(css).toContain('html[data-shell="signature"]{background:url("data:image/png;base64,AAAA") 0 0 / 1360px 860px no-repeat!important}')
  })

  test("only the boxes between the wall and the sidebar change, and the sidebar's own fill and blur do not", () => {
    expect(css).toContain("background:transparent!important")
    expect(css).toContain('html[data-shell="signature"] [data-vxs-stage]{background-clip:content-box!important}')
    expect(css).not.toContain("data-vxs-sidebar")
    expect(css).not.toContain("backdrop-filter")
  })

  test("every rule needs the Signature shell and sits in the wall's own layer", () => {
    expect(css).toStartWith("@layer signature-gate-wall{")
    const rules = css.slice(css.indexOf("{") + 1, css.lastIndexOf("}")).trim().split("\n")
    expect(rules).toHaveLength(3)
    for (const rule of rules) {
      const selectors = rule.slice(0, rule.indexOf("{")).split(",")
      expect(selectors.every((selector) => selector.startsWith('html[data-shell="signature"]'))).toBe(true)
      expect(rule).toEndWith("!important}")
    }
  })
})

describe("signature board pane", () => {
  // A window 1520 wide whose docked pane ends at its right edge. A test page has no layout, so the boxes follow the style.
  const draw = (width: number, position = "relative") => {
    document.body.innerHTML = `<div id="window"><aside style="position: ${position}; flex: 1 1 320px"></aside></div>`
    const pane = document.querySelector<HTMLElement>("aside")!
    const now = () => (pane.style.flex.startsWith("0 0 ") ? parseFloat(pane.style.flex.slice(4)) : width)
    document.querySelector("#window")!.getBoundingClientRect = () => new DOMRect(0, 0, 1520, 900)
    pane.getBoundingClientRect = () => new DOMRect(1520 - now(), 44, now(), 856)
    return pane
  }

  test("a pane between two pixels is rounded, and the shot says from where", () => {
    const pane = draw(320.34)
    expect(pinPane("#window")).toEqual({ from: { x: 1199.66, width: 320.34 }, width: 320 })
    expect(pane.getBoundingClientRect().left).toBe(1200)
  })

  test("a pane that is 2 px off stays 2 px off", () => {
    const between = draw(322.34)
    expect(pinPane("#window")?.width).toBe(322)
    expect(between.getBoundingClientRect().left).toBe(1198)
    const whole = draw(322)
    expect(pinPane("#window")).toBeUndefined()
    expect(whole.getBoundingClientRect().left).toBe(1198)
  })

  test("a floating pane is left alone", () => {
    const pane = draw(320.34, "absolute")
    expect(pinPane("#window")).toBeUndefined()
    expect(pane.getBoundingClientRect().width).toBe(320.34)
  })
})

describe("signature board pane beside the chat", () => {
  // The chat ends at 600; a pane drawn at that height or lower has wrapped below it.
  const draw = (top: number, basis: string) => {
    document.body.innerHTML = `<div id="window"><div id="row" style="display: flex; flex-direction: row; flex-wrap: wrap"><main style="position: relative"></main><aside style="position: relative; flex: 1 1 ${basis}"></aside></div></div>`
    document.querySelector("main")!.getBoundingClientRect = () => new DOMRect(0, 44, 800, 556)
    const pane = document.querySelector<HTMLElement>("aside")!
    pane.getBoundingClientRect = () => new DOMRect(0, top, 699, 856)
    keepPaneBeside("#window")
    return { wrap: document.querySelector<HTMLElement>("#row")!.style.flexWrap, shrink: pane.style.flexShrink }
  }

  test("a pane that wrapped comes back beside the chat at the width the board gives it", () => {
    expect(draw(600, "699px")).toEqual({ wrap: "nowrap", shrink: "0" })
  })

  test("a pane without a width of its own may still shrink", () => {
    expect(draw(600, "auto")).toEqual({ wrap: "nowrap", shrink: "1" })
  })

  test("a pane already beside the chat is left alone", () => {
    expect(draw(44, "699px")).toEqual({ wrap: "wrap", shrink: "1" })
  })
})
