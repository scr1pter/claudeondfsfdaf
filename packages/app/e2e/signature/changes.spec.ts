// The Changes pane (U18): today's list and reader, set as the board draws them under the Signature shell, and left as
// they were with the flag off.
// Run: bunx playwright test e2e/signature/changes.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario from "../tools/signature-scenarios/changes"
import { installScenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"

async function open(page: Page, input: { on: boolean; sidebar?: number; empty?: boolean }) {
  const setup = scenario({ empty: input.empty })
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: input.on,
    storage: { ...setup.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: input.sidebar ?? 383 }) },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const list = (page: Page) => page.locator('[data-slot="session-review-v2-list"]')
const row = (page: Page, name: string) => page.locator('[data-slot="session-review-v2-file-row"]', { hasText: name })
const slash = (page: Page, name: string) => row(page, name).locator('[data-slot="session-review-v2-directory-slash"]')
const removed = (page: Page, name: string) => row(page, name).locator('[data-slot="session-review-v2-del"]')

test("flag on: folders lose their last slash, a new file counts nothing removed, a comment is counted", async ({
  page,
}) => {
  await open(page, { on: true })
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(row(page, "ai-review.ts")).toBeVisible()
  await expect(slash(page, "ai-review.ts")).toBeHidden()
  await expect(removed(page, "model-evidence.test.ts")).toBeHidden()
  // A changed file that removed nothing still says so, as the board does.
  await expect(removed(page, "en.ts")).toHaveText("−0")
  await expect(removed(page, "en.ts")).toBeVisible()
  await expect(row(page, "ai-review.ts").locator('[data-slot="session-review-v2-comment-count"]')).toHaveText("1")
})

test("flag off: today's list still shows the slash and the −0 of a new file", async ({ page }) => {
  await open(page, { on: false })
  // Today's header button for the panel.
  await page.getByRole("button", { name: "Toggle review" }).click()
  await expect(row(page, "ai-review.ts")).toBeVisible()
  await expect(slash(page, "ai-review.ts")).toBeVisible()
  await expect(removed(page, "model-evidence.test.ts")).toBeVisible()
  await expect(row(page, "ai-review.ts").locator('[data-slot="session-review-v2-file-name"] > span')).toHaveText(
    "packages/app/src/features/pull-requests/",
  )
})

for (const sidebar of [228, 460]) {
  test(`flag on: the list fits beside a ${sidebar} wide sidebar`, async ({ page }) => {
    await open(page, { on: true, sidebar })
    await page.locator('[data-vxs-tool="changes"]').click()
    await expect(row(page, "ai-review.ts")).toBeVisible()
    expect(await list(page).evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
    await expect(page.getByRole("button", { name: "Commit to main" })).toBeInViewport({ ratio: 1 })
    await row(page, "pull-requests.tsx").click()
    await expect(page.locator('[data-slot="session-review-v2-snippet"]')).toBeInViewport({ ratio: 1 })
  })
}

test("flag on: a long summary is cut short of the counts in a narrow panel", async ({ page }) => {
  await open(page, { on: true })
  await page.setViewportSize({ width: 1100, height: 900 })
  await page.locator('[data-vxs-tool="changes"]').click()
  await page.locator(".session-review-v2-mode").click()
  await page.getByRole("option", { name: "Branch changes" }).click()
  const label = page.locator(".session-review-v2-mode")
  await expect(label).toContainText("on this branch")
  const counts = page.locator('[data-slot="session-review-v2-summary"] [data-slot="session-review-v2-add"]')
  const gap = async () =>
    (await counts.boundingBox())!.x - (await label.boundingBox())!.x - (await label.boundingBox())!.width
  await expect.poll(gap).toBeGreaterThanOrEqual(0)
})

for (const on of [true, false]) {
  test(`${on ? "flag on" : "flag off"}: a folder with no repository is offered one, and nothing starts without a click`, async ({
    page,
  }) => {
    const setup = scenario({ empty: true })
    await page.setViewportSize({ width: 1520, height: 900 })
    await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
    const project = { ...(setup.mock.project as Record<string, unknown>), vcs: undefined }
    const started: string[] = []
    let answer = () => {}
    const held = new Promise<void>((resolve) => (answer = resolve))
    const headers = { "access-control-allow-origin": "*" }
    await page.route(/\/project(\/current)?(\?|$)/, (route) => {
      if (!["fetch", "xhr"].includes(route.request().resourceType())) return route.fallback()
      const one = new URL(route.request().url()).pathname.endsWith("/current")
      return route.fulfill({ status: 200, headers, json: one ? project : [project] })
    })
    await page.route(/\/project\/git\/init(\?|$)/, async (route) => {
      if (route.request().method() !== "POST") return route.fallback()
      started.push(route.request().url())
      await held
      return route.fulfill({ status: 200, headers, json: { ...project, vcs: "git" } })
    })
    await seedSignature(page, { on, storage: setup.storage })
    await page.goto(setup.paths.session)
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    if (on) await page.locator('[data-vxs-tool="changes"]').click()
    if (!on) await page.getByRole("button", { name: "Toggle review" }).click()

    const offer = page.locator(on ? '[data-vxs="empty"]' : '[data-slot="session-review-v2-empty-no-git"]')
    await expect(offer).toBeVisible()
    if (on) await expect(offer).toContainText("Create a Git repository")
    expect(started).toHaveLength(0)
    await offer.getByRole("button").click()
    await expect(offer.getByRole("button")).toBeDisabled()
    if (on) await expect(offer.getByRole("button")).toHaveText("Creating Git repository...")
    expect(started).toHaveLength(1)
    answer()
    await expect(offer).toHaveCount(0)
  })
}

const panel = (page: Page) => page.locator("#review-panel")
const reader = (page: Page) => panel(page).locator('[data-component="session-review-v2"][data-view="file"]')

test("flag on: Open diff on the Edited card opens that file, also over another pane", async ({ page }) => {
  await open(page, { on: true })
  const card = page.locator('[data-component="vxs-edited-card"]')
  await card.getByRole("button", { name: /^Open diff for .*ai-review\.ts$/ }).click()
  await expect(reader(page)).toBeVisible()
  await expect(reader(page)).toContainText("ai-review.ts")

  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Context" }).click()
  await expect(panel(page).locator('[data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", "context")
  await card.getByRole("button", { name: /^Open diff for .*ai-review\.ts$/ }).click()
  await expect(panel(page).locator('[data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", "review")
  await expect(reader(page)).toBeVisible()
})

test("flag on: Review on the Edited card shows Changes over another pane", async ({ page }) => {
  await open(page, { on: true })
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Context" }).click()
  await expect(panel(page).locator('[data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", "context")
  await page
    .locator('[data-component="vxs-edited-card"]')
    .getByRole("button", { name: "Review", exact: true })
    .click()
  await expect(row(page, "ai-review.ts")).toBeVisible()
})

test("flag off: Review on today's card opens Changes on its list", async ({ page }) => {
  await open(page, { on: false })
  await page
    .locator('[data-component="session-turn-diffs-group"]')
    .getByRole("button", { name: "Review", exact: true })
    .click()
  await expect(row(page, "ai-review.ts")).toBeVisible()
  await expect(reader(page)).toHaveCount(0)
})

test("flag on: Open diff on a file of the turn opens that file", async ({ page }) => {
  await open(page, { on: true })
  await page
    .getByRole("button", { name: /^Open diff for .*ai-review\.ts$/ })
    .first()
    .click()
  // The reader, not the list with every file closed.
  await expect(page.locator("[data-line]", { hasText: "const verified = ctx.verify.get(raw.id)" })).toBeVisible()
})
