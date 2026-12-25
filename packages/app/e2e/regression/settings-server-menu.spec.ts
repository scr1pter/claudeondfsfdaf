import { expect, test } from "../utils/test"
import { closeSettings, openSettings } from "../utils/app"
import { base64Encode } from "@vectordevai/core/util/encode"
import { mockVectorServer } from "../utils/mock-server"
import { expectSessionTitle } from "../utils/waits"

// Today's full-screen Settings; the new design's Servers page has e2e/signature/settings-servers.spec.ts.
test.use({ design: "old" })

const directory = "C:/Vector/SettingsServerMenu"
const sessionID = "ses_settings_server_menu"
const project = { id: "project-settings-server-menu", worktree: directory, vcs: "git", name: "Server menu" }
const second = "127.0.0.1:4197"

test("a server's menu in full-screen Settings opens above Settings and deletes the server", async ({ page }) => {
  await mockVectorServer(page, {
    directory,
    project,
    provider: { all: [], connected: [], default: {} },
    sessions: [
      {
        id: sessionID,
        title: "Server menu regression",
        directory,
        projectID: project.id,
        time: { created: 1, updated: 1 },
      },
    ],
    pageMessages: () => ({ items: [] }),
  })
  await page.addInitScript(
    (setup) => {
      localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true } }))
      localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
      localStorage.setItem(
        "vector.global.dat:server",
        JSON.stringify({
          list: [`http://${setup.second}`],
          projects: { local: [{ worktree: setup.directory, expanded: true }] },
          lastProject: { local: setup.directory },
        }),
      )
    },
    { directory, second },
  )

  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expectSessionTitle(page, "Server menu regression")
  const settings = await openSettings(page, "Environment & servers")
  const row = settings
    .locator(".settings-v2-servers-row")
    .or(settings.getByRole("list", { name: "Servers", exact: true }).getByRole("listitem"))
    .filter({ hasText: second })
  await expect(row).toBeVisible()

  await row
    .getByRole("button", { name: "More options" })
    .or(row.getByRole("button", { name: `Options for ${second}`, exact: true }))
    .click()
  const remove = page.getByRole("menuitem", { name: "Delete" })
  await expect(remove).toBeVisible()
  expect(
    await remove.evaluate((element) => {
      const bounds = element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2))
    }),
  ).toBe(true)
  await remove.click()
  await expect(row).toHaveCount(0)
})

// The open chat used to put back its tab as often as the deleted server took it away, and the window stopped answering.
test("deleting the server of the open session closes its tab and the window goes on answering", async ({ page }) => {
  const config = {
    directory,
    project,
    provider: { all: [], connected: [], default: {} },
    sessions: [
      {
        id: sessionID,
        title: "Server menu regression",
        directory,
        projectID: project.id,
        time: { created: 1, updated: 1 },
      },
    ],
    pageMessages: () => ({ items: [] }),
  }
  await mockVectorServer(page, { ...config, serverPort: "4197" })
  await mockVectorServer(page, config)
  await page.addInitScript(
    (setup) => {
      localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
      if (localStorage.getItem("vector.global.dat:server")) return
      localStorage.setItem(
        "vector.global.dat:server",
        JSON.stringify({
          list: [`http://${setup.second}`],
          projects: { local: [{ worktree: setup.directory, expanded: true }] },
          lastProject: { local: setup.directory },
        }),
      )
    },
    { directory, second },
  )
  await page.goto(`/server/${base64Encode(`http://${second}`)}/session/${sessionID}`)
  await expectSessionTitle(page, "Server menu regression")
  const tabs = () => page.evaluate(() => localStorage.getItem("vector.window.browser.dat:tabs") ?? "")
  await expect.poll(tabs).toContain(second)

  const settings = await openSettings(page, "Environment & servers")
  const row = settings.locator(".settings-v2-servers-row").filter({ hasText: second })
  await row.getByRole("button", { name: "More options" }).click()
  await page.getByRole("menuitem", { name: "Delete" }).click({ timeout: 15_000 })
  await expect(row).toHaveCount(0)
  await expect.poll(tabs).not.toContain(second)
  // It stays away, and the page behind Settings still answers.
  await page.waitForTimeout(500)
  expect(await tabs()).not.toContain(second)
  await closeSettings(page)
})
