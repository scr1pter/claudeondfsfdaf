import { describe, expect, test } from "bun:test"
import { boardModule, compileBoard } from "../scripts/boards/compile"
import { siteBoard, siteBoardModule } from "../scripts/boards/source"
import { boardNames } from "../src/boards/load"
import { fixtureBoard } from "./fixture/board"

const compile = (template: string) => compileBoard("Fixture", fixtureBoard(template))

/** What is inside the window of a fixture board. */
const inside = (template: string) => {
  const [root] = compile(template).tree as [["div", object, ...unknown[]]]
  return root.slice(2)
}

describe("board compiler", () => {
  test("turns a template into plain arrays and lookups", () => {
    const board = compile(
      `<sc-if value="{{open}}" hint-placeholder-val="{{ true }}"><p title="{{ item.name }}">Hello {{item.name}}!</p></sc-if>\n<sc-for list="{{rows}}" as="row"><b>{{row}}</b></sc-for>`,
    )
    expect(board.paths).toEqual(["open", "item.name", "rows", "row"])
    expect(inside(`<b> </b>\n<i>x</i>`)).toEqual([
      ["b", 0, " "],
      ["i", 0, "x"],
    ])
    expect((board.tree[0] as unknown[]).slice(2)).toEqual([
      [1, 0, ["p", { title: 1 }, [0, "Hello ", 1, "!"]]],
      [2, 2, "row", ["b", 0, [0, 3]]],
    ])
  })

  test("keeps events as lookups and takes the way out of links", () => {
    expect(inside(`<a href="https://example.com" target="_blank" onClick="{{go}}">Docs</a>`)).toEqual([
      ["a", { "@click": 0, role: "link" }, "Docs"],
    ])
  })

  test("reads the tweaks and their defaults", () => {
    expect(compile("").props).toEqual({ view: "one", calm: false })
  })

  test("answers the size of the browser window for the artboard", () => {
    const board = compileBoard(
      "Fixture",
      fixtureBoard("").replace(
        "</style>",
        "@media (max-width: 500px) { .a { top: 0 } }\n@media (min-width: 500px) { .b { top: 0 } }</style>",
      ),
    )
    expect(board.css).not.toContain("@media")
    expect(board.css).not.toContain(".a {")
    expect(board.css).toContain(".b {")
  })

  test("stops at anything the runtime would not draw the same", () => {
    expect(() => compile(`<img src="x.png">`)).toThrow("does not draw <img>")
    expect(() => compile(`<x-thing></x-thing>`)).toThrow("does not know <x-thing>")
    expect(() => compile(`<p onWheel="{{go}}"></p>`)).toThrow("has no onwheel")
    expect(() => compile(`<p>{{ a + b }}</p>`)).toThrow("not a plain lookup")
    expect(() => compile(`<svg><use href="other.svg#x"></use></svg>`)).toThrow("would load or open something")
  })

  test("writes a module that shadows the page and the network", () => {
    const text = boardModule(compile(""))
    const names = text.match(/board\.logic = \(([^)]*)\)/)?.[1]?.split(", ") ?? []
    for (const name of ["document", "fetch", "window", "globalThis", "location", "localStorage", "XMLHttpRequest"])
      expect(names).toContain(name)
  })
})

describe("the site's boards", () => {
  for (const name of boardNames)
    test(`${name} compiles into the 1520 x 900 window and needs no eval`, async () => {
      const board = await siteBoard(name)
      expect(board.window).toEqual({ width: 1520, height: 900 })
      expect(board.width).toBeGreaterThanOrEqual(1520)
      const text = await siteBoardModule(name)
      expect(text).not.toMatch(/\beval\(|new Function|\bimport\(|https?:\/\/(?!www\.w3\.org)/)
    })
})
