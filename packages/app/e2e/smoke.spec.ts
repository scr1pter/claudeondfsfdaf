import { expect, test, type Page } from "./utils/test"
import { mockVectorServer } from "./utils/mock-server"

// First launch: the short list of first steps appears on Home without taking the user through an unsolicited tour, and
// putting it away sticks across reloads; the exhaustive spotlight tour remains available from Help.

test.describe("the old design", () => {
  test.use({ design: "old" })

  test("first run shows the activation checklist and dismissing persists", async ({ page }) => {
    await openFirstRun(page)
    const checklist = page.getByRole("heading", { name: /first steps/i })
    await expect(checklist).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText("Connect a model", { exact: true })).toBeVisible()
    // This web build cannot sign in to Vector itself, so the step says how to and offers a key the user has.
    await expect(page.getByText("run vector login there", { exact: false })).toBeVisible()
    await expect(page.getByRole("button", { name: "Use my own API key →" })).toBeVisible()
    await expect(page.getByRole("button", { name: "Start free →" })).toHaveCount(0)
    await expect(page.getByText("Create or open a repository")).toBeVisible()
    await page.getByRole("button", { name: "Keep building" }).click()
    await expect(checklist).not.toBeVisible()

    await page.reload()
    // Anchored to home's own container rather than a nav label: the sidebar's
    // "Getting started" entry was removed when the shell was rebuilt, and this
    // assertion silently outlived it.
    await expect(page.locator("[data-vector-home-overview]")).toBeVisible()
    await staysAway(page)
  })
})

test.describe("the new design", () => {
  test.use({ design: "new" })

  test("first run shows the Get set up card and putting Getting started away persists", async ({ page }) => {
    await openFirstRun(page)
    const card = page.getByRole("region", { name: "Get set up" })
    await expect(card).toBeVisible({ timeout: 15_000 })
    await expect(card.getByText("Connect a model", { exact: true })).toBeVisible()
    await expect(card.getByText("Open a repository", { exact: true })).toBeVisible()
    await expect(card.getByRole("button", { name: "Use my own API key" })).toBeVisible()
    await expect(page.getByRole("button", { name: /^Start free/ })).toHaveCount(0)
    // This web build cannot sign in to Vector itself, so the button says how to.
    await card.getByRole("button", { name: "Sign in to Vector" }).click()
    await expect(page.getByText("run vector login there", { exact: false })).toBeVisible()

    // The card has no button of its own that puts it away: the list behind More does it for both.
    await page.getByRole("button", { name: "More", exact: true }).click()
    await page.getByRole("menuitem", { name: /^Getting started/ }).click()
    const starting = page.getByRole("dialog", { name: "Getting started" })
    await expect(starting).toContainText("first steps")
    await starting.getByRole("button", { name: "Hide Getting started" }).click()
    await expect(starting).toHaveCount(0)
    await expect(card).toHaveCount(0)

    await page.reload()
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("What should we build?")
    await staysAway(page)
    await expect(starting).toHaveCount(0)
    await expect(card).toHaveCount(0)
  })
})

async function openFirstRun(page: Page) {
  // The browser suite starts the frontend only. Keep the backend fixture alive
  // across reloads so this checks onboarding persistence rather than connection timing.
  await mockVectorServer(page, {
    directory: "C:/Vector/Onboarding",
    project: { id: "project-onboarding", worktree: "C:/Vector/Onboarding", vcs: "git", name: "Onboarding" },
    provider: { all: [], connected: [], default: {} },
    sessions: [],
    pageMessages: () => ({ items: [] }),
  })
  await page.goto("/")
}

// Dismissed: neither the checklist nor the tour may auto-open again.
async function staysAway(page: Page) {
  await page.waitForTimeout(1_500)
  await expect(page.getByRole("heading", { name: /first steps/i })).not.toBeVisible()
  await expect(page.getByRole("button", { name: "Skip tour" })).not.toBeVisible()
}
