import { describe, expect, test } from "bun:test"
import { boardText, compileBoard } from "../scripts/boards/compile"
import { readBoard, siteBoard } from "../scripts/boards/source"
import { siteSwaps, siteWords } from "../scripts/boards/words"
import { boardNames } from "../src/boards/load"
import type { BoardNode } from "../src/boards/types"

// The boards are drawn from Vector's own work. Visitors see a sample shop project instead (scripts/boards/words.ts).
// When a board changes and one of these fails, that file is where to say what the new words should be.

/** Vector's own repositories, versions, files and addresses. */
const INSIDE = [
  /vectordev/i,
  /vector-(?:codium|hands)/i,
  /scope-evidence/,
  /model.evidence/i,
  /evidence.?state/i,
  /ai-review/,
  /pull-requests\.tsx/,
  /\b1\.(?:99|1\d\d)\.\d/,
  /Fix Codium/,
  /Windows runner/,
  /packages\/(?:vector|codium|web|desktop)\b/,
  /\/Users\//,
  /[\w.]+@[\w-]+\.(?:com|ai|dev)\b/,
]

/** What waits until after the release, a new session's old headline, and a plan in the account row. None is on sale. */
const LATER = [/on-call/i, /simulator/i, /Give Vector one/, /Account: You,/, /"Codium Max"/, /in Codium Max/]

/** What the boards say to the people who build them. */
const NOTES = [/drawn on/i, /not drawn/i, /mockup/i, /the build shows/i]

const sources: Record<string, string> = Object.fromEntries(
  await Promise.all(boardNames.map(async (name) => [name, await readBoard(name)] as const)),
)

/** A tree without its words: its elements, its attributes and the lookups in them. */
function skeleton(node: BoardNode): unknown {
  if (typeof node === "string") return ""
  if (node[0] === 0) return node.filter((part) => typeof part === "number")
  if (node[0] === 1) return [1, node[1], ...(node.slice(2) as BoardNode[]).map(skeleton)]
  if (node[0] === 2) return [2, node[1], node[2], ...(node.slice(3) as BoardNode[]).map(skeleton)]
  const lookups = Object.entries(node[1] || {}).map(([name, value]) => [
    name,
    Array.isArray(value) ? value.filter((part) => typeof part === "number") : typeof value === "number" ? value : "",
  ])
  return [node[0], lookups, ...(node.slice(2) as BoardNode[]).map(skeleton)]
}

describe("sample words", () => {
  for (const name of boardNames) {
    test(`${name} keeps its structure`, () => {
      const before = compileBoard(name, sources[name]!)
      const after = compileBoard(name, sources[name]!, { words: siteWords })
      expect(after.paths).toEqual(before.paths)
      expect(after.css).toBe(before.css)
      expect(after.tree.map(skeleton)).toEqual(before.tree.map(skeleton))
    })

    test(`${name} shows none of our own names`, async () => {
      const text = boardText(await siteBoard(name))
      expect(
        INSIDE.flatMap((rule) => text.match(new RegExp(`.{0,40}${rule.source}.{0,20}`, rule.flags)) ?? []),
      ).toEqual([])
    })
  }

  test("Artifacts is the fourth row of every sidebar, and nothing that comes later is shown", async () => {
    for (const name of boardNames) {
      const board = await siteBoard(name)
      const rows =
        JSON.stringify(board.tree).match(/"New session"\]|"Search"\]|"Automations"\]|"Artifacts"\]|"Vectorscope"\]/g) ??
        []
      expect([name, ...rows.slice(0, 5)]).toEqual([
        name,
        ...["New session", "Search", "Automations", "Artifacts", "Vectorscope"].map((row) => `"${row}"]`),
      ])
      // The board's own notes on where its code came from are not words on the screen.
      const text = boardText(board).replace(/^\s*\/\/.*$/gm, "")
      expect([
        name,
        ...[...LATER, ...NOTES].flatMap((rule) => text.match(new RegExp(`.{0,40}${rule.source}.{0,20}`, rule.flags)) ?? []),
      ]).toEqual([name])
    }
  })

  test("every swap is still needed", () => {
    const used = (find: string | RegExp, text: string) =>
      typeof find === "string" ? text.includes(find) : text.search(find) >= 0
    const own = Object.entries(siteSwaps.only).flatMap(([name, swaps]) =>
      swaps.filter(([find]) => !used(find, sources[name]!)).map(([find]) => `${name}: ${find}`),
    )
    const shared = siteSwaps.shared.filter(([find]) => !Object.values(sources).some((text) => used(find, text)))
    expect([...own, ...shared.map(([find]) => String(find))]).toEqual([])
  })
})
