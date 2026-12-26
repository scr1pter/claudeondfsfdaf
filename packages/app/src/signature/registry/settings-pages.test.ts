// Pages a person does not have (U56.1). Run: bun test src/signature/registry/settings-pages.test.ts
import { expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { signature } from "../i18n"
import { provideSettingsFacts, settingsShown } from "../settings/facts"
import { filterSettingsRows, settingsEntry, settingsRows } from "../settings/search-index"
import type { FrameContext } from "./context"
import { defineSettingsPage, searchSettings, visibleSettingsPages } from "./settings-pages"

const ctx = {} as FrameContext
const t = (key: keyof typeof signature) => signature[key]
const pages = (["trust", "zdr", "remote"] as const).map((id) =>
  defineSettingsPage({
    ...settingsEntry(id),
    component: () => null,
    search: [{ section: "vxs.settings.search", keywords: ["zebra"] }],
  }),
)
const ids = () => visibleSettingsPages(pages, ctx).map((page) => page.id)

test("a page that depends on the account or the engine waits for the answer, and goes when it ends", () => {
  expect(ids()).toEqual(["trust"])
  createRoot((dispose) => {
    provideSettingsFacts({ available: (page) => page !== "remote" })
    expect(ids()).toEqual(["trust", "zdr"])
    dispose()
  })
  expect(settingsShown("zdr")).toBe(false)
  expect(ids()).toEqual(["trust"])
})

test("a hidden page is in neither the navigation nor the search", () => {
  const visible = visibleSettingsPages(pages, ctx)
  expect(settingsRows(visible).map((row) => row.id)).toEqual(["trust"])
  expect(searchSettings(visible, "zebra", t).map((hit) => hit.page)).toEqual(["trust"])
  expect(filterSettingsRows(settingsRows(visible), visible, "retention", t)).toEqual([])
})

test("a page's own rule is asked with the frame context", () => {
  const page = defineSettingsPage({ ...pages[0]!, visible: (value) => value === ctx })
  expect(visibleSettingsPages([page], ctx)).toEqual([page])
  expect(visibleSettingsPages([page], { ...ctx })).toEqual([])
})

test("a part of a page this person does not have is not found, and the page itself still is", () => {
  const page = defineSettingsPage({
    ...pages[0]!,
    search: [
      { section: "vxs.settings.search", keywords: ["zebra"] },
      { section: "vxs.settings.title", keywords: ["okapi"], visible: () => settingsShown("phoneAlerts") },
    ],
  })
  const found = (query: string) => searchSettings([page], query, t).map((hit) => hit.page)
  expect(found("okapi")).toEqual([])
  expect(found("zebra")).toEqual(["trust"])
  createRoot((dispose) => {
    provideSettingsFacts({ available: () => true })
    expect(found("okapi")).toEqual(["trust"])
    dispose()
  })
})
