import { existsSync, readFileSync } from "node:fs"
import { readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Locator, Page } from "@playwright/test"
import { expect, harness, newSession, openProject, openSettings, test } from "../helpers"
import { engineJSON, toast } from "./support"

// Feature 78: Settings > Providers & keys and Default models. Providers & keys lists the connected providers with where
// each comes from, connects a popular provider with an API key the engine saves in its auth.json, and disconnects it;
// Default models lists the connected providers' models with a switch each for the model picker. The models group's specs
// (models/connect.spec.ts, models/picker.spec.ts) cover connecting from Show more providers, a custom provider, a
// provider's answers and the picker's switches in depth; this spec walks the two pages' own controls and a reload.

const auth = () => path.join(harness().root, "xdg/data/vector/auth.json")
const savedKeys = (): Record<string, { type: string; key?: string }> =>
  existsSync(auth()) ? JSON.parse(readFileSync(auth(), "utf8")) : {}

type ProviderList = { connected: string[]; all: { id: string; source?: string }[] }

function connectedRow(panel: Locator, name: string) {
  return panel
    .locator('[data-component="connected-providers-section"] .group')
    .filter({ has: panel.page().getByText(name, { exact: true }) })
}

async function providersPanel(page: Page) {
  return (await openSettings(page, "Providers & keys")).getByRole("tabpanel", { name: "Providers & keys" })
}

async function modelsPanel(page: Page) {
  return (await openSettings(page, "Default models")).getByRole("tabpanel", { name: "Default models" })
}

function modelGroup(panel: Locator, name: string) {
  return panel
    .locator('[data-component="settings-models-provider"]')
    .filter({ has: panel.page().getByRole("heading", { name, exact: true }) })
}

// `has` looks inside each switch, so its locator starts from the page, not from the panel around them.
function switchControl(panel: Locator, name: string) {
  return panel
    .locator('[data-component="switch"]')
    .filter({ has: panel.page().getByRole("switch", { name, exact: true }) })
    .locator('[data-slot="switch-control"]')
}

const kept = { before: undefined as Buffer | undefined }
test.beforeEach(async () => {
  kept.before = existsSync(auth()) ? await readFile(auth()) : undefined
})
// The saved keys as the test found them, so a later spec never sees Google connected.
test.afterEach(async () => {
  if (kept.before === undefined) return rm(auth(), { force: true })
  await writeFile(auth(), kept.before)
})

test("a popular provider connects with an API key, shows on both pages after a reload, and Disconnect removes it", async ({
  page,
}) => {
  await openProject(page)
  await newSession(page)

  // The configured scripted provider is connected, from the config; Google is offered under Popular providers.
  const panel = await providersPanel(page)
  await expect(connectedRow(panel, "Scripted")).toBeVisible()
  await expect(connectedRow(panel, "Google")).toHaveCount(0)
  const before = await engineJSON<ProviderList>("/provider")
  expect(before.connected).toContain("scripted")
  expect(before.connected).not.toContain("google")

  const popular = panel.locator(".settings-v2-provider-row").filter({ has: page.getByText("Google", { exact: true }) })
  await popular.getByRole("button", { name: "Connect" }).click()
  const dialog = page.getByRole("dialog").filter({ has: page.getByText("Connect Google", { exact: true }) })
  await expect(dialog).toBeVisible()
  const key = dialog.getByRole("textbox", { name: "Google API key" })
  await key.fill("acceptance-google-key")
  await dialog.getByRole("button", { name: "Continue" }).click()
  await expect(toast(page, "Google connected")).toBeVisible()
  await expect(dialog).toBeHidden()

  // The engine saved the key and lists Google as connected by key.
  expect(savedKeys().google).toEqual({ type: "api", key: "acceptance-google-key" })
  const after = await engineJSON<ProviderList>("/provider")
  expect(after.connected).toContain("google")
  expect(after.all.find((provider) => provider.id === "google")?.source).toBe("api")

  // After a reload both pages show it: connected by API key, and its models in Default models, switched on.
  await page.reload()
  const reloaded = await providersPanel(page)
  await expect(connectedRow(reloaded, "Google")).toContainText("API key")
  await reloaded.page().keyboard.press("Escape")
  const models = await modelsPanel(page)
  const google = modelGroup(models, "Google")
  await expect(google).toBeVisible()
  expect(await google.getByRole("switch").count()).toBeGreaterThan(0)
  await expect(google.getByRole("switch").first()).toBeChecked()
  await expect(modelGroup(models, "Scripted").getByRole("switch", { name: "Test Model", exact: true })).toBeChecked()
  await page.keyboard.press("Escape")

  // Disconnect: the key leaves auth.json, the engine drops Google, and so do both pages.
  const last = await providersPanel(page)
  await connectedRow(last, "Google").getByRole("button", { name: "Disconnect" }).click()
  await expect(toast(page, "Google disconnected")).toBeVisible()
  await expect(connectedRow(last, "Google")).toHaveCount(0)
  expect(savedKeys().google).toBeUndefined()
  expect((await engineJSON<ProviderList>("/provider")).connected).not.toContain("google")
  await page.keyboard.press("Escape")
  await expect(modelGroup(await modelsPanel(page), "Google")).toHaveCount(0)
})

test("Default models: search narrows the list, and a model switched off stays off after a reload", async ({ page }) => {
  await openProject(page)
  const panel = await modelsPanel(page)
  await expect(panel.getByRole("heading", { name: "Scripted", exact: true })).toBeVisible()
  await panel.getByPlaceholder("Search models").fill("no model is called this")
  await expect(panel.getByRole("switch")).toHaveCount(0)
  await panel.getByPlaceholder("Search models").fill("test model")
  const row = panel.getByRole("switch", { name: "Test Model", exact: true })
  await expect(row).toBeChecked()
  await switchControl(panel, "Test Model").click()
  await expect(row).not.toBeChecked()
  const stored = await page.evaluate(() => localStorage.getItem("vector.global.dat:model"))
  expect(JSON.parse(stored ?? "{}").user).toEqual(
    expect.arrayContaining([expect.objectContaining({ providerID: "scripted", modelID: "test-model", visibility: "hide" })]),
  )
  await page.reload()
  const reloaded = await modelsPanel(page)
  await expect(reloaded.getByRole("switch", { name: "Test Model", exact: true })).not.toBeChecked()
  await switchControl(reloaded, "Test Model").click()
  await expect(reloaded.getByRole("switch", { name: "Test Model", exact: true })).toBeChecked()
})
