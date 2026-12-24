// Pure tests for the Settings navigation's list, search and address (U17).
// Run: bun test src/signature/settings/search-index.test.ts
import { describe, expect, test } from "bun:test"
import { signature } from "../i18n"
import type { VxsKey } from "../registry/common"
import { defineSettingsPage, type SettingsSearchEntry } from "../registry/settings-pages"
import {
  filterSettingsRows,
  parseSettingsRest,
  settingsCatalogue,
  settingsEntry,
  settingsRail,
  settingsRest,
  settingsRow,
  settingsRows,
} from "./search-index"

const t = (key: VxsKey) => signature[key]
const page = (id: Parameters<typeof settingsEntry>[0], search: SettingsSearchEntry[] = []) =>
  defineSettingsPage({ ...settingsEntry(id), component: () => null, search })
const every = settingsRows([], () => true)
const ids = (query: string, pages: Parameters<typeof filterSettingsRows>[1] = []) =>
  filterSettingsRows(every, pages, query, t).flatMap((group) => group.pages.map((row) => row.id))

describe("settings catalogue", () => {
  test("ids are unique and every label has words", () => {
    expect(new Set(settingsCatalogue.map((entry) => entry.id)).size).toBe(settingsCatalogue.length)
    expect(settingsCatalogue.filter((entry) => !t(entry.label) || !t(entry.group))).toEqual([])
  })

  test("rows follow the Settings-More board, with Vector everywhere after Remote", () => {
    expect(
      filterSettingsRows(every, [], "", t).map((group) => [t(group.group), group.pages.map((row) => t(row.label))]),
    ).toEqual([
      [
        "Personal",
        [
          "Account",
          "Roadmap vote",
          "Remote",
          "Vector everywhere",
          "Production",
          "General",
          "Memory",
          "Vector Local",
          "Usage & streak",
          "Spend limits",
        ],
      ],
      [
        "Agents & environment",
        [
          "GitHub",
          "Agents",
          "Vector Hands",
          "Providers & keys",
          "Zero data retention",
          "Default models",
          "Environment & servers",
        ],
      ],
      [
        "Workspace",
        [
          "Repository trust",
          "Permissions",
          "Keyboard shortcuts",
          "Notifications",
          "Accessibility",
          "Appearance",
          "Browser",
        ],
      ],
      ["More", ["Updates & about"]],
    ])
  })

  test("a page nobody has built has a row when asked for, and a page that sits in another one has none", () => {
    expect(settingsRows([page("general"), page("playbooks")]).map((row) => row.id)).toEqual(["general"])
    expect(settingsRows([page("general")], (id) => id === "trust").map((row) => row.id)).toEqual(["general", "trust"])
  })

  test("a page that sits in another one has its own row until that one is built, and is the one selected", () => {
    const only = [page("playbooks", [{ section: "vxs.settings.search", keywords: ["zebra"] }])]
    const rows = settingsRows(
      only,
      (id) => id === "subagents",
      () => false,
    )
    expect(rows.map((row) => row.id)).toEqual(["subagents", "playbooks"])
    expect(settingsRow("playbooks", rows)).toBe("playbooks")
    expect(filterSettingsRows(rows, only, "zebra", t).flatMap((group) => group.pages.map((row) => row.id))).toEqual([
      "playbooks",
    ])
  })
})

describe("settings search", () => {
  test("matches a label, a group and a keyword, in any case", () => {
    expect(ids("  KEYBOARD ")).toEqual(["shortcuts"])
    expect(ids("workspace")).toEqual([
      "trust",
      "permissions",
      "shortcuts",
      "notifications",
      "accessibility",
      "appearance",
      "browser",
    ])
    expect(ids("heatmap")).toEqual(["usage"])
    expect(ids("nothing has these words")).toEqual([])
  })

  test("matches a section of a page, and a page without a row shows the row it is within", () => {
    const section = "vxs.settings.search" as const
    expect(ids("zebra", [page("about", [{ section, keywords: ["zebra"] }])])).toEqual(["about"])
    expect(ids("zebra", [page("playbooks", [{ section, keywords: ["zebra"] }])])).toEqual(["subagents"])
    const row = "vxs.settings.general.routing" as const
    expect(ids("automatic", [page("about", [{ section, row, keywords: [] }])])).toEqual(["about"])
  })
})

describe("settings address", () => {
  test("no page is General, other names are read, and a section comes back whole", () => {
    expect(parseSettingsRest("")).toEqual({ page: "general", section: undefined })
    expect(parseSettingsRest("computer").page).toBe("hands")
    expect(parseSettingsRest("a11y").page).toBe("accessibility")
    expect(parseSettingsRest(settingsRest("general", "vxs.settings.title"))).toEqual({
      page: "general",
      section: "vxs.settings.title",
    })
  })

  test("an address that is not valid does not throw", () => {
    expect(parseSettingsRest("%").page).toBe("%")
    expect(parseSettingsRest("general/%E0%A4%A").section).toBe("%E0%A4%A")
  })

  test("Playbooks selects Agents and Vectorscope selects Default models", () => {
    expect([settingsRow("playbooks"), settingsRow("review"), settingsRow("general")]).toEqual([
      "subagents",
      "models",
      "general",
    ])
  })
})

test("the icon rail: below 744 px for every page, below 1000 for Default models, never where the navigation stacks", () => {
  expect([599, 600, 743, 744, 977].map((stage) => settingsRail("general", stage))).toEqual([
    false,
    true,
    true,
    false,
    false,
  ])
  expect([599, 600, 977, 999, 1000].map((stage) => settingsRail("models", stage))).toEqual([
    false,
    true,
    true,
    true,
    false,
  ])
})
