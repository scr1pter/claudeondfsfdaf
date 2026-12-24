import type { Locator, Page } from "@playwright/test"
import { expect, harness, openHome, openSettings, settingsPanel, test } from "../helpers"
import { startSecondEngine, stopSecondEngine, type SecondEngine } from "./support"

// Feature 79: Settings > Environment & servers. Add server checks the address answers before it lists it; a row's menu
// edits it, makes it the default server or removes that, and deletes it. The web build keeps the list and the default
// in this browser's storage, and the default is the server the app connects to when it loads. The second server is a
// real `vector serve` of the spec's own on another loopback port. WSL servers exist only in the Windows desktop app,
// so the web build offers Add server alone.

// The browser reports each check of the address nothing answers on, which the spec types on purpose.
test.use({
  allowedErrors: {
    "nothing answers on port 9":
      /^console error: Failed to load resource: net::\w+ \(http:\/\/127\.0\.0\.1:9\/global\/health\)$/,
  },
})

const engine = { second: undefined as SecondEngine | undefined }

test.beforeAll(async () => {
  engine.second = await startSecondEngine("second-server")
})
test.afterAll(async () => {
  await stopSecondEngine(engine.second)
})

function second() {
  if (!engine.second) throw new Error("The second engine did not start")
  return engine.second
}

async function serversPanel(page: Page) {
  return settingsPanel(await openSettings(page, "Environment & servers"), "Environment & servers")
}

/** The rows of the servers' list. */
const ROWS = '.settings-v2-servers-row, [data-vxs-servers] [data-vxs-settings="card-row"]'

function serverRow(panel: Locator, name: string) {
  return panel.locator(ROWS).filter({
    has: panel
      .page()
      .locator('.settings-v2-servers-name, [data-part="text"] > [data-part="title"]', { hasText: new RegExp(`^${name}$`) }),
  })
}

async function rowMenu(page: Page, row: Locator, item: string) {
  await row.getByRole("button", { name: /^(More options|Options for )/ }).click()
  await page.getByRole("menuitem", { name: item, exact: true }).click()
}

// The server form's dialog, by its title and its address field (the Settings dialog under it has an Add server button).
function serverDialog(page: Page, title: string) {
  return page
    .getByRole("dialog")
    .filter({ has: page.getByRole("textbox", { name: "Server address" }) })
    .filter({ hasText: title })
    .last()
}

const storage = (page: Page) =>
  page.evaluate(() => ({
    default: localStorage.getItem("vector.settings.dat:defaultServerUrl"),
    servers: Object.keys(localStorage)
      .filter((key) => key.endsWith(":server"))
      .map((key) => localStorage.getItem(key) ?? "")
      .join("\n"),
  }))

test("Add server checks the address, then Edit renames it, Set as default makes the app load from it, and Delete removes it", async ({
  page,
}) => {
  const url = second().url
  await openHome(page)
  const panel = await serversPanel(page)
  await expect(panel.getByRole("heading", { name: "Servers" })).toBeVisible()
  // The web build has no WSL servers: Add server is a plain button, not a menu with Add WSL server.
  await expect(panel.getByRole("button", { name: "Add WSL server" })).toHaveCount(0)
  const rowsBefore = await panel.locator(ROWS).count()

  // An address nothing answers on is refused, and nothing is listed.
  await panel.getByRole("button", { name: "Add server" }).click()
  const add = serverDialog(page, "Add server")
  await expect(add).toBeVisible()
  await add.getByRole("textbox", { name: "Server address" }).fill("http://127.0.0.1:9")
  await add.getByRole("button", { name: "Add server", exact: true }).click()
  // The form writes it beside the address and says it once more for a screen reader.
  await expect(add.locator('.vx-server-form__status-text, [data-part="help"]')).toHaveText("Could not connect to server")
  await expect(add.getByRole("status").or(add.locator('[data-part="help"][aria-live="polite"]'))).toHaveText(
    "Could not connect to server",
  )
  // Settings is inert under the form, so its rows are counted by class, not through its role.
  await expect(page.locator(ROWS)).toHaveCount(rowsBefore)

  // The second engine's address and a name: it is checked, then listed with the version it reports.
  await add.getByRole("textbox", { name: "Server address" }).fill(url)
  await add.getByRole("textbox", { name: /Server name/ }).fill("Second engine")
  await add.getByRole("button", { name: "Add server", exact: true }).click()
  await expect(add).toBeHidden()
  const row = serverRow(panel, "Second engine")
  await expect(row).toBeVisible()
  const health = await (await fetch(`${url}/global/health`)).json()
  await expect(row).toContainText(`v${health.version}`)
  expect((await storage(page)).servers).toContain(url)

  // Edit: the name changes, the address stays.
  await rowMenu(page, row, "Edit")
  const edit = serverDialog(page, "Edit server")
  await expect(edit.getByRole("textbox", { name: "Server address" })).toHaveValue(url)
  await edit.getByRole("textbox", { name: /Server name/ }).fill("Renamed engine")
  await edit.getByRole("button", { name: "Save" }).click()
  await expect(edit).toBeHidden()
  const renamed = serverRow(panel, "Renamed engine")
  await expect(renamed).toBeVisible()
  await expect(serverRow(panel, "Second engine")).toHaveCount(0)

  // Set as default: the row is tagged Default and the browser keeps the address.
  await rowMenu(page, renamed, "Set as default")
  await expect(renamed.getByText("Default", { exact: true })).toBeVisible()
  expect((await storage(page)).default).toBe(url)

  // After a reload the app talks to the default server, and Settings still shows it as the default.
  const asked = page.waitForRequest((request) => request.url().startsWith(url))
  await page.reload()
  await asked
  const reloaded = await serversPanel(page)
  await expect(serverRow(reloaded, "Renamed engine").getByText("Default", { exact: true })).toBeVisible()

  // Remove default: the tag and the stored default go; the next load is back on the harness's engine.
  await rowMenu(page, serverRow(reloaded, "Renamed engine"), "Remove default")
  await expect(serverRow(reloaded, "Renamed engine").getByText("Default", { exact: true })).toHaveCount(0)
  expect((await storage(page)).default).toBeNull()

  // Delete: gone from the list and from the browser, also after a reload.
  await rowMenu(page, serverRow(reloaded, "Renamed engine"), "Delete")
  await expect(serverRow(reloaded, "Renamed engine")).toHaveCount(0)
  expect((await storage(page)).servers).not.toContain(url)
  const back = page.waitForRequest((request) => request.url().startsWith(harness().engine))
  await page.reload()
  await back
  await expect(serverRow(await serversPanel(page), "Renamed engine")).toHaveCount(0)
})
