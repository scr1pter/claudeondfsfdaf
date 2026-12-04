import { expect, test } from "bun:test"
import path from "node:path"
import { SWITCH_NAMES, SWITCH_VALUES } from "../../../api/_lib/codium-switches"

// codium-doc-annotations (2026-11-21): the owner's guide to Codium's runtime switches must name every switch the code
// has, so a switch added to SWITCH_NAMES cannot ship without its row (`everywhere` had none). Reads this checkout only.

const root = path.join(import.meta.dir, "../../..")
const guide = await Bun.file(path.join(root, "docs/vector/owner-actions/codium-owner-guards.md")).text()
const start = guide.indexOf("## Runtime switches")
const section = guide.slice(start, guide.indexOf("\n## ", start + 1))
const rows = section
  .split("\n")
  .filter((line) => line.startsWith("|"))
  .slice(2)
  .map((line) => line.split("|").map((cell) => cell.trim()))
// The backticked names in each row's first cell ("`ops`, `remote`, `vault`, `push`" names four).
const named = (row: string[]) => [...(row[1] ?? "").matchAll(/`([^`]+)`/g)].map((match) => match[1])

test("the guards table has a row naming every Codium runtime switch", () => {
  expect(start).toBeGreaterThan(-1)
  const names = new Set(rows.flatMap(named))
  expect(SWITCH_NAMES.filter((name) => !names.has(name))).toEqual([])
})

test("a switch that takes no-new and stop says what each one does in its row", () => {
  for (const name of SWITCH_NAMES.filter((name) => SWITCH_VALUES[name].includes("no-new"))) {
    const row = rows.find((cells) => named(cells).includes(name))
    expect([name, row?.[2]]).toEqual([name, expect.stringContaining("`no-new`")])
    expect([name, row?.[2]]).toEqual([name, expect.stringContaining("`stop`")])
  }
})

// codium-doc-annotations, A39 part (2026-12-03, after open PR #160 merged and freed the file): the relay notes record
// A39 as built, so every block that still says `job-offer` answers 501 keeps its words and is followed by a dated
// annotation naming EV-06, which made the relay forward signed offers (vector-everywhere-deviations.md).
test("the A39 relay notes follow each block that says job-offer answers 501 with a dated EV-06 annotation", async () => {
  const notes = await Bun.file(path.join(root, "docs/vector/build/codium-a39-remote-relay-notes.md")).text()
  const blocks = notes.split(/\n\s*\n/)
  const stale = blocks.flatMap((block, index) => (/job-offer`?\s+(?:answers\s+)?501/.test(block) ? [index] : []))
  expect(stale.length).toBeGreaterThan(0)
  const unannotated = stale.filter((index) => {
    const next = blocks[index + 1] ?? ""
    return !(/^\*\*\d{1,2} \w+ \d{4}, annotation/.test(next) && next.includes("EV-06"))
  })
  expect(unannotated.map((index) => blocks[index]!.slice(0, 60))).toEqual([])
})
