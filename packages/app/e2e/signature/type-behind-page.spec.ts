// What is typed right behind a press that opens a session goes to that session's message box, in order, and never to the
// conversation that was open: its page stays until the next one is drawn (src/utils/type-behind.ts). The computer is
// slowed down four times, which makes that moment about as long as on a small laptop.
// Run: bunx playwright test e2e/signature/type-behind-page.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/new-session"
import { seedSignature } from "./flag"

const WORDS = "add a test for the parser"
const box = (page: Page) => page.locator('[data-component="prompt-input"]')

async function open(page: Page, on: boolean, at: "session" | "new-session" = "session") {
  const setup = scenario({})
  const sent: string[] = []
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      /\/session(?:\?|$|\/[^/]+\/(?:prompt|message|command|shell))/.test(request.url())
    )
      sent.push(new URL(request.url()).pathname)
  })
  await page.setViewportSize({ width: 1360, height: 860 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on, storage: setup.storage })
  await page.goto(setup.paths[at])
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(box(page)).toBeVisible()
  // The page's own reads, which draw it again.
  await page.waitForTimeout(1_000)
  const devtools = await page.context().newCDPSession(page)
  await devtools.send("Emulation.setCPUThrottlingRate", { rate: 4 })
  return { sent, setup }
}

/** The keys are on their way before the press is answered, as from a person who does not wait. */
const type = (page: Page, keys: string) => page.keyboard.type(keys)
/** The new session's own shortcut, then the words. */
async function shortcut(page: Page, keys = WORDS, then?: string) {
  await page.keyboard.down("Meta")
  await page.keyboard.down("Shift")
  await Promise.all([
    page.keyboard.press("S"),
    page.keyboard.up("Shift"),
    page.keyboard.up("Meta"),
    type(page, keys).then(() => (then ? page.keyboard.press(then) : undefined)),
  ])
}
async function click(page: Page, target: Locator) {
  const place = (await target.boundingBox())!
  await page.mouse.move(place.x + place.width / 3, place.y + place.height / 2)
  await page.mouse.down()
  await Promise.all([page.mouse.up(), type(page, WORDS)])
}

for (const on of [true, false]) {
  const design = on ? "the new design" : "today's design"

  test(`${design}: words typed right behind the New session shortcut are all in the new box`, async ({ page }) => {
    const { sent } = await open(page, on)
    await box(page).click()
    await page.keyboard.type("Half a thought")
    await shortcut(page)
    await expect(page).toHaveURL(/\/new-session\?draftId=/)
    await expect(box(page)).toHaveText(WORDS)
    await expect(box(page)).toBeFocused()
    await page.keyboard.type(" and run it")
    await expect(box(page)).toHaveText(`${WORDS} and run it`)
    await page.goBack()
    await expect(page).toHaveURL(/\/session\//)
    await expect(box(page)).toHaveText("Half a thought")
    expect(sent).toEqual([])
  })

  test(`${design}: Enter typed right behind it sends nothing from the old conversation`, async ({ page }) => {
    const { sent } = await open(page, on)
    const old = page.url().split("/").at(-1)
    await box(page).click()
    await page.keyboard.type("Half a thought")
    await shortcut(page, `${WORDS}\n`)
    await expect.poll(() => sent.length).toBeGreaterThan(0)
    expect(sent.filter((path) => path.includes(`/${old}/`))).toEqual([])
  })
}

test("the New session row: every letter is in the new box, the first ones too", async ({ page }) => {
  const { sent } = await open(page, true)
  await click(page, page.locator("[data-vxs-sidebar]").getByRole("button", { name: "New session", exact: true }))
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  await expect(box(page)).toHaveText(WORDS)
  await page.goBack()
  await expect(page).toHaveURL(/\/session\//)
  await expect(box(page)).toHaveText("")
  expect(sent).toEqual([])
})

test("a session opened from the sidebar takes the words", async ({ page }) => {
  await open(page, true)
  const row = page.locator("[data-vxs-sidebar]").getByText("Shorten Windows installer progress copy").first()
  await click(page, row)
  await expect(page).not.toHaveURL(/ses_warn$/)
  await expect(box(page)).toHaveText(WORDS)
  await page.goBack()
  await expect(page).toHaveURL(/ses_warn$/)
  await expect(box(page)).toHaveText("")
})

test("a session opened from Search takes the words", async ({ page }) => {
  await open(page, true)
  await page.keyboard.press("Meta+k")
  const search = page.getByRole("dialog", { name: "Search" })
  await expect(search.getByRole("combobox")).toBeFocused()
  await page.keyboard.type("Shorten Windows")
  await expect(search.getByRole("option", { name: /Shorten Windows installer/ })).toBeVisible()
  await Promise.all([page.keyboard.press("Enter"), type(page, WORDS)])
  await expect(page).not.toHaveURL(/ses_warn$/)
  await expect(box(page)).toHaveText(WORDS)
  await expect(box(page)).toBeFocused()
})

test('"+" beside a server: a new session there takes the words', async ({ page }) => {
  await open(page, true)
  await page
    .locator("[data-vxs-sidebar]")
    .getByRole("button", { name: /^New session on/ })
    .first()
    .click()
  await click(page, page.getByRole("menuitem", { name: "New session" }))
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  await expect(box(page)).toHaveText(WORDS)
})

test("a pasted text and a terminal command keep what they are", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await open(page, true)
  await page.evaluate(() => navigator.clipboard.writeText("from the clipboard"))
  await box(page).click()
  await shortcut(page, "look ", "Control+v")
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  await expect(box(page)).toHaveText("look from the clipboard")
  await page.goBack()
  await expect(page).toHaveURL(/ses_warn$/)
  await box(page).click()
  await shortcut(page, "!git status")
  await expect(box(page)).toHaveText("git status")
  await expect(page.getByText("esc to exit")).toBeVisible()
})
