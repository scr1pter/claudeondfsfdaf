// "Review" and "Mark as unread" on the session that is open already: both used to change nothing there. Review brings the
// session's ask up with the keyboard in it, from the sidebar, the rail's Live button and the header's pill. A mark of the
// person stays until they leave the session and come back, or send something in it.
// Run: bunx playwright test e2e/signature/live-review.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import docks from "../tools/signature-scenarios/session-docks"
import { seedSignature } from "./flag"

async function open(page: Page, options: Parameters<typeof docks>[0], sidebar: "expanded" | "rail" | "hidden") {
  const setup = docks(options)
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(/\/session\/[^/]+\/prompt_async(?:\?|$)/, (route) =>
    route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" }),
  )
  await seedSignature(page, {
    on: true,
    storage: { ...setup.storage, "vector.global.dat:shell.sidebar": JSON.stringify({ mode: sidebar }) },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(editor(page).or(question(page)).first()).toBeVisible()
}

const TITLE = "Warn on review model evidence"
const editor = (page: Page) => page.locator('[data-component="prompt-input"]')
const question = (page: Page) => page.getByRole("region", { name: "Question from Vector" })
const busy = { header: true, composer: true, status: "busy" } as const

const review = {
  expanded: (page: Page) => page.getByRole("button", { name: `Review ${TITLE}` }).click(),
  rail: async (page: Page) => {
    await page.locator('[data-rail="live"]').click()
    await page.locator('[data-vxs-part="live-row"]', { hasText: TITLE }).click()
  },
  hidden: async (page: Page) => {
    await page.locator('[data-vxs-part="live-pill"]').click()
    await page.locator('[data-vxs-part="live-row"]', { hasText: TITLE }).click()
  },
}

for (const mode of ["expanded", "rail", "hidden"] as const)
  test(`Review opens the minimized question of the session on screen, with the sidebar ${mode}`, async ({ page }) => {
    await open(page, { ...busy, question: true }, mode)
    await question(page).getByRole("button", { name: "Minimize question" }).click()
    await expect(question(page).getByRole("radio")).toHaveCount(0)
    const address = page.url()
    await review[mode](page)
    await expect(question(page).getByRole("radio")).toHaveCount(3)
    await expect(question(page).getByRole("radio").first()).toBeFocused()
    // It stays there once the list it was picked in has closed.
    await page.waitForTimeout(500)
    await expect(question(page).getByRole("radio").first()).toBeFocused()
    expect(page.url()).toBe(address)
  })

for (const mode of ["expanded", "rail", "hidden"] as const)
  test(`Review puts the keyboard in the ask before a tool, also with words in the message box, with the sidebar ${mode}`, async ({
    page,
  }) => {
    const ask = { permission: "webfetch", patterns: ["https://example.com/docs"], always: [], metadata: {} }
    await open(page, { ...busy, ask }, mode)
    await expect(page.locator('[data-vxs-ask="permission"]')).toBeVisible()
    const first = page.locator('[data-vxs-ask="permission"] [data-slot="permission-footer-actions"] button').first()
    // Someone who writes keeps the keyboard when an ask comes up, until they go to it.
    await editor(page).click()
    await page.keyboard.type("Half a thought")
    await review[mode](page)
    await expect(first).toBeFocused()
    await page.waitForTimeout(500)
    await expect(first).toBeFocused()
    await expect(editor(page)).toHaveText("Half a thought")
  })

const row = (page: Page, title = TITLE) => page.locator('[data-vxs-part="tree-row"]', { hasText: title }).first()
const name = (page: Page, title = TITLE) => row(page, title).locator('[data-component="vxs-tree-row"]')
const mark = async (page: Page, action: "Mark as unread" | "Mark as read") => {
  await row(page).hover()
  await row(page).locator("[aria-haspopup]").click()
  await page.getByRole("menuitem", { name: action, exact: true }).click()
}

test("Mark as unread shows on the open session, and stays until the person has left it and come back", async ({
  page,
}) => {
  await open(page, { header: true, composer: true }, "expanded")
  await expect(name(page)).toHaveAttribute("aria-current", "page")
  await mark(page, "Mark as unread")
  await expect(name(page)).toHaveAccessibleName(/, unread$/)
  await page.waitForTimeout(500)
  await expect(name(page)).toHaveAccessibleName(/, unread$/)
  await name(page, "Shorten Windows installer progress copy").click()
  await expect(name(page)).not.toHaveAttribute("aria-current", "page")
  await expect(name(page)).toHaveAccessibleName(/, unread$/)
  await name(page).click()
  await expect(name(page)).toHaveAttribute("aria-current", "page")
  await expect(name(page)).not.toHaveAccessibleName(/unread/)
})

test("Mark as read takes the mark off the open session again", async ({ page }) => {
  await open(page, { header: true, composer: true }, "expanded")
  await mark(page, "Mark as unread")
  await expect(name(page)).toHaveAccessibleName(/, unread$/)
  await mark(page, "Mark as read")
  await expect(name(page)).not.toHaveAccessibleName(/unread/)
})

test("a message sent in the open session reads it", async ({ page }) => {
  await open(page, { header: true, composer: true }, "expanded")
  await mark(page, "Mark as unread")
  await expect(name(page)).toHaveAccessibleName(/, unread$/)
  await editor(page).click()
  await page.keyboard.type("Go on")
  await expect(name(page)).toHaveAccessibleName(/, unread$/)
  await page.keyboard.press("Enter")
  await expect(editor(page)).toHaveText("")
  await expect(name(page)).not.toHaveAccessibleName(/unread/)
})
