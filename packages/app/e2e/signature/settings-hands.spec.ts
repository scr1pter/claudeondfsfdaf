// Settings › Hands (U39A): each button sends the same command to the computer platform as today's page, consent stays
// with the setup dialog, and what a company sets cannot be changed. The platform is the fake one
// (signature-scenarios/settings-hands.ts); no screen is read and no mouse is moved. F9 opens Settings.
// Needs a development server. Run: bunx playwright test e2e/signature/settings-hands.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { Hands } from "@vectordevai/schema/hands"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, { handsFake, permissions } from "../tools/signature-scenarios/settings-hands"
import { calls } from "../utils/fake-computer"
import { seedSignature } from "./flag"

type Computer = NonNullable<Parameters<typeof scenario>[0]>["computer"]

async function open(page: Page, computer: Computer = {}, input: { width?: number } = {}) {
  const setup = scenario({ computer })
  await page.setViewportSize({ width: input.width ?? 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: true,
    storage: {
      ...setup.storage,
      "vector.global.dat:shell.sidebar": JSON.stringify({ mode: "expanded", width: 383 }),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  await page.keyboard.press("F9")
  await expect(root(page).getByRole("heading", { level: 1, name: Hands.NAME })).toBeVisible()
}

const root = (page: Page) => page.locator("[data-vxs-settings='root']")
const button = (page: Page, name: string) => root(page).getByRole("button", { name, exact: true })
const use = (page: Page) => root(page).getByRole("switch", { name: `Use ${Hands.NAME}` })
/** The changes only: some machines' pages also read the setup of mouse and keyboard. */
const changes = async (page: Page) =>
  (await calls(page)).filter((call) => call.method !== "inputSetup" || call.action !== "status")

test("turning it on opens the setup question and changes nothing; turning it off is one change", async ({ page }) => {
  await open(page, { prefs: { enabled: false } })
  await use(page).click({ force: true })
  const setup = page.locator('[data-component="computer-onboarding"]')
  await expect(setup).toBeVisible()
  expect(await changes(page)).toEqual([])
  await page.keyboard.press("Escape")
  await expect(setup).toHaveCount(0)
  // Escape answered the question; it did not close Settings, and Hands stays off.
  await expect(use(page)).not.toBeChecked()
  expect(await changes(page)).toEqual([])
})

test("turning it off saves at once", async ({ page }) => {
  await open(page)
  await expect(use(page)).toBeChecked()
  await use(page).click({ force: true })
  await expect(use(page)).not.toBeChecked()
  expect(await changes(page)).toEqual([{ method: "setPrefs", prefs: { enabled: false } }])
})

test("permissions: opens the first one that is missing, and looks again", async ({ page }) => {
  await open(page, { permissions: permissions("denied"), recheck: permissions("granted") })
  await expect(root(page).getByText("Not granted")).toHaveCount(2)
  await button(page, "Open System Settings").click()
  expect(await changes(page)).toEqual([{ method: "openPane", id: "screen" }])
  await button(page, "Check again").click()
  await expect(root(page).getByText("Granted", { exact: true })).toHaveCount(2)
})

test("an update that broke a permission offers today's Reset", async ({ page }) => {
  await open(page, {
    prefs: { enabled: true, consentedAt: 1, granted: { helperVersion: "1.0.0", at: 1 } },
    permissions: { ...permissions("denied"), canReset: true },
  })
  await button(page, "Reset and ask again").first().click()
  await expect.poll(() => changes(page)).toEqual([{ method: "reset", id: "screen" }])
})

test("mode, mouse, awake, notifications and retention save their own setting", async ({ page }) => {
  await open(page)
  await button(page, "Alongside me").click()
  await expect
    .poll(async () => (await changes(page)).at(-1))
    .toEqual({ method: "setPrefs", prefs: { mode: "background" } })
  await button(page, "Just take it").click()
  await expect
    .poll(async () => (await changes(page)).at(-1))
    .toEqual({ method: "setPrefs", prefs: { pointer: "take" } })
  for (const [name, pref] of [
    ["Keep the screen awake while it works", "keepAwake"],
    ["Notify me when it starts and finishes", "notify"],
  ] as const) {
    const control = root(page).getByRole("switch", { name })
    const next = !(await control.isChecked())
    await control.click({ force: true })
    await expect.poll(async () => (await changes(page)).at(-1)).toEqual({ method: "setPrefs", prefs: { [pref]: next } })
  }
  await root(page)
    .getByRole("button", { name: /^Keep screenshots for/ })
    .click()
  await page.getByRole("menuitemradio", { name: "1 day" }).click()
  await expect
    .poll(async () => (await changes(page)).at(-1))
    .toEqual({ method: "setPrefs", prefs: { retention: "1d" } })
})

test("the screen is kept from models that may train until the person turns that off", async ({ page }) => {
  await open(page)
  const kept = root(page).getByRole("switch", { name: "Keep my screen from models that may train on it" })
  await expect(kept).toBeChecked()
  await expect(root(page).getByText("Their providers may then keep pictures of your screen")).toBeVisible()
  await kept.click({ force: true })
  await expect(kept).not.toBeChecked()
  await kept.click({ force: true })
  await expect(kept).toBeChecked()
  expect(await changes(page)).toEqual([
    { method: "setPrefs", prefs: { training: true } },
    { method: "setPrefs", prefs: { training: false } },
  ])
})

test("Change records a stop shortcut, Escape cancels only the recorder, a bad chord says why", async ({ page }) => {
  await open(page)
  const recorder = root(page).getByRole("textbox", { name: "Press the new shortcut, or Esc to cancel." })
  await button(page, "Change").click()
  await expect(recorder).toBeFocused()
  await page.keyboard.press("Control+K")
  await expect(root(page).getByRole("alert")).toContainText("Hold at least two modifier keys")
  await page.keyboard.press("Escape")
  await expect(recorder).toHaveCount(0)
  await expect(use(page)).toBeVisible()
  expect(await changes(page)).toEqual([])
  await button(page, "Change").click()
  await expect(recorder).toBeFocused()
  await page.keyboard.press("Control+Shift+K")
  await expect(root(page).getByText("⌃⇧K", { exact: true })).toBeVisible()
  expect(await changes(page)).toEqual([{ method: "setPrefs", prefs: { stopChord: "Control+Shift+K" } }])
})

test("always-allowed apps are removed one by one and all at once", async ({ page }) => {
  await open(page)
  const list = root(page).getByRole("list", { name: "Always-allowed apps" })
  await button(page, "Remove Notes").click()
  await expect(list.getByText("Notes", { exact: true })).toHaveCount(0)
  await button(page, "Remove all").click()
  await expect(list).toHaveCount(0)
  expect(await changes(page)).toEqual([
    { method: "removeAlways", key: "app:macos:com.apple.notes" },
    { method: "removeAllAlways" },
  ])
})

test("built-in blocks are fixed, defaults can be allowed, and an app is blocked and unblocked", async ({ page }) => {
  await open(page)
  // Apps you allowed are on the lists too, so the sentence is about blocked ones only.
  await expect(
    root(page).getByText("Vector Hands never uses a blocked app, and it never types passwords."),
  ).toBeVisible()
  await expect(root(page).getByRole("list", { name: "Built-in blocks" }).getByRole("button")).toHaveCount(0)
  await root(page)
    .getByRole("button", { name: /^Allow / })
    .first()
    .click()
  await expect.poll(async () => (await changes(page)).at(-1)).toMatchObject({ method: "setPrefs" })
  await expect(root(page).getByRole("button", { name: /^Block (?!an app)/ })).toHaveCount(1)
  await button(page, "Block an app…").click()
  const search = root(page).getByRole("searchbox", { name: "Search apps" })
  await expect(search).toBeFocused()
  // Apps are listed before anything is typed; the ones that are blocked already are not.
  await expect(button(page, "Block Music")).toBeVisible()
  await expect(button(page, "Block Mail")).toBeVisible()
  await expect(button(page, "Block Messages")).toHaveCount(0)
  await search.fill("mu")
  await expect(button(page, "Block Mail")).toHaveCount(0)
  await button(page, "Block Music").click()
  await expect(search).toHaveCount(0)
  await expect
    .poll(async () => (await changes(page)).at(-1))
    .toEqual({
      method: "block",
      app: { key: "app:macos:com.apple.music", name: "Music" },
    })
  // The button goes with its row, and the keyboard stays in the section.
  await button(page, "Unblock Messages").press("Enter")
  await expect(page.locator('[data-section="vxs.settings.hands.blocked"] h2')).toBeFocused()
  await expect
    .poll(async () => (await changes(page)).at(-1))
    .toEqual({
      method: "unblock",
      key: "app:macos:com.apple.mobilesms",
    })
})

test("deleting the screenshots asks first", async ({ page }) => {
  await open(page)
  await button(page, "Delete all screenshots").click()
  await button(page, "Cancel").click()
  expect(await changes(page)).toEqual([])
  await button(page, "Delete all screenshots").click()
  await button(page, "Delete").click()
  await expect(root(page).getByRole("status").filter({ hasText: "48" })).toBeVisible()
  expect(await changes(page)).toEqual([{ method: "deleteScreenshots" }])
})

test("what a company sets is shown as its choice and cannot be changed", async ({ page }) => {
  await open(page, {
    prefs: { ...handsFake.prefs, mode: "background", keepAwake: true, retention: "30d" },
    policy: {
      managed: true,
      background: false,
      keepAwake: false,
      maxRetentionDays: 7,
      apps: [
        ["app:macos:com.apple.calculator", "allow"],
        ["app:macos:com.microsoft.excel", "deny"],
      ],
      ignored: ["com.example.tool"],
    },
    locked: ["mode", "keepAwake", "blocked"],
  })
  await expect(button(page, "Alongside me")).toBeDisabled()
  await expect(button(page, "Take the screen")).toHaveAttribute("aria-pressed", "true")
  const awake = root(page).getByRole("switch", { name: "Keep the screen awake while it works" })
  await expect(awake).toBeDisabled()
  await expect(awake).not.toBeChecked()
  const kept = root(page).getByRole("switch", { name: "Keep my screen from models that may train on it" })
  await expect(kept).toBeDisabled()
  await expect(kept).toBeChecked()
  await expect(root(page).getByText("com.apple.calculator")).toBeVisible()
  await expect(root(page).getByText("Rule for com.example.tool ignored: add its Team ID.")).toBeVisible()
  await expect(button(page, "Unblock Messages")).toBeDisabled()
  await expect(button(page, "Block an app…")).toBeDisabled()
  await root(page)
    .getByRole("button", { name: /7 days/ })
    .click()
  await expect(page.getByRole("menuitemradio", { name: "1 day" })).toBeVisible()
  await expect(page.getByRole("menuitemradio", { name: "30 days" })).toHaveCount(0)
})

for (const width of [772, 540]) {
  test(`the page fits in a window of ${width} px`, async ({ page }) => {
    await open(page, {}, { width })
    await button(page, "Change").click()
    await button(page, "Delete all screenshots").click()
    const overflow = await root(page).evaluate((node) => {
      const column = node.querySelector('[data-part="column"]')!.getBoundingClientRect()
      return [...node.querySelectorAll('[data-part="column"] *')]
        .filter((item) => item.getBoundingClientRect().right > column.right + 1)
        .map((item) => `${item.getAttribute("data-part") ?? item.tagName} ${item.textContent?.slice(0, 40)}`)
    })
    expect(overflow).toEqual([])
    await page.screenshot({ path: test.info().outputPath(`hands-${width}.png`) })
  })
}

// Closing the recorder moves the rows under it up, so it must not close between the press and the release.
test("a click while the shortcut is being recorded still does its work", async ({ page }) => {
  await open(page)
  await button(page, "Change").click()
  await expect(root(page).locator("[data-part='recorder']")).toBeFocused()
  const before = (await changes(page)).length
  await root(page).getByRole("button", { name: "Remove Notes" }).click()
  await expect(root(page).locator("[data-part='recorder']")).toHaveCount(0)
  await expect.poll(async () => (await changes(page)).length).toBeGreaterThan(before)
})

test("a press taken over by scrolling still closes the shortcut recorder", async ({ page }) => {
  await open(page)
  await button(page, "Change").click()
  const recorder = root(page).locator("[data-part='recorder']")
  await expect(recorder).toBeFocused()
  await recorder.evaluate((input: HTMLElement) => {
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
    input.blur()
    document.body.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true }))
  })
  await expect(recorder).toHaveCount(0)
})
