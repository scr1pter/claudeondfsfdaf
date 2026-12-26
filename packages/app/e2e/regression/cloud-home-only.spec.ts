import { expect, test, type Page } from "../utils/test"
import { mockVectorServer } from "../utils/mock-server"

const directory = "C:/Vector/CloudHomeOnly"
const addresses = ["/cloud", `/cloud?project=${encodeURIComponent(directory)}&section=connections`]

// A window of the desktop app opens where it was last, which can be this address.
test.describe("the old design", () => {
  test.use({ design: "old" })

  for (const address of addresses)
    test(`${address} opens Home`, async ({ page }) => {
      await setup(page)
      await page.goto(address)
      await expect(page.locator("[data-vector-home]")).toBeVisible()
      expect(new URL(page.url()).pathname).toBe("/")
      await expect(page.getByRole("button", { name: "Settings", exact: true }).first()).toBeVisible()
      await expect(page.getByText("Vector Cloud")).toHaveCount(0)
    })
})

test.describe("the new design", () => {
  test.use({ design: "new" })

  for (const address of addresses)
    test(`${address} opens the start`, async ({ page }) => {
      await setup(page)
      await page.goto(address)
      await expect(page).toHaveURL(/\/new-session\?/)
      await expect(page.locator('[data-component="prompt-input"]').filter({ visible: true })).toBeVisible()
      await expect(page.locator("#vector-launch")).toHaveCount(0)
      await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "More", exact: true }).click()
      await expect(page.getByRole("menu", { name: "More", exact: true }).getByRole("menuitem").first()).toBeVisible()
      await expect(page.getByText("Vector Cloud")).toHaveCount(0)
    })
})

async function setup(page: Page) {
  await mockVectorServer(page, {
    directory,
    project: { id: "project-cloud-home-only", worktree: directory, vcs: "git", name: "Cloud Home Only" },
    provider: { all: [], connected: [], default: {} },
    sessions: [],
    pageMessages: () => ({ items: [] }),
  })
  await page.addInitScript((projectDirectory) => {
    localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true } }))
    localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
    localStorage.setItem(
      "vector.global.dat:server",
      JSON.stringify({
        projects: { local: [{ worktree: projectDirectory, expanded: true }] },
        lastProject: { local: projectDirectory },
      }),
    )
  }, directory)
}
