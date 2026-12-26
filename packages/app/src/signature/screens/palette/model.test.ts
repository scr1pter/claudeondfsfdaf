// The search palette's rows (U23, U43A.4). Run: bun test src/signature/screens/palette/model.test.ts
import { describe, expect, test } from "bun:test"
import type { CommandOption } from "@/context/command"
import { slashCatalogue } from "../../commands/slash-catalogue"
import { rankSlash, slashRows } from "../../commands/slash-model"
import { signature, type VxsKey } from "../../i18n"
import type { SettingsPageDefinition } from "../../registry/settings-pages"
import { settingsEntry, settingsRows } from "../../settings/search-index"
import {
  commandRows,
  fileRow,
  findCommands,
  findSessions,
  findSettings,
  keepRows,
  titleParts,
  type SessionRow,
} from "./model"

const t = (key: VxsKey) => signature[key]
const option = (id: string, title: string, rest: Partial<CommandOption> = {}): CommandOption => ({ id, title, ...rest })

const options = [
  option("session.new", "New session"),
  option("session.compact", "Compact session"),
  option("vxs.computer", "Let Vector use your computer"),
  option("vxs.cloud", "Run on your cloud computer"),
  option("vector.preview.open", "Toggle Browser"),
  option("vxs.plan", "Plan first"),
  option("vxs.vectorscope", "Review with Vectorscope"),
  option("terminal.toggle", "Toggle terminal", { category: "Terminal" }),
  option("input.focus", "Focus input"),
  option("file.open", "Open file"),
  option("model.choose", "Choose model", { description: "Select a different model" }),
  option("sidebar.toggle", "Toggle sidebar", { category: "Navigation" }),
]
const engine = [
  {
    name: "vectorscope",
    description: "review changes with VectorScope [uncommitted|staged|branch <base>], defaults to uncommitted",
  },
  { name: "tickets", description: "Read a ticket", source: "mcp" as const },
]
const slash = slashRows({ entries: slashCatalogue, options, engine, notes: {}, t })
const rows = commandRows(slash, options)
const use = t("vxs.commands.group.computer")
const find = (query: string) => findCommands(rows, query, use).map((row) => row.title)

describe("commands", () => {
  test("whatever “/” finds, ⌘K finds too, but for itself", () => {
    const words = new Set(
      slash.flatMap((row) =>
        `${row.trigger} ${row.alias ?? ""} ${row.title} ${row.description ?? ""}`.toLowerCase().split(/[^a-z]+/),
      ),
    )
    const missing = [...words].filter(Boolean).flatMap((word) => {
      const found = new Set(findCommands(rows, word, use).map((row) => row.slash?.id))
      return rankSlash(slash, word)
        .filter((row) => row.id !== "file.open" && !found.has(row.id))
        .map((row) => `${word}: ${row.id}`)
    })
    expect(missing).toEqual([])
  })

  test("nothing typed: the common six, in the board's order, those that are there", () => {
    expect(find("")).toEqual(["New session", "Toggle terminal"])
  })

  test("“use” finds the computer rows, with their glyphs", () => {
    expect(find("use")).toEqual(["Let Vector use your computer", "Run on your cloud computer", "Toggle Browser"])
    expect(rows.filter((row) => row.glyph).map((row) => row.glyph)).toEqual([
      "hands",
      "monitor",
      "window",
      "checklist",
      "vectorscope",
    ])
  })

  test("a command of the engine shows as it is typed; Vectorscope once, by its ⌘K name", () => {
    expect(find("tick")).toEqual(["/tickets"])
    expect(rows.find((row) => row.title === "/tickets")?.trigger).toBe("tickets")
    expect(find("vectorscope")).toEqual(["Review with Vectorscope"])
  })

  test("a name goes before a word about it, and what “/” leaves out is there", () => {
    expect(find("toggle")).toEqual(["Toggle Browser", "Toggle terminal", "Toggle sidebar"])
    expect(find("different")).toEqual(["Choose model"])
    expect(find("focus")).toEqual(["Focus input"])
    expect(find("zzz")).toEqual([])
  })
})

test("a file splits into its folder and its name", () => {
  expect(fileRow("packages/app/a.ts")).toMatchObject({ directory: "packages/app/", title: "a.ts" })
  expect(fileRow("README.md")).toMatchObject({ directory: "", title: "README.md" })
  expect(fileRow("src\\a.ts")).toMatchObject({ directory: "src\\", title: "a.ts" })
})

test("sessions: a title goes before a repository, then the newest", () => {
  const row = (id: string, title: string, project: string, updated: number): SessionRow => ({
    kind: "session",
    id,
    title,
    project,
    updated,
    state: "done",
    cloud: false,
  })
  const list = [row("a", "Old codium", "x", 1), row("b", "Other", "codium", 9), row("c", "New Codium", "x", 5)]
  expect(findSessions(list, "codium").map((item) => item.id)).toEqual(["c", "a", "b"])
  expect(findSessions(list, " ")).toEqual([])
})

test("Settings: pages by name, then by subject, then their sections, each with its way", () => {
  const github: SettingsPageDefinition = {
    ...settingsEntry("github"),
    component: () => null,
    search: [{ section: "vxs.settings.github.schedules", keywords: ["cron"] }],
  }
  const shown = settingsRows([github], (id) => id !== "spend")
  const search = (query: string) =>
    findSettings(shown, [github], query, t).map((row) => [row.title, row.crumb, row.rest])
  expect(search("cron")).toEqual([
    [
      t("vxs.settings.github.schedules"),
      `Settings › ${t("vxs.settings.page.github")}`,
      "github/vxs.settings.github.schedules",
    ],
  ])
  expect(search("hotkeys")).toEqual([
    [t("vxs.settings.page.shortcuts"), `Settings › ${t("vxs.settings.group.workspace")}`, "shortcuts"],
  ])
  // A page whose one section has its own name is listed once.
  const shortcuts: SettingsPageDefinition = {
    ...settingsEntry("shortcuts"),
    component: () => null,
    search: [{ section: "vxs.settings.page.shortcuts", keywords: ["hotkeys", "chords"] }],
  }
  const rests = (query: string) => findSettings(shown, [shortcuts], query, t).map((row) => row.rest)
  expect(rests("hotkeys")).toEqual(["shortcuts"])
  expect(rests("chords")).toEqual(["shortcuts/vxs.settings.page.shortcuts"])
  // A page this account does not have is not offered.
  expect(search("spend").some((row) => row[2] === "spend")).toBe(false)
})

test("Settings: what has the word in its name comes before what a keyword found", () => {
  const section = "vxs.settings.general.verified" as const
  const general: SettingsPageDefinition = {
    ...settingsEntry("general"),
    component: () => null,
    search: [
      { section, row: "vxs.settings.general.judge", keywords: ["model"] },
      { section, row: "vxs.settings.general.routing", keywords: [] },
    ],
  }
  const titles = findSettings(settingsRows([general]), [general], "model", t).map((row) => row.title)
  expect(titles.slice(-2)).toEqual([t("vxs.settings.general.routing"), t("vxs.settings.general.judge")])
})

test("Settings: a row inside a section is found by its own name, and its way has the section", () => {
  const section = "vxs.settings.general.verified" as const
  const general: SettingsPageDefinition = {
    ...settingsEntry("general"),
    component: () => null,
    search: [
      { section, keywords: ["opinion"] },
      { section, row: "vxs.settings.general.routing", keywords: ["judge"] },
    ],
  }
  const search = (query: string) => findSettings(settingsRows([general]), [general], query, t)
  const row = {
    id: "setting:general:vxs.settings.general.routing",
    title: "Automatic model routing",
    crumb: "Settings › General › Verified completion",
    rest: `general/${section}`,
  }
  expect(search("model")).toEqual([expect.objectContaining(row)])
  expect(search("automatic judge")).toEqual([expect.objectContaining(row)])
  // The section's name finds the section, not every row in it.
  expect(search("completion").map((item) => item.title)).toEqual(["Verified completion"])
})

test("the match is marked where it stands", () => {
  expect(titleParts("Default models", "MODEL")).toEqual([
    { text: "Default ", match: false },
    { text: "model", match: true },
    { text: "s", match: false },
  ])
  expect(titleParts("Default models", "")).toEqual([{ text: "Default models", match: false }])
})

test("a row that says the same stays the same object", () => {
  const before = [fileRow("a.ts"), fileRow("b.ts")]
  const next = keepRows(before, [fileRow("b.ts"), { ...fileRow("a.ts"), title: "other" }, fileRow("c.ts")])
  expect(next[0]).toBe(before[1]!)
  expect(next[1]).not.toBe(before[0]!)
  expect(next.map((row) => row.title)).toEqual(["b.ts", "other", "c.ts"])
})
