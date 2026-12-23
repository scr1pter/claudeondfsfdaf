// The button check (e2e/tools/signature-controls.ts) against its two test pages: one control is missing, one is dead,
// and the rest try to fool it. It opens the pages from disk; the app is not used.
import { expect, test } from "@playwright/test"
import { fileURLToPath } from "node:url"
import { checkControls, exitCode, fileStage, type Report } from "../tools/signature-controls"

const file = (name: string) => fileURLToPath(new URL(`../tools/signature-controls/${name}.html`, import.meta.url))
const region = { x: 0, y: 0, width: 800, height: 600 }
const verdicts = (report: Report) => Object.fromEntries(report.results.map((item) => [`${item.control.name}, ${item.how}`, item.verdict]))

test.describe.configure({ mode: "parallel" })

test("lists what is missing and what is different", async ({ browser }) => {
  const report = await checkControls({ id: "pages", board: fileStage(browser, file("board")), app: fileStage(browser, file("app")), region, listOnly: true })
  expect(report.problems.map((item) => `${item.problem} ${item.control.name}`)).toEqual(["missing Share", "different Pin"])
  expect(exitCode([report])).toBe(1)
})

const cases: Record<string, Record<string, string>> = {
  "a dead control, and one that works": {
    "Save, mouse": "works",
    "Save, keyboard": "works",
    "Wrap lines, mouse": "dead",
    "Wrap lines, keyboard": "dead",
  },
  "a log, its own look, a beacon": {
    "Log only, mouse": "dead",
    "Log only, keyboard": "dead",
    "Paint itself, mouse": "dead",
    "Paint itself, keyboard": "dead",
    "Beacon only, mouse": "dead",
    "Beacon only, keyboard": "dead",
  },
  "an error, a state that opens nothing, a link to nowhere": {
    "Throws, mouse": "dead",
    "Throws, keyboard": "dead",
    "Details, mouse": "dead",
    "Details, keyboard": "dead",
    "Nowhere, mouse": "dead",
    "Nowhere, keyboard": "dead",
  },
  "the mouse only": {
    "Mouse only, mouse": "works",
    "Mouse only, keyboard": "dead",
    "Not in the tab order, mouse": "works",
    "Not in the tab order, keyboard": "dead",
    "Archive, mouse": "works",
    "Archive, keyboard": "dead",
  },
  "a late answer, a row below the fold, a field, tabs": {
    "Late answer, mouse": "works",
    "Late answer, keyboard": "works",
    "Row 5, mouse": "works",
    "Row 5, keyboard": "works",
    "Row 6, mouse": "dead",
    "Row 6, keyboard": "dead",
    "Find, mouse": "works",
    "Find, keyboard": "works",
    "Checks, mouse": "works",
    "Checks, keyboard": "works",
  },
  "items of a menu it opens itself": {
    "More, mouse": "works",
    "More, keyboard": "works",
    "Rename, mouse": "works",
    "Rename, keyboard": "works",
    "Delete, mouse": "dead",
    "Delete, keyboard": "dead",
    "Export, mouse": "works",
    "Export, keyboard": "works",
  },
}

for (const [title, expected] of Object.entries(cases))
  test(title, async ({ browser }) => {
    const names = Object.keys(expected).map((key) => key.slice(0, key.lastIndexOf(",")))
    const report = await checkControls({ id: "pages", app: fileStage(browser, file("app")), region, names })
    expect(verdicts(report)).toEqual(expected)
  })
