// The Signature model picker (U24A, the Models board): what each account sees, that every control does its job by mouse
// and by keyboard, where the focus goes, and that today's picker is what opens with the flag off. The pictures are the
// gate's (signature-states/Models.ts); the list's rules are model-picker/sections.test.ts.
// Run: bunx playwright test e2e/signature/models.spec.ts (CI only).
import { expect, test, type Locator, type Page, type Route } from "@playwright/test"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { installScenario, NOW } from "../tools/signature-scenarios/base"
import models, { type ModelsOptions } from "../tools/signature-scenarios/model-picker"
import { provider, setup } from "../utils/multiagent"
import { SIDEBAR_KEY } from "../tools/signature-states/types"
import { seedSignature } from "./flag"

type Seed = {
  on?: boolean
  width?: number
  height?: number
  sidebar?: number
  route?: "session" | "new-session"
  /** The primary agents, shown in the message box as Settings can have them. */
  agents?: unknown[]
  /** What is left of this month's Codium, from 0 to 1. */
  left?: number
  /** Right before the page is opened, for routes that must win over the scenario's. */
  before?: () => Promise<void>
}

async function open(page: Page, options: ModelsOptions = {}, seed: Seed = {}) {
  const base = models(options)
  const scenario = seed.agents ? { ...base, mock: { ...base.mock, agents: seed.agents } } : base
  await page.setViewportSize({ width: seed.width ?? 1520, height: seed.height ?? 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await page.clock.setFixedTime(new Date(NOW))
  await installScenario(page, scenario, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  const sidebar = seed.sidebar && {
    [SIDEBAR_KEY]: JSON.stringify({ ...JSON.parse(scenario.storage[SIDEBAR_KEY] ?? "{}"), width: seed.sidebar }),
  }
  await seedSignature(page, {
    on: seed.on,
    settings: seed.agents && { general: { showCustomAgents: true } },
    storage: {
      ...scenario.storage,
      ...sidebar,
      ...(seed.left === undefined
        ? {}
        : { "vector.signature.fake.codium.v1": `${seed.left} ${Date.parse("2027-12-01T12:00:00.000Z")}` }),
    },
  })
  await seed.before?.()
  await page.goto(scenario.paths[seed.route ?? "session"])
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const editorOf = (page: Page) => page.locator('[data-component="prompt-input"]')
const chipOf = (page: Page) => page.locator('[data-chip="model"]')
const pickerOf = (page: Page) => page.getByRole("dialog", { name: "Choose model", exact: true })
const searchOf = (picker: Locator) => picker.getByRole("textbox", { name: "Search models" })
const headOf = (picker: Locator, id: string) => picker.locator(`[data-slot="head"][data-group="${id}"]`)
const lines = (picker: Locator) =>
  picker
    .locator('[data-slot="list"] :is([data-slot="caption"], [data-slot="head"], [data-slot="row"], [data-slot="more"])')
    .evaluateAll((all) => all.map((row) => (row.querySelector('[data-slot="name"]') ?? row).textContent!.trim()))
/** Waits until the picker has finished opening: its rows stand somewhere else while it grows. */
const settled = (picker: Locator) =>
  picker.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((item) => item.finished)))
/** The highlighted row, read the way a screen reader does: through the search's aria-activedescendant. */
const active = (picker: Locator) =>
  searchOf(picker).evaluate((input) =>
    document.getElementById(input.getAttribute("aria-activedescendant") ?? "")?.getAttribute("data-option-key"),
  )

/** A web build has no billing window: the plans are a page of the site, answered here so no real host is asked. */
async function expectPlans(page: Page, press: () => Promise<void>) {
  await page
    .context()
    .route(ModelPlanStatus.MANAGE_URL, (route) => route.fulfill({ contentType: "text/html", body: "Plans" }))
  const popup = page.waitForEvent("popup")
  await press()
  const plans = await popup
  await plans.waitForURL(ModelPlanStatus.MANAGE_URL)
  await plans.close()
  await expect(pickerOf(page)).toHaveCount(0)
}

async function openPicker(page: Page) {
  await chipOf(page).click()
  const picker = pickerOf(page)
  await expect(picker).toBeVisible()
  await expect(searchOf(picker)).toBeFocused()
  return picker
}

test("flag on: the picker lists the current model, the last used and Codium, with the plan's share left", async ({
  page,
}) => {
  await open(page)
  const picker = await openPicker(page)
  expect(await lines(picker)).toEqual([
    "Current",
    "Codium Auto",
    "Recently used",
    "Claude Sonnet 5.5",
    "GPT-6.1 Sol High",
    "coder-medium",
    "Vector Codium",
    "Codium Auto",
    "DeepSeek V4.1 Flash 1017",
    "Claude Haiku 5.5",
    "GPT-6 Luna",
    "GPT-6.1 Sol High",
    "Kimi K3.1 Pro",
    "Gemini 4 Argon",
    "Claude Sonnet 5.5",
    "GPT-6.1 Sol Deep",
    "Show 5 more",
    "Claude Opus 5.5",
    "GPT-6.1 Sol Deepest",
    "Free models inside of Vector",
    "Your API key",
    "Custom provider",
    "Vector Local",
  ])
  const codium = headOf(picker, "codium")
  await expect(codium).toContainText("Codium Max · 64% left")
  await expect(codium).toHaveAccessibleName("Vector Codium, Codium Max, 64% of this month left")
  // Codium is a share of the month: no price and no token count anywhere in the picker.
  await expect(picker).not.toContainText(/\$|token/i)
  const said = await picker
    .locator("[title], [aria-label]")
    .evaluateAll((all) =>
      all.flatMap((node) => [node.getAttribute("title") ?? "", node.getAttribute("aria-label") ?? ""]),
    )
  expect(said.filter((text) => /\$|token/i.test(text))).toEqual([])
  expect(said.some((text) => text.split("\n").includes("200k context"))).toBe(true)

  // It stands over the chip's left edge, above the box, as wide as the board draws it.
  const at = await picker.evaluate((el) => el.getBoundingClientRect().toJSON())
  const chip = await chipOf(page).evaluate((el) => el.getBoundingClientRect().toJSON())
  const box = await page.locator('[data-vxs-composer="box"]').evaluate((el) => el.getBoundingClientRect().toJSON())
  expect(at.width).toBe(360)
  expect(at.height).toBe(520)
  expect(Math.abs(at.left - chip.left)).toBeLessThan(0.1)
  expect(Math.round(box.top - at.bottom)).toBe(8)
  // Nothing in it is drawn with the old sheets' geometricPrecision (a pixel higher than the board).
  const rendering = await picker.evaluate(
    (el) => [el, ...el.querySelectorAll("*")].filter((node) => getComputedStyle(node).textRendering !== "auto").length,
  )
  expect(rendering).toBe(0)
})

test("flag on: a click picks the model, closes the picker and hands the focus to the message box", async ({ page }) => {
  await open(page)
  const picker = await openPicker(page)
  await picker.locator('[data-option-key="vector-plan:claude-haiku-5-5"]').click()
  await expect(picker).toHaveCount(0)
  await expect(chipOf(page)).toContainText("Claude Haiku 5.5")
  await expect(editorOf(page)).toBeFocused()

  // The choice is current now, and the one before it was the last used.
  await openPicker(page)
  const rows = await lines(picker)
  expect(rows.slice(0, 4)).toEqual(["Current", "Claude Haiku 5.5", "Recently used", "Codium Auto"])
  const row = picker.locator('[data-option-key="vector-plan:claude-haiku-5-5"]')
  await expect(row).toHaveAttribute("aria-pressed", "true")
  await expect(row).toHaveAccessibleName(/current model$/)
})

test("flag on: a key pressed right after the one that opened the picker is the search's already", async ({ page }) => {
  await open(page)
  const picker = pickerOf(page)
  await chipOf(page).focus()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("ArrowDown")
  await expect.poll(() => active(picker)).toBe("recent:vector-plan:claude-sonnet-5-5")
  await page.keyboard.press("Escape")
  await expect(editorOf(page)).toBeFocused()

  await chipOf(page).focus()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("g")
  await expect(searchOf(picker)).toHaveValue("g")
})

test("flag on: the arrow keys go through sections, rows, Show more and the footer; Enter does what a click does", async ({
  page,
}) => {
  await open(page)
  const chip = chipOf(page)
  await chip.focus()
  await page.keyboard.press("ArrowDown")
  const picker = pickerOf(page)
  await expect(searchOf(picker)).toBeFocused()
  // At rest the current model's row is the one Enter would take, and nothing is highlighted yet.
  expect(await active(picker)).toBe("current:vector-plan:vector/codium-auto")
  await expect(picker.locator('[data-slot="picker"]')).toHaveAttribute("data-nav", "rest")

  await page.keyboard.press("ArrowUp")
  expect(await active(picker)).toBe("action:manage-models")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("ArrowDown")
  expect(await active(picker)).toBe("recent:vector-plan:claude-sonnet-5-5")
  await expect(picker.locator('[data-slot="picker"]')).toHaveAttribute("data-nav", "key")

  // Closing and opening a section with the keys keeps the highlight on its header.
  for (const _ of [1, 2, 3]) await page.keyboard.press("ArrowDown")
  expect(await active(picker)).toBe("section:codium")
  await page.keyboard.press("Enter")
  await expect(headOf(picker, "codium")).toHaveAttribute("aria-expanded", "false")
  expect(await active(picker)).toBe("section:codium")
  await page.keyboard.press("ArrowDown")
  expect(await active(picker)).toBe("section:free")
  await page.keyboard.press("Enter")
  await expect(headOf(picker, "free")).toHaveAttribute("aria-expanded", "true")

  // The highlighted row is always in view.
  for (const _ of [1, 2, 3, 4, 5]) await page.keyboard.press("ArrowDown")
  expect(await active(picker)).toBe("more:free")
  await expect(picker.locator('[data-option-key="more:free"]')).toBeInViewport({ ratio: 1 })
  await page.keyboard.press("Enter")
  await expect(picker.locator('[data-option-key="more:free"]')).toHaveText("Show fewer")
  await page.keyboard.press("ArrowUp")
  await page.keyboard.press("Enter")
  await expect(picker).toHaveCount(0)
  await expect(editorOf(page)).toBeFocused()
  await expect(chip).not.toContainText("Codium Auto")
})

test("flag on: after a press on a caption the keys still drive the picker", async ({ page }) => {
  await open(page)
  const picker = await openPicker(page)
  const caption = picker.locator('[data-slot="caption"]').first()
  await caption.click()
  await expect(searchOf(picker)).not.toBeFocused()
  const before = await active(picker)
  await page.keyboard.press("ArrowDown")
  expect(await active(picker)).not.toBe(before)
  await expect(searchOf(picker)).toBeFocused()
  // Enter works from the search alone, so nothing is highlighted while the focus is elsewhere.
  const list = picker.locator('[data-slot="picker"]')
  await expect(list).toHaveAttribute("data-nav", "key")
  await caption.click()
  await expect(list).toHaveAttribute("data-nav", "rest")
  await searchOf(picker).focus()
  await expect(list).toHaveAttribute("data-nav", "key")
  await caption.click()
  await page.keyboard.type("luna")
  await expect(searchOf(picker)).toHaveValue("luna")
  await picker.locator('[data-slot="caption"]').first().click()
  await page.keyboard.press("Backspace")
  await expect(searchOf(picker)).toHaveValue("lun")
  await caption.click()
  await page.keyboard.press("Escape")
  await expect(picker).toHaveCount(0)
  await expect(page.locator('[data-component="prompt-input"]')).toBeFocused()
})

test("flag on: a press right after the picker opened keeps the focus where it went", async ({ page }) => {
  await open(page)
  const picker = pickerOf(page)
  // Open, then the press, before any timer runs: a busy browser takes the person's press first too.
  const seen = await chipOf(page).evaluate(async (chip: HTMLElement) => {
    chip.click()
    const surface = document.querySelector<HTMLElement>('[data-vxs-picker="popover"]')!
    const search = surface.querySelector("input")!
    const first = document.activeElement === search
    surface.focus()
    await new Promise((resolve) => setTimeout(resolve, 200))
    return { first, later: document.activeElement === search }
  })
  expect(seen).toEqual({ first: true, later: false })
  await expect(picker).toBeFocused()
  await page.keyboard.type("luna")
  await expect(searchOf(picker)).toHaveValue("luna")
})

test("flag on: sections open and close by click, and stay as they were left", async ({ page }) => {
  await open(page)
  const picker = await openPicker(page)
  const key = headOf(picker, "key")
  await expect(key).toHaveAttribute("aria-expanded", "false")
  await expect(key).toHaveAccessibleName("Your API key, 12 models")
  await key.click()
  await expect(key).toHaveAttribute("aria-expanded", "true")
  // Five of the twelve, then the rest behind one button.
  const mine = picker.locator('[data-option-key^="anthropic:"]')
  await expect(mine).toHaveCount(5)
  await picker.getByRole("button", { name: "Show 7 more" }).click()
  await expect(mine).toHaveCount(12)
  await picker.getByRole("button", { name: "Show fewer" }).click()
  await expect(mine).toHaveCount(5)
  await headOf(picker, "codium").click()
  await page.keyboard.press("Escape")
  await expect(picker).toHaveCount(0)

  await openPicker(page)
  await expect(headOf(picker, "key")).toHaveAttribute("aria-expanded", "true")
  await expect(headOf(picker, "codium")).toHaveAttribute("aria-expanded", "false")
})

test("flag on: a click right after Escape opens the picker again, and it stays", async ({ page }) => {
  await open(page)
  const picker = await openPicker(page)
  await settled(picker)
  // Before the next frame, in which Escape gives the focus to the message box. A slow computer takes long to draw it.
  await page.evaluate(() => {
    const seen = new MutationObserver(() => {
      if (document.querySelector('[data-vxs-picker="popover"]')) return
      seen.disconnect()
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-chip="model"]')!.click())
    })
    seen.observe(document.body, { childList: true, subtree: true })
  })
  await page.keyboard.press("Escape")
  await expect(searchOf(picker)).toBeFocused()
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  await expect(searchOf(picker)).toBeFocused()
})

test("flag on: the search finds a model by the name its row shows, here and in Manage models", async ({ page }) => {
  // The provider calls it "Free Models Router".
  await open(page, { account: "free" })
  const picker = await openPicker(page)
  await searchOf(picker).fill("Auto")
  await expect(picker.locator('[data-slot="row"]')).toHaveText(/^Auto \(free\)/)
  await searchOf(picker).fill("")
  await picker.locator('[data-option-key="action:manage-models"]').click()
  const manage = page.getByRole("dialog", { name: "Manage models", exact: true })
  await searchOf(manage).fill("Auto")
  await expect(manage.getByRole("switch", { name: "Show Auto (free) in the model picker" })).toBeVisible()
})

test("flag on: closed by the mouse the picker leaves no focus ring on its chip, closed by a key it does", async ({
  page,
}) => {
  await open(page)
  await editorOf(page).click()
  await page.keyboard.type("Hi")
  const picker = await openPicker(page)
  await chipOf(page).click()
  await expect(picker).toHaveCount(0)
  await expect(chipOf(page)).toBeFocused()
  const ring = () => chipOf(page).evaluate((el) => el.matches(":focus-visible"))
  expect(await ring()).toBe(false)
  await page.keyboard.press("Enter")
  await expect(searchOf(picker)).toBeFocused()
  await chipOf(page).press("Enter")
  await expect(picker).toHaveCount(0)
  await expect(chipOf(page)).toBeFocused()
  expect(await ring()).toBe(true)
})

// Escape gives the focus back to the message box a few frames later, which must not shut a picker opened by then.
for (const frames of [0, 1, 2])
  test(`flag on: the picker opened again ${frames} frames after it left stays open`, async ({ page }) => {
    await open(page)
    await openPicker(page)
    await page.evaluate((frames) => {
      const later = (left: number) => {
        if (left) return requestAnimationFrame(() => later(left - 1))
        document.querySelector<HTMLElement>('[data-chip="model"]')!.click()
      }
      const seen = new MutationObserver(() => {
        if (document.querySelector('[data-vxs-picker="popover"]')) return
        seen.disconnect()
        later(frames)
      })
      seen.observe(document.body, { childList: true, subtree: true })
    }, frames)
    await page.keyboard.press("Escape")
    // Longer than the closing takes to hand the focus back.
    await page.waitForTimeout(500)
    await expect(pickerOf(page)).toBeVisible()
    await expect(searchOf(pickerOf(page))).toBeFocused()
  })

test("flag on: a second Enter on a model, while the picker fades out, still chooses it and opens nothing", async ({
  page,
}) => {
  await open(page)
  await page.emulateMedia({ reducedMotion: "no-preference", colorScheme: "dark" })
  await openPicker(page)
  // The picker stays drawn on its way out until it is let go, as on a slow computer.
  await page.addStyleTag({ content: "[data-vxs-picker][data-closed] { animation-play-state: paused !important }" })
  await page.keyboard.type("haiku")
  await page.keyboard.press("Enter")
  const leaving = page.locator("[data-vxs-picker][data-closed]")
  await expect(leaving).toBeAttached()
  await page.keyboard.press("Enter")
  await page.waitForTimeout(300)
  await expect(page.locator("[data-vxs-picker]:not([data-closed])")).toHaveCount(0)
  await leaving.evaluate((element) => element.getAnimations().forEach((animation) => animation.finish()))
  await expect(chipOf(page)).toContainText("Haiku")
  await expect(pickerOf(page)).toHaveCount(0)
  await expect(editorOf(page)).toBeFocused()
  // Once it has gone, the chip opens it again.
  await openPicker(page)
})

test("flag on: a double click on a section never chooses the model that comes under the pointer", async ({ page }) => {
  await open(page)
  const picker = await openPicker(page)
  const chip = page.locator('[data-action="prompt-model"]').filter({ visible: true }).first()
  const name = (await chip.textContent()) ?? ""
  await headOf(picker, "codium").click()
  await settled(picker)
  const head = await headOf(picker, "key").boundingBox()
  if (!head) throw new Error("the section is not on screen")
  const point = { x: Math.round(head.x + 80), y: Math.round(head.y + head.height / 2) }
  await page.mouse.click(point.x, point.y)
  // The popover has grown and a model stands where the header was.
  await expect
    .poll(() =>
      page.evaluate(
        (at) => document.elementFromPoint(at.x, at.y)?.closest('[data-slot="row"]')?.getAttribute("data-option-key"),
        point,
      ),
    )
    .toMatch(/^anthropic:/)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
  await expect(picker).toBeVisible()
  await expect(headOf(picker, "key")).toHaveAttribute("aria-expanded", "true")
  await expect(chip).toHaveText(name)
  // A click of its own chooses it.
  await page.mouse.click(point.x, point.y)
  await expect(picker).toHaveCount(0)
  await expect(chip).not.toHaveText(name)
})

test("flag on: the search finds a model in every section, Enter takes the first, and it can be cleared", async ({
  page,
}) => {
  await open(page)
  const picker = await openPicker(page)
  const search = searchOf(picker)
  await search.fill("sonnet")
  expect(await lines(picker)).toEqual(["Vector Codium", "Claude Sonnet 5.5", "Your API key", "Claude Sonnet 5.5"])
  // The row Enter takes is the highlighted one.
  await expect(picker.locator('[data-slot="picker"]')).toHaveAttribute("data-nav", "key")
  expect(await active(picker)).toBe("vector-plan:claude-sonnet-5-5")
  await search.fill("zzzz")
  await expect(picker.locator('[data-slot="empty"]')).toHaveText("No model results")
  // Nothing is highlighted, so Enter does not leave for "Connect a provider…"; the arrow keys still go there.
  await expect(picker.locator("[data-active]")).toHaveCount(0)
  await page.keyboard.press("Enter")
  await expect(search).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(picker.locator("[data-active]")).toHaveText("Connect a provider…")
  // The clear button takes the shortcut's place while something is typed.
  await picker.getByRole("button", { name: "Clear search" }).click()
  await expect(search).toHaveValue("")
  await expect(search).toBeFocused()
  await expect(headOf(picker, "codium")).toBeVisible()
  // A model kept behind Show more, and one the plan does not include, are found by name.
  await search.fill("argon long")
  expect(await lines(picker)).toEqual(["Vector Codium", "Gemini 4 Argon Long"])
  await search.fill("coder-small")
  await page.keyboard.press("Enter")
  await expect(picker).toHaveCount(0)
  await expect(chipOf(page)).toContainText("coder-small")
})

test("flag on: a model above the plan offers the upgrade and never becomes the current one", async ({ page }) => {
  await open(page)
  const picker = await openPicker(page)
  const row = picker.locator('[data-option-key="vector-plan:claude-opus-5-5"]')
  await row.scrollIntoViewIfNeeded()
  await expect(row).toHaveAccessibleName("Claude Opus 5.5, in Codium Ultra, not in your plan, 200k context")
  const upgrade = picker.getByRole("button", { name: "Upgrade to Codium Ultra to use Claude Opus 5.5" })
  await expect(upgrade).toHaveCSS("opacity", "0")
  // The check is only for the current model.
  await expect(picker.locator('[data-slot="check"]:visible')).toHaveCount(2)
  await expect(row.locator('[data-slot="check"]')).toBeHidden()
  await row.hover()
  await expect(upgrade).toHaveCSS("opacity", "1")
  await expectPlans(page, () => upgrade.click())
  await expect(chipOf(page)).toBeFocused()
  await expect(chipOf(page)).toContainText("Codium Auto")

  await openPicker(page)
  await searchOf(picker).fill("opus")
  await expectPlans(page, () => page.keyboard.press("Enter"))
  await expect(chipOf(page)).toContainText("Codium Auto")
})

test("flag on: Tab reaches the buttons under the list, and both open what they say", async ({ page }) => {
  await open(page)
  const picker = await openPicker(page)
  // The rows are the arrow keys' and the list itself is no stop, so the first one is the button beside a row.
  await page.keyboard.press("Tab")
  await expect(picker.getByRole("button", { name: "Upgrade to Codium Ultra to use Claude Opus 5.5" })).toBeFocused()
  await headOf(picker, "codium").click()
  for (const group of ["free", "key", "custom"]) await headOf(picker, group).click()
  expect(await picker.locator('[data-slot="list"]').evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  await searchOf(picker).focus()
  await page.keyboard.press("Tab")
  const connect = picker.getByRole("button", { name: "Connect a provider…" })
  await expect(connect).toBeFocused()
  await page.keyboard.press("Tab")
  const manage = picker.getByRole("button", { name: "Manage models…" })
  await expect(manage).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(picker).toHaveCount(0)
  const dialog = page.getByRole("dialog")
  await expect(dialog).toContainText("Manage models")
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)

  await openPicker(page)
  await connect.click()
  await expect(picker).toHaveCount(0)
  await expect(page.getByRole("dialog")).toContainText(/connect/i)
})

test("flag on: signed in without a plan, See plans stands for Codium and free models say what they do", async ({
  page,
}) => {
  await open(page, { account: "free", limit: true })
  const picker = await openPicker(page)
  await expect(headOf(picker, "codium")).toHaveCount(0)
  await expect(picker.getByText("Vector Codium · not on a plan")).toBeVisible()
  const free = headOf(picker, "free")
  await expect(free).toHaveAttribute("aria-expanded", "true")
  await expect(picker.getByRole("status")).toHaveText(
    "Today’s free limit is used. Pick a model from another provider, or add your own key.",
  )
  const auto = picker.locator('[data-place="group"]').first()
  await expect(auto).toContainText("Auto (free)")
  await expect(auto).toContainText("May train on your prompts")
  await expect(auto).toContainText("Sends each request to a free model Vector picks")
  // Every model that may train says so, and none that does not.
  await picker.getByRole("button", { name: "Show 2 more" }).click()
  await expect(picker.locator('[data-place="group"]')).toHaveCount(6)
  await expect(picker.locator('[data-place="group"] [data-tone="needs"]')).toHaveCount(3)
  // Its name keeps the room the tag leaves: such a row says its size in its title and to a screen reader only.
  const tagged = picker.getByRole("button", { name: /^Juniper Large, .*128k context/ })
  await expect(tagged).toHaveAttribute("title", /128k context/)
  await expect(tagged.locator('[data-slot="context"]')).toHaveCount(0)
  await expect(picker.getByRole("button", { name: /^Harbor Code/ }).locator('[data-slot="context"]')).toHaveText("256k")
  await expect(page.locator('[data-component="free-model-training-notice"]')).toHaveText("May train on your prompts")

  await expectPlans(page, () => picker.getByRole("button", { name: "See Codium plans" }).click())
})

test("flag on: signed out, Sign in starts the sign-in by mouse and by keyboard, and says so when it can't", async ({
  page,
}) => {
  // The desktop's account bridge, which a web build does not have: the first sign-in can't start, the second can.
  await page.addInitScript(() => {
    const bridge = { starts: 0 }
    const signedOut = { authenticated: false, pending: false }
    const account = {
      status: async () => signedOut,
      start: async () => {
        bridge.starts++
        if (bridge.starts === 1) throw new Error("The browser did not open.")
        return { ...signedOut, pending: true }
      },
      onChange: () => () => undefined,
    }
    Object.assign(window, { bridge })
    Object.defineProperty(Object.prototype, "vectorAccount", {
      configurable: true,
      get() {
        return this && this.platform === "web" && typeof this.openLink === "function" ? account : undefined
      },
      set(value) {
        Object.defineProperty(this, "vectorAccount", { configurable: true, enumerable: true, writable: true, value })
      },
    })
  })
  await open(page, { account: "keys" })
  const starts = () => page.evaluate(() => (window as unknown as { bridge: { starts: number } }).bridge.starts)
  const picker = await openPicker(page)
  const signIn = picker.getByRole("button", { name: "Sign in to Vector", exact: true })
  await expect(picker).toContainText("Sign in to Vector to use free models.")
  await signIn.click()
  await expect(picker).toHaveCount(0)
  await expect(page.getByText("Couldn’t start signing in", { exact: true })).toBeVisible()
  expect(await starts()).toBe(1)

  await openPicker(page)
  await expect(async () => {
    await page.keyboard.press("ArrowUp")
    expect(await active(picker)).toBe("action:sign-in")
  }).toPass({ intervals: [20] })
  await page.keyboard.press("Enter")
  await expect(picker).toHaveCount(0)
  await expect.poll(starts).toBe(2)
})

test("flag on: a limit that has been reset is not shown", async ({ page }) => {
  await open(page, { account: "free" })
  const picker = await openPicker(page)
  await expect(headOf(picker, "free")).toHaveAttribute("aria-expanded", "true")
  await expect(picker.getByRole("status")).toHaveCount(0)
})

test("flag on: on Vector Local the hosted models are left, and Why says what is off", async ({ page }) => {
  await open(page, { local: true })
  const picker = await openPicker(page)
  expect(await lines(picker)).toEqual([
    "Current",
    "coder-medium",
    "Vector Local",
    "coder-large",
    "coder-medium",
    "coder-small",
    "Off in Vector Local (3)",
  ])
  await expect(headOf(picker, "off")).toHaveAccessibleName(/refused while Vector Local is on$/)
  const why = picker.getByRole("button", { name: "Why is Vector Codium off" })
  await expect(why).toHaveAttribute("aria-expanded", "false")
  await why.click()
  await expect(why).toHaveAttribute("aria-expanded", "true")
  await expect(picker).toContainText("Your plan and this month’s usage are unchanged.")
  await why.click()
  await expect(picker).not.toContainText("Your plan and this month’s usage are unchanged.")
  await expect(picker).toBeVisible()
  await headOf(picker, "off").click()
  await expect(why).toHaveCount(0)
})

test("flag on: with zero data retention on, the models it refuses are a closed group, and an agreement can be added", async ({
  page,
}) => {
  await open(page, {
    zdr: [
      {
        providerID: "vector",
        modelID: "openrouter/free",
        name: "Auto (free)",
        status: "not-available",
        refusal: "free-model",
      },
      {
        providerID: "anthropic",
        modelID: "claude-sonnet-5-5",
        name: "Claude Sonnet 5.5",
        status: "needs-agreement",
        refusal: "unattested-provider",
      },
      { providerID: "vector-plan", modelID: "claude-haiku-5-5", name: "Claude Haiku 5.5", status: "ready" },
    ],
  })
  const picker = await openPicker(page)
  const head = headOf(picker, "zdr")
  await expect(head).toHaveAccessibleName("Not zero data retention (2)")
  await expect(head).toHaveAttribute("aria-expanded", "false")
  const refused = picker.locator('[data-slot="row"][data-off]')
  await expect(refused).toHaveCount(0)
  // By keyboard: up from the first row goes round to the footer's two rows and then to it, and Enter opens it.
  for (const key of ["ArrowUp", "ArrowUp", "ArrowUp"]) await page.keyboard.press(key)
  expect(await active(picker)).toBe("section:zdr")
  await page.keyboard.press("Enter")
  await expect(refused).toHaveCount(2)
  // One nothing can be done about can be read, and does nothing.
  await expect(refused.nth(0)).toHaveAttribute("aria-disabled", "true")
  await page.keyboard.press("ArrowDown")
  expect(await active(picker)).toBe("zdr:vector/openrouter/free")
  await page.keyboard.press("Enter")
  await refused.nth(0).click({ force: true })
  await expect(picker).toBeVisible()
  await expect(page.getByRole("dialog")).toHaveCount(1)
  await page.keyboard.press("ArrowDown")
  expect(await active(picker)).toBe("zdr:anthropic/claude-sonnet-5-5")
  await page.keyboard.press("Enter")
  const agreement = page.getByRole("dialog", { name: "Add your agreement with Anthropic" })
  await expect(agreement).toContainText("Who processes the data")
  await expect(picker).toHaveCount(0)
})

/** What the engine says of these two, whether zero data retention is on or off. */
const DECIDED: ModelsOptions["zdr"] = [
  {
    providerID: "anthropic",
    modelID: "claude-sonnet-5-5",
    name: "Claude Sonnet 5.5",
    status: "needs-agreement",
    refusal: "unattested-provider",
  },
  { providerID: "gpu-box", modelID: "coder-medium", name: "coder-medium", status: "ready" },
]

for (const started of [true, false]) {
  const name = started
    ? "a chat that began under zero data retention is offered no model it may not use once that is off, and is told why"
    : "a chat that began without zero data retention is offered every model"
  test(`flag on: ${name}`, async ({ page }) => {
    // Its last model is the refused one.
    await open(page, { account: "keys", zdr: DECIDED, zdrOff: true, zdrStarted: started })
    const picker = await openPicker(page)
    const refused = picker.locator('[data-slot="row"]:not([data-off])').filter({ hasText: "Claude Sonnet 5.5" })
    const allowed = picker.locator('[data-slot="row"]:not([data-off])').filter({ hasText: "coder-medium" })
    if (!started) {
      await expect(refused).not.toHaveCount(0)
      await expect(headOf(picker, "zdr")).toHaveCount(0)
      return
    }
    const head = headOf(picker, "zdr")
    await expect(head).toHaveAccessibleName("Not zero data retention (1)")
    await expect(refused).toHaveCount(0)
    await searchOf(picker).fill("coder")
    await expect(allowed).toHaveCount(1)
    await searchOf(picker).fill("")
    await head.click()
    const row = picker.locator('[data-slot="row"][data-off]')
    await expect(row).toContainText("Claude Sonnet 5.5")
    await expect(row).toContainText("Needs your agreement")
  })
}

test("flag on: opening the picker does not wait for the engine, and the chat behind it stays", async ({ page }) => {
  await open(page, { zdr: [] })
  await chipOf(page).waitFor()
  // From here on the engine answers late, as it does while it works.
  await page.route(/\/zdr(?:\?|$)/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    await route.fallback()
  })
  const gone = await page.evaluateHandle(() => {
    const editor = document.querySelector('[data-component="prompt-input"]')!
    const seen = { times: 0 }
    new MutationObserver(() => {
      if (!editor.isConnected) seen.times += 1
    }).observe(document.body, { childList: true, subtree: true })
    return seen
  })
  for (const _ of [1, 2]) {
    const picker = await openPicker(page)
    await expect(headOf(picker, "codium")).toBeVisible({ timeout: 1_000 })
    const at = await picker.evaluate((el) => el.getBoundingClientRect().toJSON())
    const box = await page.locator('[data-vxs-composer="box"]').evaluate((el) => el.getBoundingClientRect().toJSON())
    expect(Math.round(box.top - at.bottom)).toBe(8)
    await page.keyboard.press("Escape")
    await expect(picker).toHaveCount(0)
  }
  expect(await gone.jsonValue()).toEqual({ times: 0 })
})

test("flag on: a chat in another repository keeps the message box while the engine is slow", async ({ page }) => {
  await open(page, { zdr: [] })
  await chipOf(page).waitFor()
  await page.route(/\/zdr(?:\?|$)/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    await route.fallback()
  })
  const gone = await page.evaluateHandle(() => {
    const seen = { ms: 0, last: 0 }
    const look = (now: number) => {
      if (!document.querySelector('[data-component="prompt-input"]')) seen.ms += now - (seen.last || now)
      seen.last = now
      requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
    return seen
  })
  const before = page.url()
  await page.getByText("Fix Codium P8 CI").first().click()
  await expect(page).not.toHaveURL(before)
  // While the message box changes chats there is no chip for a moment, and the shortcut opens the picker as a window.
  await expect(page.locator('[data-chip="project"]')).toHaveText("vector-codium")
  // The shortcut opens the picker at the chip that is on the page, not at one that never got there.
  await page.keyboard.press("Meta+'")
  const picker = pickerOf(page)
  await expect(picker).toBeVisible()
  await expect(searchOf(picker)).toBeFocused()
  const at = await picker.evaluate((el) => el.getBoundingClientRect().toJSON())
  const box = await page.locator('[data-vxs-composer="box"]').evaluate((el) => el.getBoundingClientRect().toJSON())
  expect(Math.round(box.top - at.bottom)).toBe(8)
  await expect(chipOf(page)).toHaveAttribute("aria-expanded", "true")
  expect((await gone.jsonValue()).ms).toBeLessThan(500)
})

test("flag on: Enter never takes a model the pointer has left", async ({ page }) => {
  await open(page)
  const picker = await openPicker(page)
  const row = picker.locator('[data-option-key="vector-plan:gpt-6-luna"]')
  await settled(picker)
  const at = (await row.boundingBox())!
  await page.mouse.move(at.x + 40, at.y + 10)
  await page.mouse.move(at.x + 44, at.y + 12)
  expect(await active(picker)).toBe("vector-plan:gpt-6-luna")
  await page.mouse.move(at.x - 200, at.y + 12, { steps: 3 })
  await expect(picker.locator('[data-slot="picker"]')).toHaveAttribute("data-nav", "rest")
  await page.keyboard.press("Enter")
  await expect(picker).toHaveCount(0)
  await expect(chipOf(page)).toContainText("Codium Auto")

  // In a search the first match is highlighted again, and Enter takes that one.
  await openPicker(page)
  await searchOf(picker).fill("sonnet")
  await expect(picker.locator('[data-slot="row"]')).toHaveCount(2)
  await settled(picker)
  await picker.locator('[data-slot="row"]').nth(1).hover()
  const second = (await picker.locator('[data-slot="row"]').nth(1).boundingBox())!
  await page.mouse.move(second.x + 44, second.y + 12)
  expect(await active(picker)).toBe("anthropic:claude-sonnet-5-5")
  await page.mouse.move(second.x - 200, second.y + 12, { steps: 3 })
  await expect(picker.locator('[data-slot="picker"]')).toHaveAttribute("data-nav", "key")
  expect(await active(picker)).toBe("vector-plan:claude-sonnet-5-5")
  // A row the arrow keys reached stays when the pointer only passes by.
  await page.keyboard.press("ArrowDown")
  await page.mouse.move(second.x - 260, second.y + 12, { steps: 3 })
  const caption = (await searchOf(picker).boundingBox())!
  await page.mouse.move(caption.x + 60, caption.y + 10, { steps: 3 })
  expect(await active(picker)).toBe("anthropic:claude-sonnet-5-5")
})

test("flag on: the agent launcher's list opens over it, also with something off in Vector Local", async ({ page }) => {
  await page.addInitScript(() => {
    const agent = {
      id: "claude-code",
      name: "Claude Code",
      cli: "claude",
      tier: "chat",
      state: "ready",
      installed: true,
      signedIn: true,
    }
    Object.defineProperty(window, "api", {
      configurable: true,
      value: {
        parallelWorkspaces: { list: async () => [] },
        externalAgents: {
          detect: async () => [agent],
          commands: async (id: string) => ({ id, platform: "darwin", docsUrl: "https://example.invalid", install: [] }),
          models: async (id: string) => ({ id, source: "catalog", models: [] }),
        },
      },
    })
  })
  await open(page, { local: true })
  await chipOf(page).waitFor()
  // What the message box sends when it offers to split the work.
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent("vector:delegate-parallel", { detail: { missions: ["Tidy the search"] } })),
  )
  const launcher = page.getByRole("dialog", { name: "New isolated agent" })
  await launcher.locator("[data-vector-host-locally-tile]").click()
  // The agent that is ready here is the one chosen, with its own models beside its name.
  await expect(launcher.getByRole("radio", { name: /^Claude Code/ })).toBeChecked()
  await launcher.getByRole("button", { name: "Claude Code model: Agent default", exact: true }).click()
  const picker = pickerOf(page)
  await expect(headOf(picker, "off")).toBeVisible()
  const covered = await picker.evaluate((el) => {
    const at = el.getBoundingClientRect()
    return !el.contains(document.elementFromPoint(at.x + at.width / 2, at.y + 20))
  })
  expect(covered).toBe(false)
  // The agent's own models, always open, with nothing to connect; a pick goes back to the launcher.
  await expect(picker.getByRole("button", { name: "Manage models…" })).toHaveCount(0)
  await picker.locator('[data-slot="row"]', { hasText: "Opus (latest)" }).click()
  await expect(picker).toHaveCount(0)
  await expect(launcher.getByRole("button", { name: "Claude Code model: Opus (latest)", exact: true })).toBeVisible()
})

test("flag on: Escape closes the picker first, and the shortcut opens it", async ({ page }) => {
  await open(page)
  const picker = await openPicker(page)
  await page.keyboard.press("Escape")
  await expect(picker).toHaveCount(0)
  await expect(editorOf(page)).toBeFocused()
  await page.keyboard.press("Meta+'")
  await expect(picker).toBeVisible()
  await expect(searchOf(picker)).toBeFocused()
})

test("flag on: an Escape that drops a word an input method is still writing leaves the picker open", async ({
  page,
}) => {
  await open(page)
  const picker = await openPicker(page)
  await searchOf(picker).dispatchEvent("keydown", { key: "Escape", isComposing: true })
  await page.keyboard.type("codium")
  await expect(searchOf(picker)).toHaveValue("codium")
})

test("flag on: in Settings, Escape closes the picker and leaves Settings open", async ({ page }) => {
  const app = await setup(page, {
    capabilities: { vectorscopeSettings: true, subagentLimits: true, workDelegation: true },
    globalConfig: { experimental: { vectorscope: true }, agent: { vectorscope: { disable: false } } },
    workflow: (request) => (request.action === "saved" ? { workflows: [] } : undefined),
  })
  await page.route(/\/provider$/, (route) =>
    route.fulfill({ json: provider(), headers: { "access-control-allow-origin": "*" } }),
  )
  await seedSignature(page)
  await app.open()
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  const settings = page.locator('[data-vxs-settings="root"]')
  await settings.getByRole("navigation").getByRole("button", { name: "Agents", exact: true }).click()
  await settings
    .locator("[data-vxs-link-row]", { hasText: "Vectorscope reviews" })
    .getByRole("button", { name: "Open", exact: true })
    .click()
  const field = settings.getByRole("button", { name: /^Model, / })
  await field.click()
  const picker = pickerOf(page)
  await expect(searchOf(picker)).toBeFocused()
  // No model is chosen here, so the first section is the one that opens.
  await expect(headOf(picker, "key")).toHaveAttribute("aria-expanded", "true")
  await page.keyboard.press("Escape")
  await expect(picker).toHaveCount(0)
  await expect(field).toBeFocused()
  // What it opens stands over Settings, and closing that comes back to it.
  await field.click()
  await picker.getByRole("button", { name: "Manage models…" }).click()
  const manage = page.getByRole("dialog", { name: "Manage models" })
  await expect(manage).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(manage).toHaveCount(0)
  await expect(settings).toBeVisible()
  await field.click()
  await picker.locator('[data-option-key="anthropic:maker/text"]').click()
  await expect(field).toContainText("Maker Text")
})

for (const width of [228, 460])
  test(`flag on: the picker stays inside the window and keeps its rows with a ${width} px sidebar`, async ({
    page,
  }) => {
    await open(page, {}, { width: 900, height: 620, sidebar: width })
    const picker = await openPicker(page)
    // It is placed once its height is known, a frame or two after it appears.
    await expect.poll(async () => (await picker.boundingBox())?.y ?? -1).toBeGreaterThanOrEqual(0)
    const at = await picker.evaluate((el) => el.getBoundingClientRect().toJSON())
    expect(at.left).toBeGreaterThanOrEqual(0)
    expect(at.right).toBeLessThanOrEqual(900)
    expect(at.top).toBeGreaterThanOrEqual(0)
    expect(at.bottom).toBeLessThanOrEqual(620)
    // Nothing lies over it: the sidebar stands higher than a menu does.
    const covered = await picker.evaluate((el, x) => !el.contains(document.elementFromPoint(x + 2, 200)), at.left)
    expect(covered).toBe(false)
    // The list scrolls; the search and the two rows under it are always in view.
    await expect(searchOf(picker)).toBeInViewport({ ratio: 1 })
    await expect(picker.getByRole("button", { name: "Manage models…" })).toBeInViewport({ ratio: 1 })
    expect(await picker.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  })

test("flag on: in a low window the picker stays in the window, and over the header it takes its clicks itself", async ({
  page,
}) => {
  await open(page, {}, { width: 1100, height: 480 })
  const picker = await openPicker(page)
  await settled(picker)
  await expect.poll(async () => (await picker.boundingBox())!.y).toBeGreaterThanOrEqual(8)
  // The header moves the window on the desktop.
  await expect(page.locator("[data-vxs-header]")).toHaveCSS("app-region", "drag")
  await expect(page.locator("[data-popper-positioner]").filter({ has: picker })).toHaveCSS("app-region", "no-drag")
  await expect(searchOf(picker)).toBeInViewport({ ratio: 1 })
  await expect(picker.getByRole("button", { name: "Manage models…" })).toBeInViewport({ ratio: 1 })
})

test("flag on: on the New session page the picker opens on the side of the box with more room", async ({ page }) => {
  await open(page, {}, { route: "new-session" })
  const picker = await openPicker(page)
  const box = page.locator('[data-vxs-composer="box"]')
  const side = async () => {
    const at = await picker.evaluate((el) => el.getBoundingClientRect().toJSON())
    const of = await box.evaluate((el) => el.getBoundingClientRect().toJSON())
    return at.bottom <= of.top ? "above" : at.top >= of.bottom ? "below" : "over"
  }
  const manage = picker.getByRole("button", { name: "Manage models…" })
  expect(await side()).toBe("above")
  // A low window has little room on either side: the picker keeps its search and its last line, and scrolls between.
  await page.setViewportSize({ width: 1000, height: 520 })
  await expect(searchOf(picker)).toBeInViewport({ ratio: 1 })
  await expect(manage).toBeInViewport({ ratio: 1 })
  await expect.poll(side).toBe("above")
  await page.keyboard.press("Escape")
  await expect(picker).toHaveCount(0)
  // The terminal pushes the box up, and the room is under it.
  await page.setViewportSize({ width: 1520, height: 900 })
  const terminal = page.locator("[data-vxs-header]").getByRole("button", { name: "Terminal" })
  await terminal.click()
  await expect.poll(() => box.evaluate((el) => el.getBoundingClientRect().top)).toBeLessThan(320)
  await openPicker(page)
  await expect.poll(side).toBe("below")
  await expect(manage).toBeInViewport({ ratio: 1 })
  // An open picker changes sides too. A real click on the button would close it first.
  await terminal.evaluate((button) => (button as HTMLElement).click())
  await expect.poll(() => box.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThan(320)
  await page.setViewportSize({ width: 1520, height: 880 })
  await expect.poll(side).toBe("above")
})

test("flag on: what is left of Codium stays said beside a local model, by the one ring's card", async ({ page }) => {
  await open(page, { local: true })
  await expect(chipOf(page)).toContainText("coder-medium")
  await expect(page.locator('[data-chip="codium"]')).toHaveCount(0)
  await page.getByRole("button", { name: "View context usage", exact: true }).hover()
  await expect(page.getByRole("tooltip")).toContainText("Codium plan64% left")
})

for (const { left, colour, title } of [
  { left: 0.2, colour: "--vxs-needs", title: "Codium · 20% of this month left · renews Dec 1" },
  { left: 0, colour: "--vxs-failed", title: "Codium · this month’s Codium is used · renews Dec 1" },
])
  test(`flag on: at ${left * 100}% left the Codium plan has its words before the ring, in its warning colour`, async ({
    page,
  }) => {
    await open(page, {}, { left })
    const plan = page.locator('[data-chip="codium"]')
    const label = plan.locator('[data-slot="label"]')
    await expect(label).toHaveText(`Codium ${left * 100}% left`)
    const [shown, wanted] = await label.evaluate((el, name) => {
      const probe = document.createElement("i")
      probe.style.color = `var(${name})`
      el.after(probe)
      const wanted = getComputedStyle(probe).color
      probe.remove()
      return [getComputedStyle(el).color, wanted]
    }, colour)
    expect(shown).toBe(wanted)
    await plan.hover()
    await expect(page.getByRole("tooltip")).toHaveText(title)
  })

for (const { repository, speed } of [
  { repository: undefined, speed: "Normal" },
  { repository: "customer-portal-frontend-monorepo", speed: "Normal" },
  { repository: "customer-portal-frontend-monorepo", speed: "Deep research" },
])
  test(`flag on: beside a pane in a small window no chip lies over another (${repository ?? "vector"}, ${speed})`, async ({
    page,
  }) => {
    // The browser's own frames, kept before the fixed clock puts a timer in their place.
    await page.addInitScript(() => Object.assign(window, { drawnFrame: window.requestAnimationFrame.bind(window) }))
    await open(page, {}, { width: 1100, sidebar: 383 })
    if (repository) {
      const directory = models().mock.directory
      await page.route(/\/project(?:\/current)?(?:\?|$)/, (route) => {
        if (route.request().resourceType() !== "fetch") return route.fallback()
        const project = {
          id: "proj_vector",
          worktree: directory,
          vcs: "git",
          name: repository,
          time: {},
          sandboxes: [],
        }
        const one = new URL(route.request().url()).pathname.endsWith("/current")
        return route.fulfill({
          headers: { "access-control-allow-origin": "*" },
          json: one ? project : [project],
        })
      })
      await page.reload()
      await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    }
    const row = page.locator('[data-component="vxs-chip-row"]')
    const chips = row.locator('[data-component="vxs-chip"]')
    await expect(chips).toHaveCount(6)
    await expect(row.locator('[data-chip="project"]')).toHaveText(repository ?? "vector")
    if (speed !== "Normal") {
      await page.locator('[data-action="prompt-execution-mode"]').click()
      await page.getByRole("menuitemradio", { name: new RegExp(`^${speed}`) }).click()
    }
    // What a person sees of the change: where the chips are in each frame that is painted, as the browser itself reports
    // it. Asked for the boxes between two frames, it would lay out a row that is measured before the next one is drawn.
    const over = await page.evaluateHandle(() => {
      const seen = { frames: 0, over: [] as string[] }
      const frame = (window as unknown as { drawnFrame: typeof requestAnimationFrame }).drawnFrame
      const next = () => {
        const all = [...document.querySelectorAll('[data-component="vxs-chip-row"] [data-component="vxs-chip"]')]
        const painted = new IntersectionObserver((entries) => {
          painted.disconnect()
          // Those of one frame: a busy page can be told of two at once. A chip that is gone by then has no box.
          const boxes = entries
            .filter((entry) => entry.time === entries[0]?.time && entry.boundingClientRect.height > 0)
            .toSorted((a, b) => all.indexOf(a.target) - all.indexOf(b.target))
            .map((entry) => entry.boundingClientRect)
          seen.frames += 1
          if (boxes.some((box, index) => box.right > (boxes[index + 1]?.left ?? Infinity) + 0.5))
            seen.over.push(boxes.map((box) => `${Math.round(box.left)}-${Math.round(box.right)}`).join(" "))
        })
        all.forEach((chip) => painted.observe(chip))
        frame(next)
      }
      frame(next)
      return seen
    })
    // Beside Changes the chat keeps the board's width; any other pane leaves it its narrowest.
    await page.locator('[data-vxs-tool="panels"]').click()
    await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Context" }).click()
    await expect.poll(() => row.evaluate((el) => el.getBoundingClientRect().width)).toBeLessThan(230)
    await expect(row).toHaveAttribute("data-tight", "")
    const apart = async () => {
      const boxes = await chips.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON() as DOMRect))
      const end = await row.evaluate((el) => el.getBoundingClientRect().right)
      boxes.forEach((box, index) => {
        expect(box.width, `chip ${index}`).toBeGreaterThanOrEqual(24)
        expect(box.right, `chip ${index}`).toBeLessThanOrEqual((boxes[index + 1]?.left ?? end) + 0.5)
      })
    }
    // The chips find their places in the first frames beside the pane.
    await expect(apart).toPass({ timeout: 5_000 })
    const frames = await over.evaluate((seen) => seen.frames)
    await expect.poll(() => over.evaluate((seen) => seen.frames)).toBeGreaterThan(frames + 1)
    expect(await over.evaluate((seen) => seen.over)).toEqual([])
    // Under the pointer they stay where they are.
    for (const chip of ["model", "mode", "effort", "speed"]) {
      await page.locator(`[data-chip="${chip}"]`).hover()
      await apart()
    }
    await expect(page.getByRole("button", { name: `Speed: ${speed}` })).toHaveAttribute("title", `Speed: ${speed}`)
    // The mode is a dot now. It still says what it is, and still opens its menu.
    const mode = page.getByRole("button", { name: "Mode: Manual" })
    await expect(mode).toHaveAttribute("title", "Mode: Manual")
    await mode.click()
    await expect(page.getByRole("menu", { name: "Mode" })).toBeVisible()
    await apart()
  })

test("flag on: a short model name is never cut, and the chips fit their row at every width", async ({ page }) => {
  await open(page, { account: "free" }, { sidebar: 383 })
  const row = page.locator('[data-component="vxs-chip-row"]')
  const label = chipOf(page).locator('[data-slot="label"]')
  await expect(row).toHaveAttribute("data-step", "0")
  const whole = await label.evaluate((el) => el.getBoundingClientRect().width)
  // Under the 72 px that a longer name keeps when it is cut.
  expect(whole).toBeLessThan(72)
  const steps = new Set<number>()
  for (let width = 900; width >= 760; width -= 10) {
    await page.setViewportSize({ width, height: 900 })
    // On a busy computer the row takes its new step a few frames after its width. A label that stays cut fails.
    await expect(async () => {
      const drawn = await row.evaluate((el) => {
        const how = el.querySelector('[data-part="how"]')!
        return {
          window: innerWidth,
          step: Number(el.getAttribute("data-step")),
          name: how.querySelector('[data-chip="model"] [data-slot="label"]')?.getBoundingClientRect().width,
          // A chip too many squeezes the others, and their labels lose their ends.
          cut: [...el.querySelectorAll('[data-slot="label"]:not([data-truncated])')]
            .filter((label) => label.scrollWidth > label.clientWidth)
            .map((label) => label.textContent),
        }
      })
      expect(drawn, `at ${width} px`).toEqual({
        window: width,
        step: drawn.step,
        name: drawn.step < 4 ? whole : undefined,
        cut: [],
      })
      steps.add(drawn.step)
    }).toPass({ timeout: 2000 })
  }
  // From whole chips to Speed's glyph: in a smaller window the sidebar gives way, and the row keeps its 356 px.
  expect([Math.min(...steps), Math.max(...steps)]).toEqual([0, 1])
  // The glyph alone comes with Deep research, which keeps its name at every step.
  await page.locator('[data-action="prompt-execution-mode"]').click()
  await page.getByRole("menuitemradio", { name: /^Deep research/ }).click()
  await expect(page.getByRole("button", { name: "Speed: Deep research" })).toBeVisible()
  await expect(row).toHaveAttribute("data-step", "4")
  await expect(label).toHaveCount(0)
})

// Opening the picker reads the providers again, and that builds the agents' list anew. The agent in use must not count
// as chosen a second time: it took the focus, which closed the picker, and put its own model over the person's.
const agents: { name: string; mode: string; model?: { providerID: string; modelID: string } }[] = [
  { name: "build", mode: "primary" },
  { name: "specialist", mode: "primary", model: { providerID: "anthropic", modelID: "claude-opus-5-5" } },
]
const modelButton = (page: Page) => page.locator('[data-action="prompt-model"]').filter({ visible: true })

async function pickAgent(page: Page, name: string) {
  const button = page.locator('[data-action="prompt-agent"]').filter({ visible: true })
  await button.click()
  await page.getByRole("option", { name, exact: true }).click()
  await expect(button).toContainText(name)
}

async function pickSpecialist(page: Page) {
  await pickAgent(page, "specialist")
  await expect(modelButton(page)).toContainText("Claude Opus 5.5")
}

/** Opens the picker and waits until the providers it reads again have come and been drawn. */
async function openAndRead(page: Page) {
  const read = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/provider"))
  await modelButton(page).click()
  await read
  await page.waitForTimeout(500)
}

/** Another paid model than the agent's own, picked by its name. */
async function pickHaiku(page: Page) {
  await page.keyboard.type("haiku 5.5")
  await page.locator('[data-option-key="anthropic:claude-haiku-5-5"]').click()
  await expect(modelButton(page)).toContainText("Claude Haiku 5.5")
}

test("flag on: with the custom agents shown, the picker stays open while the providers are read", async ({ page }) => {
  await open(page, {}, { agents })
  await pickSpecialist(page)
  await openAndRead(page)
  await expect(searchOf(pickerOf(page))).toBeFocused()
  await pickHaiku(page)
})

for (const on of [true, false]) {
  test(`flag ${on ? "on" : "off"}: opening the picker never puts an agent's own model over the person's`, async ({
    page,
  }) => {
    await open(page, {}, { on, agents })
    await pickSpecialist(page)
    await openAndRead(page)
    await pickHaiku(page)
    await openAndRead(page)
    await page.keyboard.press("Escape")
    await expect(modelButton(page)).toContainText("Claude Haiku 5.5")

    // An agent the person picks still brings its own model.
    await pickAgent(page, "build")
    await expect(modelButton(page)).toContainText("Claude Haiku 5.5")
    await pickSpecialist(page)
  })
}

test("flag on: picking the agent in use again keeps it and the person's model", async ({ page }) => {
  await open(page, {}, { agents })
  await pickSpecialist(page)
  await openAndRead(page)
  await pickHaiku(page)
  await pickAgent(page, "specialist")
  await expect(editorOf(page)).toBeFocused()
  await expect(modelButton(page)).toContainText("Claude Haiku 5.5")
  // By keyboard: the menu opens on the agent in use.
  await page.locator('[data-action="prompt-agent"]').filter({ visible: true }).press("Enter")
  await expect(page.getByRole("option", { name: "specialist", exact: true })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(editorOf(page)).toBeFocused()
  await expect(page.locator('[data-action="prompt-agent"]').filter({ visible: true })).toContainText("specialist")
  await expect(modelButton(page)).toContainText("Claude Haiku 5.5")
})

test("flag on: an agent added while the picker is open leaves the picker and the model as they are", async ({
  page,
}) => {
  await open(page, {}, { agents })
  await pickSpecialist(page)
  await openAndRead(page)
  await pickHaiku(page)
  await openAndRead(page)
  await page.route(/\/agent(?:\?|$)/, (route) =>
    route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: [...agents, { name: "third", mode: "primary", permission: [], options: {} }],
    }),
  )
  const directory = models().mock.directory
  const read = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/agent"))
  const event = { directory, payload: { type: "server.instance.disposed", properties: { directory } } }
  await page.route(
    /\/global\/event/,
    (route) =>
      route.fulfill({
        contentType: "text/event-stream",
        headers: { "access-control-allow-origin": "*" },
        body: `retry: 200\n\ndata: ${JSON.stringify(event)}\n\n`,
      }),
    { times: 1 },
  )
  await read
  await page.waitForTimeout(500)
  await expect(searchOf(pickerOf(page))).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(modelButton(page)).toContainText("Claude Haiku 5.5")
  await page.locator('[data-action="prompt-agent"]').filter({ visible: true }).click()
  await expect(page.getByRole("option", { name: "third", exact: true })).toBeVisible()
})

// On a slow computer the engine can reload while the folder is still being loaded: what was asked before that is old.
test("flag on: an agent added while the agents were still being read is in the menu", async ({ page }) => {
  const directory = models().mock.directory
  const event = { directory, payload: { type: "server.instance.disposed", properties: { directory } } }
  const asked = Promise.withResolvers<void>()
  const told = Promise.withResolvers<void>()
  const headers = { "access-control-allow-origin": "*" }
  // What was read when the engine told of its reload gets the old list, a moment after that.
  const read = async (route: Route) => {
    asked.resolve()
    if (reloaded.value) return route.fulfill({ headers, json: [...agents, third] })
    await told.promise
    await page.waitForTimeout(1000)
    return route.fulfill({ headers, json: agents })
  }
  const reloaded = { value: false }
  const third = { name: "third", mode: "primary", permission: [], options: {} }
  await open(
    page,
    {},
    {
      agents,
      before: async () => {
        await page.route(/\/agent(?:\?|$)/, read)
        await page.route(
          /\/global\/event/,
          async (route) => {
            await asked.promise
            await page.waitForTimeout(500)
            reloaded.value = true
            await route.fulfill({
              contentType: "text/event-stream",
              headers,
              body: `retry: 200\n\ndata: ${JSON.stringify(event)}\n\n`,
            })
            told.resolve()
          },
          { times: 1 },
        )
      },
    },
  )
  await page.locator('[data-action="prompt-agent"]').filter({ visible: true }).click()
  await expect(page.getByRole("option", { name: "specialist", exact: true })).toBeVisible()
  await expect(page.getByRole("option", { name: "third", exact: true })).toBeVisible()
})

test("flag off: the model button opens today's picker", async ({ page }) => {
  await open(page, {}, { on: false })
  await page.locator('[data-action="prompt-model"]').click()
  await expect(page.locator(".vector-select-model-dialog")).toBeVisible()
  await expect(page.locator("[data-vxs-picker]")).toHaveCount(0)
})

for (const height of [900, 560, 480])
  test(`flag on: in a window ${height} px high the picker stands in its place from its first frame`, async ({
    page,
  }) => {
    await open(page, {}, { height })
    await chipOf(page).waitFor()
    const seen = await page.evaluateHandle(() => {
      const places = new Set<string>()
      // Right after each frame is drawn: where it stood before that nobody saw.
      const drawn = new MessageChannel()
      const next = () => requestAnimationFrame(() => drawn.port2.postMessage(0))
      drawn.port1.onmessage = () => {
        const el = document.querySelector<HTMLElement>('[data-vxs-picker="popover"]')
        if (el) places.add(`${Math.round(el.getBoundingClientRect().bottom)}, ${el.offsetHeight} high`)
        next()
      }
      next()
      return places
    })
    await chipOf(page).click()
    const picker = pickerOf(page)
    await expect(picker).toBeVisible()
    await settled(picker)
    // A busy computer can be here before the first frame is noted.
    await expect.poll(() => seen.evaluate((places) => places.size)).toBeGreaterThan(0)
    expect(await seen.evaluate((places) => [...places])).toHaveLength(1)
    const at = await picker.evaluate((el) => el.getBoundingClientRect().toJSON())
    const box = await page.locator('[data-vxs-composer="box"]').evaluate((el) => el.getBoundingClientRect().top)
    expect(at.top).toBeGreaterThanOrEqual(8)
    expect(Math.round(box - at.bottom)).toBe(8)
  })
