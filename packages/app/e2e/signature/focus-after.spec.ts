// A control used by keyboard may take itself away. The keyboard then goes to the next sensible thing (the next row, else
// the message box; after a notice, to where it was), never to nothing.
// Run: bunx playwright test e2e/signature/focus-after.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import composer from "../tools/signature-scenarios/composer"
import conversation from "../tools/signature-scenarios/conversation"
import header from "../tools/signature-scenarios/header"
import { installScenario, type Scenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"

async function open(page: Page, setup: Scenario = header()) {
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const box = (page: Page) => page.locator('[data-vxs-composer="box"] [data-component="prompt-input"]')

/** Messages that wait their turn behind an ask. */
async function waiting(page: Page, words: string[]) {
  await open(page, composer({ status: "busy", permission: true }))
  await box(page).click()
  for (const text of words) {
    await page.keyboard.type(text)
    await page.keyboard.press("Enter")
    await expect(box(page)).toHaveText("")
  }
  const row = (text: string) =>
    page.getByRole("region", { name: "Follow-up queue" }).locator('[data-slot="row"]').filter({ hasText: text })
  await expect(row("")).toHaveCount(words.length)
  return row
}

test("Remove from queue gives the keyboard to the row that takes its place, then the one before, then the message box", async ({
  page,
}) => {
  const row = await waiting(page, ["First", "Second", "Third"])
  const remove = (text: string) => row(text).getByRole("button", { name: "Remove from queue" })
  await remove("Second").focus()
  await page.keyboard.press("Enter")
  await expect(row("Second")).toHaveCount(0)
  await expect(remove("Third")).toBeFocused()
  await page.keyboard.press("Space")
  await expect(row("Third")).toHaveCount(0)
  await expect(remove("First")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(row("")).toHaveCount(0)
  await expect(box(page)).toBeFocused()
})

test("Steer gives the keyboard to the next message's Steer, and after the last to the message box", async ({
  page,
}) => {
  const row = await waiting(page, ["First", "Second"])
  await row("First").getByRole("button", { name: "Steer" }).focus()
  await page.keyboard.press("Enter")
  await expect(row("First")).toHaveCount(0)
  await expect(row("Second").getByRole("button", { name: "Steer" })).toBeFocused()
  await page.keyboard.press("Space")
  await expect(row("")).toHaveCount(0)
  await expect(box(page)).toBeFocused()
})

test("an Enter held on Remove from queue takes one message, not the next ones too", async ({ page }) => {
  const row = await waiting(page, ["First", "Second", "Third"])
  await row("First").getByRole("button", { name: "Remove from queue" }).focus()
  await page.keyboard.down("Enter")
  await expect(row("Second").getByRole("button", { name: "Remove from queue" })).toBeFocused()
  // Without an up in between these are the repeats of a held key.
  await page.keyboard.down("Enter")
  await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await page.waitForTimeout(500)
  await expect(row("")).toHaveCount(2)
})

test("a message that goes out by itself leaves the keyboard on the row it was on, and nobody else's is taken", async ({
  page,
}) => {
  const row = await waiting(page, ["First", "Second", "Third"])
  const steer = (text: string) => row(text).getByRole("button", { name: "Steer" })
  const remove = row("Third").getByRole("button", { name: "Remove from queue" })
  await remove.focus()
  // Without moving the focus, as when the turn before it ends.
  await steer("First").evaluate((el: HTMLElement) => el.click())
  await expect(row("First")).toHaveCount(0)
  await expect(remove).toBeFocused()
  const mode = page.locator('[data-chip="mode"]')
  await mode.focus()
  await steer("Second").evaluate((el: HTMLElement) => el.click())
  await expect(row("Second")).toHaveCount(0)
  await page.waitForTimeout(300)
  await expect(mode).toBeFocused()
})

test("a mouse press on the queue leaves the keyboard free: what is typed next is for the message box", async ({
  page,
}) => {
  const row = await waiting(page, ["First", "Second", "Third"])
  await row("First").getByRole("button", { name: "Remove from queue" }).click()
  await expect(row("First")).toHaveCount(0)
  await page.waitForTimeout(300)
  await page.keyboard.press("Space")
  await page.keyboard.type("Next")
  await expect(box(page)).toContainText("Next")
  await expect(row("")).toHaveCount(2)
  await box(page).fill("")
  await row("Second").getByRole("button", { name: "Steer" }).click()
  await expect(row("Second")).toHaveCount(0)
  await page.waitForTimeout(300)
  await page.keyboard.press("Space")
  await page.waitForTimeout(300)
  await expect(row("Third")).toHaveCount(1)
})

test("someone who leaves the queue while a message goes out is not brought back", async ({ page }) => {
  const row = await waiting(page, ["First", "Second"])
  const gate = Promise.withResolvers<void>()
  await page.route(/\/prompt_async(?:\?|$)/, async (route) => {
    await gate.promise
    await route.fallback()
  })
  const steer = row("First").getByRole("button", { name: "Steer" })
  await steer.focus()
  await page.keyboard.press("Enter")
  await expect(steer).toBeDisabled()
  await box(page).click()
  await box(page).blur()
  gate.resolve()
  await expect(row("First")).toHaveCount(0)
  await page.waitForTimeout(400)
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
})

test("Resume on a paused queue gives the keyboard to the message box", async ({ page }) => {
  const row = await waiting(page, ["First"])
  await page.locator('[data-action="prompt-submit"]').click()
  const queue = page.getByRole("region", { name: "Follow-up queue" })
  await expect(queue).toContainText("Queue paused")
  await queue.getByRole("button", { name: "Resume" }).focus()
  await page.keyboard.press("Enter")
  await expect(queue.getByRole("button", { name: "Resume" })).toHaveCount(0)
  await expect(box(page)).toBeFocused()
  await expect(row("First")).toHaveCount(1)
})

/** A notice of the app itself, by the function that every part of it uses. */
async function notice(page: Page, words: string | { title: string }) {
  await page.evaluate(async (words) => {
    const toast: { showToast: (options: typeof words) => void } = await import(
      /* @vite-ignore */ "/src/utils/toast.tsx" as string
    )
    toast.showToast(words)
  }, words)
  return page.locator('[data-vxs="toast"]').getByRole("button", { name: "Dismiss" })
}

for (const key of ["Enter", "Space", "Escape"])
  test(`a notice closed with ${key} gives the keyboard to the message box, one of words only too`, async ({ page }) => {
    await open(page)
    for (const words of ["Only words", { title: "With a title" }]) {
      const dismiss = await notice(page, words)
      await dismiss.focus()
      await page.keyboard.press(key)
      await expect(dismiss).toHaveCount(0)
      await expect(box(page)).toBeFocused()
    }
  })

for (const key of ["Enter", "Escape"])
  test(`a notice closed with ${key} on a place without a message box gives the keyboard back to the place`, async ({
    page,
  }) => {
    await open(page)
    await page.getByRole("button", { name: "Automations", exact: true }).first().click()
    const place = page.getByRole("region", { name: "Automations", exact: true })
    await expect(place).toBeFocused()
    const dismiss = await notice(page, { title: "A notice" })
    await dismiss.focus()
    await page.keyboard.press(key)
    await expect(dismiss).toHaveCount(0)
    // Escape is used up by the notice: the place stays.
    await expect(place).toBeFocused()
  })

test("a notice closed over the open branch menu gives the keyboard back to the menu, and Escape then to its button", async ({
  page,
}) => {
  const setup = header()
  await open(page, {
    ...setup,
    setup: async (page, baseURL) => {
      await setup.setup?.(page, baseURL)
      await page.route(/\/vcs\/branch/, (route) =>
        route.fulfill({
          status: 500,
          json: { name: "UnknownError", data: { message: "no" } },
          headers: { "access-control-allow-origin": "*" },
        }),
      )
    },
  })
  const button = page.locator('[data-vxs-part="branch-chip"]')
  await button.focus()
  await page.keyboard.press("Enter")
  const menu = page.getByRole("dialog", { name: "Switch branch" })
  const field = menu.getByRole("combobox")
  await expect(field).toBeFocused()
  const dismiss = page.locator('[data-vxs="toast"]').getByRole("button", { name: "Dismiss" })
  await dismiss.focus()
  await page.keyboard.press("Enter")
  await expect(dismiss).toHaveCount(0)
  await expect(field).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await expect(button).toBeFocused()
})

test("Show more in the sidebar gives the keyboard to the first row it brings", async ({ page }) => {
  await open(page)
  const rows = page.locator("[data-vxs-sidebar] [data-vxs-key]")
  const keys = () => rows.evaluateAll((all) => all.map((row) => row.getAttribute("data-vxs-key")))
  const more = page.getByRole("button", { name: /^Show \d+ more$/ }).first()
  await more.focus()
  const before = await keys()
  await page.keyboard.press("Enter")
  await expect.poll(async () => (await keys()).length).toBeGreaterThan(before.length)
  const first = (await keys()).find((key) => !before.includes(key))
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.closest("[data-vxs-key]")?.getAttribute("data-vxs-key")))
    .toBe(first)
})

test("Show more opens no session: not with a held Enter, and a mouse press moves no focus", async ({ page }) => {
  await open(page)
  const more = page.getByRole("button", { name: /^Show \d+ more$/ })
  const count = await more.count()
  const address = page.url()
  await more.first().focus()
  for (const _ of [1, 2, 3, 4]) await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await expect(more).toHaveCount(count - 1)
  await page.waitForTimeout(300)
  expect(page.url()).toBe(address)
  await page.reload()
  await more.first().click()
  await expect(more).toHaveCount(count - 1)
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
})

test("an unread session opened from the rail gives the keyboard to its message box", async ({ page }) => {
  const setup = conversation({ header: true })
  await open(page, { ...setup, storage: { ...setup.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: "rail" }) } })
  const tile = page.locator('[data-vxs-rail-tile][data-kind="unread"]').first()
  const name = (await tile.getAttribute("aria-label")) ?? ""
  await tile.focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0)
  await expect(box(page)).toBeFocused()
})

test("the review's row in a chat gives the keyboard to the Vectorscope page it opens", async ({ page }) => {
  await open(page, conversation({ header: true }))
  await page
    .locator("[data-vxs-transcript]")
    .getByRole("button", { name: /^Vectorscope review/ })
    .focus()
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/place\/vectorscope/)
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest("[data-vxs-vectorscope]"))).toBe(true)
})
