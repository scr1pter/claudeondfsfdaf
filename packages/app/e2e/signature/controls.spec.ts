// The button check (e2e/tools/signature-controls.ts) against its two test pages: one control is missing, one is dead,
// and the rest try to fool it. It opens the pages from disk; the app is not used.
import { expect, test } from "@playwright/test"
import { fileURLToPath } from "node:url"
import { checkControls, exitCode, fileStage, type Report } from "../tools/signature-controls"

const file = (name: string) => fileURLToPath(new URL(`../tools/signature-controls/${name}.html`, import.meta.url))
const region = { x: 0, y: 0, width: 800, height: 600 }
const verdicts = (report: Report) =>
  Object.fromEntries(report.results.map((item) => [`${item.control.name}, ${item.how}`, item.verdict]))

test.describe.configure({ mode: "parallel" })

test("lists what is missing and what is different", async ({ browser }) => {
  const report = await checkControls({
    id: "pages",
    board: fileStage(browser, file("board")),
    app: fileStage(browser, file("app")),
    region,
    listOnly: true,
  })
  expect(report.problems.map((item) => `${item.problem} ${item.control.name}`)).toEqual([
    "missing Share",
    "different Pin",
  ])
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

const traps: Record<string, string[]> = {
  "a page that pings at every click, a clock in the control": ["Pinged dead", "Stop"],
  "a card, a hint and a box that come with the pointer": ["Hover card dead", "Hint goes dead", "Hover box dead"],
  "a refusal, an empty address, nothing behind an arrow": ["Refused dead", "Hash only dead", "Expands nothing dead"],
  "a request the page repeats, the same page again, nothing inside": ["Polls again dead", "Reloads dead", "Empty dead"],
}
for (const [title, expected] of Object.entries(cases))
  test(title, async ({ browser }) => {
    const names = Object.keys(expected).map((key) => key.slice(0, key.lastIndexOf(",")))
    const report = await checkControls({ id: "pages", app: fileStage(browser, file("app")), region, names })
    expect(verdicts(report)).toEqual(expected)
  })

for (const [title, names] of Object.entries(traps))
  test(title, async ({ browser }) => {
    const report = await checkControls({ id: "traps", app: fileStage(browser, file("traps")), region, names })
    expect(report.results).toHaveLength(names.length * 2)
    expect(
      report.results
        .filter((item) => item.verdict === "works")
        .map((item) => `${item.control.name}, ${item.how}: ${item.why}`),
    ).toEqual([])
  })

// This page asks its server something every second or so. A dead control used in that moment is "not judged".
const working = (report: Report) =>
  report.results
    .filter((item) => item.verdict === "works")
    .map((item) => `${item.from ? `${item.from} > ` : ""}${item.control.name}, ${item.how}`)
    .sort()

test("a row that shows its buttons under the pointer, and something that opens", async ({ browser }) => {
  const report = await checkControls({
    id: "traps",
    app: fileStage(browser, file("traps")),
    region,
    names: ["In row", "Full alive"],
  })
  expect(report.results).toHaveLength(6)
  expect(working(report)).toEqual(["Full alive, keyboard", "Full alive, mouse", "In row alive, mouse"])
})

test("rows led by a search field", async ({ browser }) => {
  const report = await checkControls({
    id: "traps",
    app: fileStage(browser, file("traps")),
    region,
    names: ["Led alive", "Led dead"],
  })
  expect(report.results).toHaveLength(4)
  expect(working(report)).toEqual(["Led alive, keyboard", "Led alive, mouse"])
})

test("a control that takes the focus away with it, and a list that does not say which row is active", async ({
  browser,
}) => {
  const report = await checkControls({
    id: "traps",
    app: fileStage(browser, file("traps")),
    region,
    names: ["Leaves", "Stays", "Late home", "Finder", "Mute filter", "Find a row"],
  })
  const focus = report.problems.filter((item) => item.problem === "focus")
  expect(focus.map((item) => item.control.name).sort()).toEqual(["Leaves", "Mute filter", "Quiet field", "Quiet row"])
  expect(focus.find((item) => item.control.name === "Leaves")!.why).toContain("the focus is on nothing")
  expect(focus.find((item) => item.control.name === "Quiet row")!.why).toContain("aria-activedescendant")
  expect(exitCode([report])).toBe(1)
})

test("two menus with equal items, one of them dead", async ({ browser }) => {
  const report = await checkControls({ id: "traps", app: fileStage(browser, file("traps")), region, names: ["Menu "] })
  expect(report.results).toHaveLength(8)
  expect(working(report)).toEqual([
    "Menu one, keyboard",
    "Menu one, mouse",
    "Menu two, keyboard",
    "Menu two, mouse",
    'button "Menu one" > Rename, keyboard',
    'button "Menu one" > Rename, mouse',
  ])
})

test("behind an open dialog nothing is listed, and a search field among the rows does not hide them from the arrow keys", async ({
  browser,
}) => {
  const report = await checkControls({
    id: "dialog",
    app: fileStage(browser, file("dialog")),
    board: fileStage(browser, file("board")),
    region,
  })
  expect(report.results.map((item) => item.control.name)).not.toContain("Behind it")
  expect(report.problems.filter((item) => item.problem === "extra").map((item) => item.control.name)).not.toContain(
    "Behind it",
  )
  expect(working(report)).toEqual([
    "First row, keyboard",
    "First row, mouse",
    "Search rows, keyboard",
    "Search rows, mouse",
    "Second row, keyboard",
    "Second row, mouse",
  ])
})

test("a toast that can be swiped away is no button, what is in it is", async ({ browser }) => {
  const report = await checkControls({ id: "toast", app: fileStage(browser, file("toast")), region })
  expect(report.results.map((item) => `${item.control.name}, ${item.how} ${item.verdict}`).sort()).toEqual([
    "Dismiss, keyboard works",
    "Dismiss, mouse works",
    "Show the agent, keyboard dead",
    "Show the agent, mouse works",
  ])
})

test("a page without controls is an error, not a pass", async ({ browser }) => {
  await expect(
    checkControls({
      id: "empty",
      app: fileStage(browser, file("traps")),
      region: { x: 700, y: 500, width: 50, height: 50 },
    }),
  ).rejects.toThrow("nothing was checked")
})
