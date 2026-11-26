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
