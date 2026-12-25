// The Chat board's own buttons that the button check cannot judge, because its sample session edited no file: the
// Edited card at the end of a turn, of one file and of several, in a chat with the window to itself and in one beside the panel.
// Run: bunx playwright test e2e/signature/chat-controls.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario, { AI_REVIEW, CHANGED } from "../tools/signature-scenarios/changes"
import { installScenario } from "../tools/signature-scenarios/base"
import { keyboardAt } from "../utils/app"
import { seedSignature } from "./flag"

type Turn = { info: { summary?: { diffs?: unknown[] } } }

const card = (page: Page) => page.locator('[data-component="vxs-edited-card"]')
const chip = (page: Page, file: string) =>
  page.locator("#review-panel").getByRole("tab", { name: file.split("/").at(-1)! })

async function open(page: Page, before?: () => Promise<unknown>, files = 2) {
  const base = scenario({})
  const messages = base.mock.pageMessages
  // The sample's turn edited one file. A card of two or more has a head, one of a single file is its row alone.
  const also = CHANGED.filter((item) => item.file !== AI_REVIEW).slice(0, files - 1)
  const setup = {
    ...base,
    mock: {
      ...base.mock,
      pageMessages: (...input: Parameters<typeof messages>) => {
        const result = messages(...input)
        return {
          ...result,
          items: (result.items as Turn[]).map((item) =>
            item.info.summary?.diffs?.length
              ? { ...item, info: { ...item.info, summary: { diffs: [...item.info.summary.diffs, ...also] } } }
              : item,
          ),
        }
      },
    },
  }
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: true, storage: { ...setup.storage } })
  await before?.()
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await card(page).scrollIntoViewIfNeeded()
}

const pane = async (page: Page, name: string) => {
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name }).click()
}

for (const from of ["with the panel closed", "beside another pane", "beside the list of changes"] as const)
  test(`Open diff opens its file, ${from}`, async ({ page }) => {
    await open(page)
    if (from === "beside another pane") await pane(page, "Context")
    if (from === "beside the list of changes") await page.locator('[data-vxs-tool="changes"]').click()
    await card(page)
      .getByRole("button", { name: `Open diff for ${AI_REVIEW}` })
      .click()
    await expect(chip(page, AI_REVIEW)).toBeVisible()
    await expect(page.locator("[data-line]", { hasText: "const verified = ctx.verify.get(raw.id)" })).toBeVisible()
  })

for (const beside of ["last on screen", "opened beside the chat"] as const)
  test(`Open diff opens a file edited after Changes was ${beside}`, async ({ page }) => {
    const now = { edited: false }
    await open(page, async () => {
      await page.route(/\/vcs\/diff(?:\?|$)/, async (route) => {
        if (now.edited) await new Promise((resolve) => setTimeout(resolve, 400))
        const files = CHANGED.filter((item) => now.edited || item.file !== AI_REVIEW)
        return route.fulfill({
          status: 200,
          headers: { "access-control-allow-origin": "*" },
          contentType: "application/json",
          body: JSON.stringify(files),
        })
      })
    })
    await page.locator('[data-vxs-tool="changes"]').click()
    await expect(page.locator('[data-slot="session-review-v2-file-row"]').first()).toBeVisible()
    if (beside === "last on screen") await pane(page, "Context")
    now.edited = true
    await card(page)
      .getByRole("button", { name: `Open diff for ${AI_REVIEW}` })
      .click()
    await expect(chip(page, AI_REVIEW)).toBeVisible()
  })

test("Review leaves the focus with whoever went on to the next button before the list was read", async ({ page }) => {
  const read = { hold: Promise.resolve(), asked: false }
  await open(page, () =>
    page.route(/\/vcs\/diff(?:\?|$)/, async (route) => {
      read.asked = true
      await read.hold
      return route.fallback()
    }),
  )
  await pane(page, "Context")
  const gate = Promise.withResolvers<void>()
  Object.assign(read, { hold: gate.promise, asked: false })
  await card(page).getByRole("button", { name: "Review", exact: true }).press("Enter")
  await expect.poll(() => read.asked).toBe(true)
  const next = card(page).getByRole("button", { name: `Open diff for ${AI_REVIEW}` })
  await next.focus()
  gate.resolve()
  await expect(page.locator('[data-slot="session-review-v2-file-row"]').first()).toBeVisible()
  await page.waitForTimeout(300)
  await expect(next).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(chip(page, AI_REVIEW)).toBeVisible()
})

for (const files of [1, 2])
  test(`Review opens the list of changes, from another pane and from a file, for ${files} edited`, async ({ page }) => {
    await open(page, undefined, files)
    await expect(card(page).locator("[data-slot=vxs-edited-row]")).toHaveCount(files)
    await pane(page, "Context")
    const review = card(page).getByRole("button", { name: "Review", exact: true })
    const row = page.locator('[data-slot="session-review-v2-file-row"]').first()
    await review.focus()
    await page.keyboard.press("Enter")
    await expect(row).toBeVisible()
    await card(page)
      .getByRole("button", { name: `Open diff for ${AI_REVIEW}` })
      .press("Enter")
    await expect(chip(page, AI_REVIEW)).toBeVisible()
    await review.press("Enter")
    await expect(row).toBeVisible()
    await expect(chip(page, AI_REVIEW)).toHaveCount(0)
  })

for (const [name, files] of [
  ["Rewind", 1],
  ["Rewind", 2],
  ["Revert message", 1],
] as const)
  test(`${name} takes a turn of ${files} edited back; the message and the keyboard are in the box`, async ({
    page,
  }) => {
    await open(page, undefined, files)
    const asked = page.waitForRequest(
      (request) => request.method() === "POST" && /\/revert$/.test(new URL(request.url()).pathname),
    )
    await page.getByRole("button", { name, exact: true }).first().press("Enter")
    expect((await asked).postDataJSON()).toMatchObject({ messageID: expect.any(String) })
    const box = page.locator('[data-component="prompt-input"]').first()
    await expect(box).toContainText("Warn in the Vectorscope review panel")
    await expect.poll(() => keyboardAt(page)).toBe('prompt-input "Message Vector"')
    await expect(box).toBeFocused()
  })

test("a second Enter on Revert message does not send the message it brought back", async ({ page }) => {
  await open(page, undefined, 1)
  const sent: string[] = []
  page.on("request", (request) => request.method() === "POST" && sent.push(new URL(request.url()).pathname))
  await page.getByRole("button", { name: "Revert message", exact: true }).first().press("Enter")
  const box = page.locator('[data-component="prompt-input"]').first()
  await expect(box).toBeFocused()
  await page.keyboard.press("Enter")
  await page.keyboard.press("Enter")
  await page.waitForTimeout(300)
  expect(sent.filter((path) => /\/(prompt_async|message|command|shell)$/.test(path))).toEqual([])
  await expect(box).toContainText("Warn in the Vectorscope review panel")
  // Enter pressed on purpose, a moment later, still sends it.
  await page.waitForTimeout(800)
  await page.keyboard.press("Enter")
  await expect.poll(() => sent.filter((path) => path.endsWith("/prompt_async")).length).toBe(1)
})

test("one edited file has its Rewind and Review once the pointer or the keyboard is on its row", async ({ page }) => {
  await open(page, undefined, 1)
  const actions = card(page).locator('[data-slot="vxs-edited-actions"]')
  const counts = card(page).locator('[data-slot="vxs-edited-counts"]')
  const at = await counts.boundingBox()
  await page.mouse.move(0, 0)
  await expect(actions).toHaveCSS("opacity", "0")
  await card(page).hover()
  await expect(actions).toHaveCSS("opacity", "1")
  // The counts and Open diff stay where they were.
  expect(await counts.boundingBox()).toEqual(at)
  await page.mouse.move(0, 0)
  await expect(actions).toHaveCSS("opacity", "0")
  await card(page)
    .getByRole("button", { name: AI_REVIEW.split("/").at(-1)! })
    .first()
    .focus()
  await page.keyboard.press("Tab")
  await expect(actions.getByRole("button", { name: "Rewind" })).toBeFocused()
  await expect(actions).toHaveCSS("opacity", "1")
  await page.keyboard.press("Tab")
  await expect(actions.getByRole("button", { name: "Review", exact: true })).toBeFocused()
})
