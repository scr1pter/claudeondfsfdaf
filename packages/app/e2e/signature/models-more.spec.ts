// The Models board's other surfaces in the Signature look (U24B): the question before the first prompt to a free model
// that may train on prompts, Manage models, and what a session sent on Vector Local. That every control does its job by
// mouse and by keyboard, where the focus goes, that what today's screens can do is still there, and that today's screens
// are what opens with the flag off. The pictures are the gate's (signature-states/Models.ts); the list's rules are
// model-picker/manage-groups.test.ts.
// Run: bunx playwright test e2e/signature/models-more.spec.ts (CI only).
import { expect, test, type Locator, type Page, type Route } from "@playwright/test"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { LocalSources } from "@vectordevai/core/local-mode/sources"
import { FREE_MODEL_TRAINING_QUESTION } from "../../src/utils/free-model-policy-notice"
import { installScenario, NOW } from "../tools/signature-scenarios/base"
import commands from "../tools/signature-scenarios/commands"
import models, { type ModelsOptions } from "../tools/signature-scenarios/model-picker"
import { SIDEBAR_KEY } from "../tools/signature-states/types"
import { openSettings } from "../utils/app"
import { seedSignature } from "./flag"

type Seed = {
  on?: boolean
  width?: number
  height?: number
  sidebar?: number
  route?: "session" | "new-session"
  storage?: Record<string, string>
  /** Answers put in front of the scenario's own. */
  answer?: (page: Page) => Promise<unknown>
}

async function open(page: Page, options: ModelsOptions = {}, seed: Seed = {}) {
  const scenario = models(options)
  await page.setViewportSize({ width: seed.width ?? 1520, height: seed.height ?? 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await page.clock.setFixedTime(new Date(NOW))
  await installScenario(page, scenario, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  // The command palette looks for files too.
  await page.route(/\/find\/file/, (route) =>
    route.fulfill({ json: [], headers: { "access-control-allow-origin": "*" } }),
  )
  const sidebar = seed.sidebar && {
    [SIDEBAR_KEY]: JSON.stringify({ ...JSON.parse(scenario.storage[SIDEBAR_KEY] ?? "{}"), width: seed.sidebar }),
  }
  await seed.answer?.(page)
  await seedSignature(page, { on: seed.on, storage: { ...scenario.storage, ...sidebar, ...seed.storage } })
  await page.goto(scenario.paths[seed.route ?? "session"])
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const editorOf = (page: Page) => page.locator('[data-component="prompt-input"]')
const boxOf = (page: Page) => page.locator('[data-vxs-composer="box"]')
const rect = (item: Locator) => item.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect)
/** Nothing is drawn with the old sheets' geometricPrecision (a pixel higher than the board). */
const old = (item: Locator) =>
  item.evaluate(
    (el) => [el, ...el.querySelectorAll("*")].filter((node) => getComputedStyle(node).textRendering !== "auto").length,
  )
/** Polled: a popover is on the page a moment before it stands in its place. */
const expectInside = (page: Page, item: Locator) =>
  expect
    .poll(async () => {
      const at = await rect(item)
      const size = page.viewportSize()!
      return Object.entries({
        left: at.left >= 0,
        top: at.top >= 0,
        right: at.right <= size.width,
        bottom: at.bottom <= size.height,
      }).flatMap(([side, inside]) => (inside ? [] : [side]))
    }, "the sides that stick out of the window")
    .toEqual([])

// ---- Manage models ----

const MODEL_KEY = "vector.global.dat:model"
const PROVIDERS = /\/provider(?:\?|$)/
const manageOf = (page: Page) => page.getByRole("dialog", { name: "Manage models", exact: true })
const searchOf = (dialog: Locator) => dialog.getByRole("textbox", { name: "Search models" })
const groupOf = (dialog: Locator, name: string) => dialog.getByRole("group", { name, exact: true })
const groupsOf = (dialog: Locator) => dialog.locator('[data-slot="group"]')
const headOf = (group: Locator) => group.locator('[data-slot="toggle"]')
const switchOf = (dialog: Locator, name: string) =>
  dialog.getByRole("switch", { name: `Show ${name} in the model picker`, exact: true })
const names = (group: Locator) => group.locator('[data-slot="row"] [data-slot="name"]').allInnerTexts()

async function openManage(page: Page) {
  await page.locator('[data-chip="model"]').click()
  await page.getByRole("dialog", { name: "Choose model", exact: true }).getByText("Manage models…").click()
  const dialog = manageOf(page)
  await expect(dialog).toBeVisible()
  await expect(searchOf(dialog)).toBeFocused()
  return dialog
}

/** From the command palette, which works without a model too: the message box then has none to press. */
async function openManageByCommand(page: Page) {
  // Shortcuts rest while a dialog is open, and a moment longer after it closed, so the press is repeated.
  const search = page.getByRole("dialog").locator("input")
  await expect
    .poll(async () => {
      await page.keyboard.press("Meta+Shift+P")
      return search.count()
    })
    .toBe(1)
  await search.fill("Manage models")
  await page.getByRole("dialog").getByText("Manage models", { exact: true }).click()
  return manageOf(page)
}

const item = (id: string, name: string, fields: Record<string, unknown> = {}) => ({
  id,
  name,
  status: "active",
  limit: { context: 128_000, output: 8_000 },
  cost: { input: 1, output: 2, cache: { read: 0.1, write: 1.25 } },
  variants: {},
  capabilities: { toolcall: true, input: { text: true }, output: { text: true } },
  ...fields,
})
const provider = (id: string, name: string, source: string, list: ReturnType<typeof item>[]) => ({
  id,
  name,
  source,
  env: [],
  options: {},
  models: Object.fromEntries(list.map((model) => [model.id, { ...model, providerID: id }])),
})
const without = (output: Record<string, boolean>) => ({
  capabilities: { toolcall: false, input: { text: true }, output },
})

/** A second key, with a model for embeddings only, one for images and one without tools. */
const second = provider("openai", "OpenAI", "api", [
  item("gpt-6-mini", "GPT-6 mini"),
  item("text-embedding-4", "Text Embedding 4", without({ text: true })),
  item("image-3", "Image 3", without({ text: false, image: true })),
  item("old-chat", "Old Chat", without({ text: true })),
])

test("flag on: Manage models lists each section with its count, and opens the one in use", async ({ page }) => {
  await open(page)
  const dialog = await openManage(page)
  await expect(dialog).toHaveAccessibleDescription("Choose which models show in the picker.")
  await expect(groupsOf(dialog)).toHaveCount(5)
  const codium = groupOf(dialog, "Vector Codium")
  await expect(headOf(codium)).toHaveAttribute("aria-expanded", "true")
  await expect(headOf(codium)).toContainText("16 of 16 in the picker")
  await expect(headOf(groupOf(dialog, "Your API key"))).toHaveAttribute("aria-expanded", "false")
  await expect(headOf(groupOf(dialog, "Your API key"))).toHaveAttribute("title", "Anthropic")
  expect(await names(codium)).toEqual([
    "Codium Auto",
    "DeepSeek V4.1 Flash 1017",
    "Claude Haiku 5.5",
    "GPT-6 Luna",
    "GPT-6.1 Sol High",
    "Kimi K3.1 Pro",
    "Gemini 4 Argon",
    "Claude Sonnet 5.5",
    "GPT-6.1 Sol Deep",
    "Claude Opus 5.5",
    "GPT-6.1 Sol Deepest",
  ])
  // The default model and the models of a larger plan stay in the picker, and say why.
  await expect(switchOf(dialog, "Codium Auto")).toBeDisabled()
  await expect(switchOf(dialog, "Codium Auto")).toBeChecked()
  await expect(dialog.locator('[data-slot="switch"][title="The default model stays in the picker"]')).toHaveCount(1)
  await expect(switchOf(dialog, "Claude Opus 5.5")).toBeDisabled()
  await expect(codium.locator('[data-slot="switch"][title="Not in your plan"]')).toHaveCount(2)
  // Codium is a share of the month: no price and no token count.
  await expect(dialog).not.toContainText(/\$|token/i)
  const at = await rect(dialog)
  expect([at.left, at.top, at.width, at.height]).toEqual([480, 90, 560, 720])
  expect(await old(dialog)).toBe(0)
})

test("flag on: a switch, its section's switch and Show more work by mouse, and the picker follows", async ({
  page,
}) => {
  await open(page)
  const dialog = await openManage(page)
  const codium = groupOf(dialog, "Vector Codium")
  const control = (name: string) =>
    dialog.locator('[data-slot="row"]', { hasText: name }).locator('[data-slot="control"]').first()
  await control("Claude Haiku 5.5").click()
  await expect(switchOf(dialog, "Claude Haiku 5.5")).not.toBeChecked()
  await expect(headOf(codium)).toContainText("15 of 16 in the picker")

  const more = codium.getByRole("button", { name: "Show 5 more" })
  await more.click()
  expect(await names(codium)).toHaveLength(16)
  await expect(switchOf(dialog, "Kimi K3.1 Pro Long")).toBeVisible()
  await codium.getByRole("button", { name: "Show fewer" }).click()
  expect(await names(codium)).toHaveLength(11)

  // The section's switch waits for the pointer. It turns every model of the section, as today's does.
  const all = dialog.getByRole("switch", { name: "Your API key: show all in the picker" })
  const key = groupOf(dialog, "Your API key")
  const slot = key.locator('[data-slot="switch"][data-all]')
  await expect(slot).toHaveCSS("opacity", "0")
  await headOf(key).scrollIntoViewIfNeeded()
  await headOf(key).hover()
  await expect(slot).toHaveCSS("opacity", "1")
  await slot.locator('[data-slot="control"]').click()
  await expect(all).not.toBeChecked()
  await expect(headOf(key)).toContainText("0 of 12 in the picker")
  await expect(headOf(key)).toHaveAttribute("aria-expanded", "false")
  await headOf(key).click()
  await expect(headOf(key)).toHaveAttribute("aria-expanded", "true")
  await expect(switchOf(dialog, "Claude Opus 5.1")).not.toBeChecked()
  await headOf(key).click()
  await expect(headOf(key)).toHaveAttribute("aria-expanded", "false")

  await dialog.getByRole("button", { name: "Close" }).click()
  await expect(dialog).toHaveCount(0)
  await page.locator('[data-chip="model"]').click()
  const picker = page.getByRole("dialog", { name: "Choose model", exact: true })
  await expect(picker.locator('[data-option-key="vector-plan:gpt-6-luna"]')).toBeVisible()
  await expect(picker.locator('[data-option-key="vector-plan:claude-haiku-5-5"]')).toHaveCount(0)
  await expect(picker.getByText("Your API key")).toHaveCount(0)
})

test("flag on: in a short window the list follows the keyboard from switch to switch", async ({ page }) => {
  await open(page, {}, { width: 1000, height: 420 })
  const dialog = await openManage(page)
  const last = switchOf(dialog, "GPT-6.1 Sol Deep")
  await expect(last.locator("xpath=ancestor::*[@data-slot='row']")).not.toBeInViewport()
  await headOf(groupOf(dialog, "Vector Codium")).focus()
  // The section's own switch, then the eight models that can be turned.
  for (const _ of Array(9)) await page.keyboard.press("Tab")
  await expect(last).toBeFocused()
  await expect(last.locator("xpath=ancestor::*[@data-slot='row']")).toBeInViewport({ ratio: 0.9 })
})

test("flag on: Manage models works by keyboard alone", async ({ page }) => {
  await open(page)
  const dialog = await openManage(page)
  const codium = groupOf(dialog, "Vector Codium")
  await page.keyboard.press("Tab")
  await expect(headOf(codium)).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(headOf(codium)).toHaveAttribute("aria-expanded", "false")
  await page.keyboard.press("Space")
  await expect(headOf(codium)).toHaveAttribute("aria-expanded", "true")

  // The section's switch is next, and is drawn while the keyboard is on the section.
  await page.keyboard.press("Tab")
  const all = dialog.getByRole("switch", { name: "Vector Codium: show all in the picker" })
  await expect(all).toBeFocused()
  await expect(codium.locator('[data-slot="switch"][data-all]')).toHaveCSS("opacity", "1")
  await page.keyboard.press("Space")
  await expect(headOf(codium)).toContainText("0 of 16 in the picker")
  // Hidden with its section, the default model can be shown again.
  await expect(switchOf(dialog, "Codium Auto")).toBeEnabled()
  await page.keyboard.press("Space")
  await expect(headOf(codium)).toContainText("16 of 16 in the picker")
  await expect(switchOf(dialog, "Codium Auto")).toBeDisabled()

  // The default model's switch does not turn, so the next stop is the second model.
  await page.keyboard.press("Tab")
  await expect(switchOf(dialog, "DeepSeek V4.1 Flash 1017")).toBeFocused()
  await page.keyboard.press("Space")
  await expect(switchOf(dialog, "DeepSeek V4.1 Flash 1017")).not.toBeChecked()

  await codium.getByRole("button", { name: "Show 5 more" }).focus()
  await page.keyboard.press("Enter")
  await expect(codium.getByRole("button", { name: "Show fewer" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(codium.getByRole("button", { name: "Show 5 more" })).toBeFocused()

  // Close is the stop before the search.
  await searchOf(dialog).focus()
  await page.keyboard.press("Shift+Tab")
  await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(dialog).toHaveCount(0)
  await openManage(page)
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
})

test("flag on: the search finds by model and by provider, opens what it finds and can be cleared", async ({ page }) => {
  await open(page, { extra: [second] })
  const dialog = await openManage(page)
  await page.keyboard.type("sonnet")
  await expect(groupsOf(dialog)).toHaveCount(2)
  expect(await names(groupOf(dialog, "Vector Codium"))).toEqual(["Claude Sonnet 5.5"])
  await expect(dialog.getByRole("button", { name: /^Show \d+ more$/ })).toHaveCount(0)
  // A found section can be closed; the next search opens it again.
  await headOf(groupOf(dialog, "Vector Codium")).click()
  await expect(headOf(groupOf(dialog, "Vector Codium"))).toHaveAttribute("aria-expanded", "false")

  // A provider's name is on no row of the section, so its own line says it.
  await searchOf(dialog).fill("openai")
  await expect(groupsOf(dialog)).toHaveCount(1)
  const key = groupOf(dialog, "Your API key")
  expect(await names(key)).toEqual(["GPT-6 mini", "Text Embedding 4", "Image 3", "Old Chat"])
  await expect(key.locator('[data-slot="provider"] [data-slot="name"]')).toHaveText(["OpenAI"])

  await searchOf(dialog).fill("no such model")
  await expect(dialog.getByRole("status")).toHaveText("No model results")
  await dialog.getByRole("button", { name: "Clear search" }).click()
  await expect(searchOf(dialog)).toBeFocused()
  await expect(searchOf(dialog)).toHaveValue("")
  await expect(dialog.getByRole("button", { name: "Clear search" })).toHaveCount(0)
  await page.keyboard.type("sonnet")
  await expect(groupsOf(dialog)).toHaveCount(2)
  await page.keyboard.press("Tab")
  await expect(dialog.getByRole("button", { name: "Clear search" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(searchOf(dialog)).toBeFocused()
  await expect(groupsOf(dialog)).toHaveCount(5)
})

test("flag on: two keys stand apart in one section, and models that can't chat say so", async ({ page }) => {
  await open(page, { account: "keys", extra: [second] })
  const dialog = await openManage(page)
  const key = groupOf(dialog, "Your API key")
  // Models that can't chat are listed and not counted.
  await expect(headOf(key)).toContainText("13 of 13 in the picker")
  await expect(headOf(key)).toHaveAttribute("title", "Anthropic, OpenAI")
  await expect(key.locator('[data-slot="provider"] [data-slot="name"]')).toHaveText(["Anthropic", "OpenAI"])
  const row = (name: string) => key.locator('[data-slot="row"]', { hasText: name })
  await expect(row("Text Embedding 4").locator('[data-slot="note"]')).toHaveText("Embeddings only")
  await expect(row("Image 3").locator('[data-slot="note"]')).toHaveText("Can’t chat")
  await expect(row("Old Chat").locator('[data-slot="note"]')).toHaveText("Can’t use tools")
  await expect(row("Image 3").locator('[data-slot="switch"]')).toHaveAttribute("title", "This model can’t chat")
  await expect(switchOf(dialog, "Text Embedding 4")).toBeDisabled()
  await expect(switchOf(dialog, "Text Embedding 4")).not.toBeChecked()

  // Each provider keeps its own switch.
  await dialog.getByRole("switch", { name: "OpenAI: show all in the picker" }).focus()
  await page.keyboard.press("Space")
  await expect(headOf(key)).toContainText("12 of 13 in the picker")
  await expect(switchOf(dialog, "GPT-6 mini")).not.toBeChecked()
  await expect(switchOf(dialog, "Claude Sonnet 5.5")).toBeChecked()
})

test("flag on: two providers of one's own stand apart too, each with its name and its switch", async ({ page }) => {
  const gateway = provider("north-gateway", "North gateway", "config", [
    item("acme-large", "acme-large"),
    item("north-one", "north-one"),
  ])
  await open(page, { extra: [gateway] })
  const dialog = await openManage(page)
  const custom = groupOf(dialog, "Custom provider")
  await headOf(custom).click()
  await expect(custom.locator('[data-slot="provider"] [data-slot="name"]')).toHaveText([
    "Acme gateway",
    "North gateway",
  ])
  const rows = (id: string) => custom.locator(`[data-slot="row"][data-model^="${id}:"]`)
  await expect(rows("acme-gateway")).toHaveCount(3)
  await expect(rows("north-gateway")).toHaveCount(2)
  await dialog.getByRole("switch", { name: "North gateway: show all in the picker" }).press("Space")
  await expect(rows("north-gateway").getByRole("switch", { checked: true })).toHaveCount(0)
  await expect(rows("acme-gateway").getByRole("switch", { checked: true })).toHaveCount(3)
  await expect(headOf(custom)).toContainText("3 of 5 in the picker")
})

for (const { section, other, found } of [
  {
    section: "Custom provider",
    other: "acme-gateway",
    found: provider("zeta-gateway", "Zeta gateway", "config", [item("z-one", "z-one"), item("z-two", "z-two")]),
  },
  {
    section: "Your API key",
    other: "anthropic",
    found: provider("openai", "OpenAI", "api", [item("gpt-6-mini", "GPT-6 mini"), item("gpt-6-nano", "GPT-6 nano")]),
  },
])
  test(`flag on: in a search the switch of "${section}" leaves the provider alone that the search does not show`, async ({
    page,
  }) => {
    await open(page, { extra: [found] })
    const dialog = await openManage(page)
    const group = groupOf(dialog, section)
    const rows = (id: string) => group.locator(`[data-slot="row"][data-model^="${id}:"]`)
    const turned = (id: string, checked: boolean) => rows(id).getByRole("switch", { checked })
    await searchOf(dialog).fill(found.name)
    await expect(turned(found.id, true)).toHaveCount(2)
    await expect(rows(other)).toHaveCount(0)
    await dialog.getByRole("switch", { name: `${section}: show all in the picker` }).press("Space")
    await expect(turned(found.id, false)).toHaveCount(2)
    await searchOf(dialog).fill("")
    await headOf(group).click()
    await expect(turned(found.id, false)).toHaveCount(2)
    await expect(rows(other)).not.toHaveCount(0)
    await expect(turned(other, false)).toHaveCount(0)

    // Both lines count what they turn, and the provider's own switch is there in a search too.
    await searchOf(dialog).fill(found.name)
    await expect(headOf(group)).toContainText("0 of 2 in the picker")
    await expect(group.locator('[data-slot="provider"] [data-slot="name"]')).toHaveText([found.name])
    await dialog.getByRole("switch", { name: `${found.name}: show all in the picker` }).press("Space")
    await expect(turned(found.id, true)).toHaveCount(2)
    await expect(headOf(group)).toContainText("2 of 2 in the picker")
  })

test("flag on: a section's head keeps its shape: a long name gives way, and its own switch keeps it lit", async ({
  page,
}) => {
  const long = "The model gateway of the computing department of the northern research institute and its partners"
  const free = { cost: { input: 0, output: 0, cache: { read: 0, write: 0 } } }
  await open(page, { extra: [provider("google", long, "env", [item("north-one", "north-one", free)])] })
  const dialog = await openManage(page)
  const group = groupOf(dialog, long)
  const all = dialog.getByRole("switch", { name: `${long}: show all in the picker` })
  const name = headOf(group).locator('[data-slot="name"]')
  expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  await expect(name).toHaveAttribute("title", long)
  const count = headOf(group).locator('[data-slot="count"]')
  expect(await count.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false)
  await expect(headOf(group)).toHaveCSS("background-color", "rgba(0, 0, 0, 0)")
  await group.locator('[data-slot="switch"][data-all]').hover()
  await expect(headOf(group)).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)")
  expect((await rect(count)).right).toBeLessThanOrEqual((await rect(all.locator(".."))).left)
  await expect(headOf(group)).toHaveCSS("border-bottom-left-radius", "9px")
  await headOf(group).click()
  await expect(headOf(group)).toHaveCSS("border-bottom-left-radius", "0px")
})

test("flag on: a section's switch turns a long list in one go", async ({ page }) => {
  const long = provider(
    "openai",
    "OpenAI",
    "api",
    Array.from({ length: 60 }, (_, index) => item(`long-${index}`, `Long ${index}`)),
  )
  await open(page, { account: "keys", extra: [long] })
  const dialog = await openManage(page)
  const key = groupOf(dialog, "Your API key")
  await key.getByRole("button", { name: "Show 56 more" }).click()
  await expect(key.locator('[data-slot="row"][data-model^="openai:"]')).toHaveCount(60)
  // The count is drawn once for all sixty, not once for each.
  await headOf(key)
    .locator('[data-slot="count"]')
    .evaluate((el) => {
      const drawn = { count: 0 }
      new MutationObserver((records) => {
        drawn.count += records.length
        el.setAttribute("data-drawn", String(drawn.count))
      }).observe(el, { childList: true, characterData: true, subtree: true })
    })
  await dialog.getByRole("switch", { name: "OpenAI: show all in the picker" }).press("Space")
  await expect(headOf(key)).toContainText("12 of 72 in the picker")
  await expect(headOf(key).locator('[data-slot="count"]')).toHaveAttribute("data-drawn", "1")
  await expect(key.locator('[data-model^="openai:"]').getByRole("switch", { checked: true })).toHaveCount(0)
})

test("flag on: a section's switch leaves a provider's models in another section alone", async ({ page }) => {
  // One provider, two sections: a free model Vector provides stands with the free models, the others with the key.
  const both = provider("openai", "OpenAI", "api", [
    item("gpt-6-mini", "GPT-6 mini"),
    item("open-small", "Open Small", {
      cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
      freeModel: { source: "shared", dataPolicy: "no-training" },
    }),
  ])
  await open(page, { account: "keys", extra: [both] })
  const dialog = await openManage(page)
  const key = groupOf(dialog, "Your API key")
  const free = groupOf(dialog, "Free models inside of Vector")
  const before = await headOf(free).locator('[data-slot="count"]').innerText()
  await dialog.getByRole("switch", { name: "Your API key: show all in the picker" }).press("Space")
  await expect(headOf(key)).toContainText("0 of 13 in the picker")
  await expect(headOf(free).locator('[data-slot="count"]')).toHaveText(before)
  await expect(switchOf(dialog, "Open Small")).toBeChecked()
})

test("flag on: a section's switch is about the models that are counted", async ({ page }) => {
  // Hidden in Settings: a model that can't chat has no switch that turns here.
  const user = [{ providerID: "openai", modelID: "text-embedding-4", visibility: "hide" }]
  await open(page, { extra: [second] }, { storage: { [MODEL_KEY]: JSON.stringify({ user, recent: [], variant: {} }) } })
  const dialog = await openManage(page)
  await expect(headOf(groupOf(dialog, "Your API key"))).toContainText("13 of 13 in the picker")
  await expect(dialog.getByRole("switch", { name: "Your API key: show all in the picker" })).toBeChecked()
})

test("flag on: until the engine has answered, Manage models says it is loading", async ({ page }) => {
  const engine = { answer: () => {} }
  const answered = new Promise<void>((resolve) => (engine.answer = resolve))
  await open(
    page,
    {},
    {
      answer: (page) =>
        page.route(PROVIDERS, async (route) => {
          await answered
          await route.fallback()
        }),
    },
  )
  const dialog = await openManageByCommand(page)
  await expect(dialog.getByRole("status")).toHaveText("Loading…")
  // Nothing was searched yet, so a search does not say that it found nothing.
  await searchOf(dialog).fill("sonnet")
  await expect(searchOf(dialog)).toHaveValue("sonnet")
  await expect(dialog.getByRole("status")).toHaveText("Loading…")
  engine.answer()
  await expect(groupsOf(dialog)).toHaveCount(2)
  await searchOf(dialog).fill("")
  await expect(groupsOf(dialog)).toHaveCount(5)
  await expect(dialog.getByRole("status")).toHaveCount(0)
})

const FAILED = "Vector could not read the models. Try again in a moment."
const refuse = (route: Route) =>
  route.fulfill({ status: 500, json: {}, headers: { "access-control-allow-origin": "*" } })

test("flag on: a double click on a section of Manage models never turns the model that comes under the pointer", async ({
  page,
}) => {
  await open(page)
  const dialog = await openManage(page)
  await headOf(groupOf(dialog, "Vector Codium")).click()
  const free = headOf(groupOf(dialog, "Free models inside of Vector"))
  await expect(free).toHaveAttribute("aria-expanded", "false")
  await expect(free).toContainText("6 of 6 in the picker")
  const head = (await free.boundingBox())!
  const point = { x: Math.round(head.x + head.width - 30), y: Math.round(head.y + head.height / 2) }
  await page.mouse.click(point.x, point.y)
  // The dialog has grown and a model's switch stands where the header was.
  await expect
    .poll(() =>
      page.evaluate(
        (at) => !!document.elementFromPoint(at.x, at.y)?.closest('[data-slot="row"] [data-component="vxs-switch"]'),
        point,
      ),
    )
    .toBe(true)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
  await expect(free).toHaveAttribute("aria-expanded", "true")
  await expect(free).toContainText("6 of 6 in the picker")
  // A click of its own turns it.
  await page.mouse.click(point.x, point.y)
  await expect(free).toContainText("5 of 6 in the picker")
})

test("flag on: when the engine can't list the models, the picker opens, reads them again and says so", async ({
  page,
}) => {
  const engine = { reads: 0 }
  await open(
    page,
    {},
    {
      answer: (page) =>
        page.route(PROVIDERS, (route) => {
          engine.reads++
          return refuse(route)
        }),
    },
  )
  const chip = page.locator('[data-chip="model"]')
  await expect(chip).toHaveText("Choose a model")
  const before = engine.reads
  await chip.click()
  const picker = page.getByRole("dialog", { name: "Choose model", exact: true })
  await expect(picker).toContainText("Vector could not read this repository’s models")
  expect(engine.reads).toBeGreaterThan(before)
  await expect(chip).toHaveAttribute("aria-expanded", "true")
  await expect(picker.getByRole("textbox", { name: "Search models" })).toBeFocused()
})

test("flag on: when the engine can't list the models, Manage models says so, in a search too", async ({ page }) => {
  await open(page, {}, { answer: (page) => page.route(PROVIDERS, refuse) })
  const dialog = await openManage(page)
  await expect(dialog.getByRole("status")).toHaveText(FAILED)
  await expect(dialog.getByRole("button", { name: "Connect a provider…" })).toBeVisible()
  await searchOf(dialog).fill("sonnet")
  await expect(searchOf(dialog)).toHaveValue("sonnet")
  await expect(dialog.getByRole("status")).toHaveText(FAILED)
})

test("flag on: Manage models reads the models again when it opens", async ({ page }) => {
  const engine = { down: true }
  await open(
    page,
    {},
    { answer: (page) => page.route(PROVIDERS, (route) => (engine.down ? refuse(route) : route.fallback())) },
  )
  const dialog = await openManageByCommand(page)
  await expect(dialog.getByRole("status")).toHaveText(FAILED)
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  engine.down = false
  await openManageByCommand(page)
  await expect(groupsOf(dialog)).toHaveCount(5)
})

test("flag on: Shift+Tab from the first control goes to the last one and shows it", async ({ page }) => {
  await open(page)
  const dialog = await openManage(page)
  const connect = dialog.getByRole("button", { name: "Connect a provider…" })
  await expect(connect).not.toBeInViewport()
  await page.keyboard.press("Shift+Tab")
  await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused()
  await page.keyboard.press("Shift+Tab")
  await expect(connect).toBeFocused()
  await expect(connect).toBeInViewport({ ratio: 1 })
})

for (const by of ["mouse", "keyboard"])
  test(`flag on: Connect a provider opens today's dialog by ${by}`, async ({ page }) => {
    await open(page)
    const connect = (await openManage(page)).getByRole("button", { name: "Connect a provider…" })
    if (by === "mouse") await connect.click()
    if (by === "keyboard") await connect.press("Enter")
    await expect(page.getByRole("dialog", { name: "Connect provider" })).toBeVisible()
  })

test("flag on: on Vector Local the providers it keeps off are listed, and their switches do not turn", async ({
  page,
}) => {
  await open(page, { local: true, sent: {} })
  const dialog = await openManage(page)
  const local = groupOf(dialog, "Vector Local")
  await expect(headOf(local)).toHaveAttribute("aria-expanded", "true")
  await expect(local.locator('[data-slot="tag"]')).toHaveText(["gpu-box", "gpu-box", "gpu-box", "this computer"])
  // The server's model for embeddings is listed too, off for good and not counted.
  await expect(headOf(local)).toContainText("3 of 3 in the picker")
  await expect(switchOf(dialog, "embed-small")).toBeDisabled()
  await expect(switchOf(dialog, "embed-small")).not.toBeChecked()
  const codium = groupOf(dialog, "Vector Codium")
  await expect(headOf(codium)).toContainText("Off in Vector Local")
  await expect(codium.locator('[data-slot="switch"]')).toHaveCount(0)
  await headOf(codium).click()
  await expect(switchOf(dialog, "Claude Haiku 5.5")).toBeDisabled()
  await expect(switchOf(dialog, "coder-large")).toBeEnabled()
})

test("flag on: two keys that are both off have no switch, and their models keep the names they have when on", async ({
  page,
}) => {
  const key = provider("openai", "OpenAI", "api", [item("gpt-6-mini", "GPT-6 mini (latest)")])
  await open(page, { local: true, sent: {}, extra: [key] })
  const dialog = await openManage(page)
  const group = groupOf(dialog, "Your API key")
  await expect(headOf(group)).toContainText("Off in Vector Local")
  await headOf(group).click()
  await expect(group.locator('[data-slot="provider"] [data-slot="name"]')).toHaveText(["Anthropic", "OpenAI"])
  await expect(group.locator('[data-slot="switch"][data-all]')).toHaveCount(0)
  await expect(switchOf(dialog, "GPT-6 mini")).toBeDisabled()
})

for (const seed of [
  { width: 1000, height: 700, sidebar: 228 },
  { width: 1000, height: 700, sidebar: 460 },
  { width: 1000, height: 360, sidebar: 228 },
])
  test(`flag on: Manage models fits ${seed.width}x${seed.height} with the sidebar at ${seed.sidebar}`, async ({
    page,
  }) => {
    await open(page, {}, seed)
    const dialog = await openManage(page)
    await expectInside(page, dialog)
    await dialog.getByRole("button", { name: "Connect a provider…" }).scrollIntoViewIfNeeded()
    await expect(dialog.getByRole("button", { name: "Connect a provider…" })).toBeInViewport()
    await expectInside(page, dialog)
  })

// ---- The training question ----

const trainingOf = (page: Page) => page.getByRole("dialog", { name: FREE_MODEL_TRAINING_QUESTION.title, exact: true })

/** Sends a prompt and gives the question; `sent` are the prompts and answers that reached the engine. */
async function ask(page: Page, seed: Seed = {}) {
  const sent: string[] = []
  page.on("request", (request) => {
    if (request.method() !== "POST") return
    if (/\/prompt_async/.test(request.url())) sent.push("prompt")
    if (/\/free-models\/consent/.test(request.url())) sent.push("consent")
  })
  await open(page, { account: "free", accepted: false }, seed)
  await editorOf(page).fill("Tidy the release notes")
  await page.keyboard.press("Enter")
  await expect(trainingOf(page)).toBeVisible()
  return sent
}

test("flag on: the training question keeps its words, and holding Enter answers nothing", async ({ page }) => {
  const sent = await ask(page)
  const dialog = trainingOf(page)
  const question = dialog.locator('[data-slot="question"]')
  // The command stands in a box of its own instead of quote marks; every other word is the question's.
  await expect(question.locator("code")).toHaveCount(1)
  const command = await question.locator("code").innerText()
  expect((await question.locator("p").allTextContents()).join(" ")).toBe(
    FREE_MODEL_TRAINING_QUESTION.description.replace(`"${command}"`, command),
  )
  await expect(dialog.locator('[data-slot="model"]')).toHaveText("Auto (free)Free models inside of Vector")
  await expect(dialog.locator('[data-slot="model"] [data-slot="name"]')).toHaveAttribute("title", "Auto (free)")
  await expect(dialog).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(dialog).toBeVisible()
  expect(sent).toEqual([])
  expect(await old(dialog)).toBe(0)
})

const answers = {
  "Don't send": (page: Page) =>
    trainingOf(page).getByRole("button", { name: FREE_MODEL_TRAINING_QUESTION.cancel, exact: true }).click(),
  "the close button": (page: Page) => trainingOf(page).getByRole("button", { name: "Close", exact: true }).click(),
  Escape: (page: Page) => page.keyboard.press("Escape"),
  "a click beside the question": (page: Page) => page.mouse.click(1200, 700),
  "the close button by keyboard": async (page: Page) => {
    await page.keyboard.press("Tab")
    await expect(trainingOf(page).getByRole("button", { name: "Close", exact: true })).toBeFocused()
    await page.keyboard.press("Enter")
  },
  "Don't send by keyboard": async (page: Page) => {
    for (const _ of [1, 2]) await page.keyboard.press("Tab")
    await expect(trainingOf(page).locator('[data-action="free-model-training-cancel"]')).toBeFocused()
    await page.keyboard.press("Enter")
  },
}
for (const [name, answer] of Object.entries(answers))
  test(`flag on: ${name} sends nothing and leaves the prompt in the message box`, async ({ page }) => {
    const sent = await ask(page)
    await answer(page)
    await expect(trainingOf(page)).toHaveCount(0)
    await expect(editorOf(page)).toHaveText("Tidy the release notes")
    expect(sent).toEqual([])
    // Nothing was accepted, so the next prompt asks again.
    await editorOf(page).press("Enter")
    await expect(trainingOf(page)).toBeVisible()
  })

for (const by of ["mouse", "keyboard"])
  test(`flag on: Accept and send by ${by} records the answer, then sends`, async ({ page }) => {
    const sent = await ask(page)
    const accept = trainingOf(page).getByRole("button", { name: FREE_MODEL_TRAINING_QUESTION.accept, exact: true })
    if (by === "mouse") await accept.click()
    if (by === "keyboard") {
      for (const _ of [1, 2, 3]) await page.keyboard.press("Tab")
      await expect(accept).toBeFocused()
      await page.keyboard.press("Enter")
    }
    await expect(trainingOf(page)).toHaveCount(0)
    await expect.poll(() => sent).toEqual(["consent", "prompt"])
    // The prompt goes once: what sent it has let go of the message box.
    await expect(editorOf(page)).toHaveText("")
    await page.waitForTimeout(1_000)
    expect(sent).toEqual(["consent", "prompt"])
  })

test("flag on: when the engine refuses the answer nothing is sent, the app says so and the prompt stays", async ({
  page,
}) => {
  const sent = await ask(page, {
    answer: (page) =>
      page.route(/\/provider\/free-models\/consent(?:\?|$)/, (route) =>
        route.request().method() === "POST" ? refuse(route) : route.fallback(),
      ),
  })
  await trainingOf(page).getByRole("button", { name: FREE_MODEL_TRAINING_QUESTION.accept, exact: true }).click()
  await expect(page.getByText("Nothing was sent", { exact: true })).toBeVisible()
  await expect(trainingOf(page)).toHaveCount(0)
  await expect(editorOf(page)).toHaveText("Tidy the release notes")
  expect(sent).toEqual(["consent"])
  // Nothing was accepted, so the next prompt asks again.
  await editorOf(page).press("Enter")
  await expect(trainingOf(page)).toBeVisible()
  expect(sent).toEqual(["consent"])
})

test("flag on: in a short window the question scrolls and its buttons stay in view", async ({ page }) => {
  await ask(page, { width: 1000, height: 300, sidebar: 460 })
  await expectInside(page, trainingOf(page))
  await expect(trainingOf(page).locator('[data-action="free-model-training-accept"]')).toBeInViewport({ ratio: 1 })
})

// ---- What a session sent ----

const pillOf = (page: Page) => page.locator('[data-action="prompt-local-pill"]')
const sentOf = (page: Page) => page.getByRole("dialog", { name: "Vector Local, this session", exact: true })

test("flag on: on Vector Local the place button has a lock and says so, and without it opens its menu", async ({
  page,
}) => {
  await open(page, { local: true, sent: {} })
  const place = page.locator('[data-vxs-composer="box"] ~ [data-component="vxs-chip-row"] [data-chip="host"]')
  await expect(place).toHaveAccessibleName(
    /^This (Mac|computer), Vector Local: your network\. Open it to see what this session sent$/,
  )
  await expect(place.locator('[data-slot="lock"]')).toBeVisible()
  await expect(pillOf(page)).toHaveCount(1)
  await place.hover()
  await expect(page.getByRole("tooltip")).toHaveText(/^This (Mac|computer) · Vector Local: your network$/)
  // In terminal mode it stays: what was sent can be read there too.
  await editorOf(page).click()
  await page.keyboard.type("!")
  await expect(page.locator('[data-component="vxs-chip-row"]')).toHaveAttribute("data-terminal", "")
  await place.click()
  await expect(sentOf(page)).toBeVisible()

  await open(page)
  await expect(place).toHaveAccessibleName(/^This (Mac|computer)$/)
  await expect(place.locator('[data-slot="lock"]')).toHaveCount(0)
  await place.click()
  await expect(page.getByRole("menu", { name: "Host" })).toBeVisible()
})

/** Vector Local on an app whose plan has the cloud computer. `allow` is read again on each request. */
async function openCloud(page: Page, route: "session" | "draft", local: { allow: boolean }) {
  const events: unknown[] = []
  const inner = commands({ cloud: {} })
  const scenario = { ...inner, mock: { ...inner.mock, events: () => events.splice(0), eventRetry: 100 } }
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, scenario, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(/\/local(?:\?|$)/, (request) =>
    request.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        policy: {
          ...LocalPolicy.OFF,
          enabled: true,
          web: "network",
          allow: local.allow
            ? [{ source: "cloud-computer", reason: "Night builds", added_at: 1, added_by: "app" }]
            : [],
        },
        locked: [],
        log: { directory: "/Users/you/.local/share/vector/local", retain_days: 30 },
        agent: false,
        sources: LocalSources.SOURCES,
      },
    }),
  )
  await page.route(/\/local\/egress\/summary(?:\?|$)/, (request) =>
    request.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, json: {} }),
  )
  await seedSignature(page, { storage: scenario.storage })
  await page.goto(route === "draft" ? scenario.paths["new-session"] : scenario.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(pillOf(page)).toBeVisible()
  /** What the engine sends when its policy changed: the app reads it again. */
  return () => events.push({ directory: "global", payload: { type: "local.updated", properties: {} } })
}

test("flag on: where Vector Local lets work go to the cloud computer, the place button still offers it", async ({
  page,
}) => {
  const local = { allow: false }
  await openCloud(page, "session", local)
  const runOn = page.getByRole("group", { name: "Run on" })
  await pillOf(page).click()
  await expect(sentOf(page)).toBeVisible()
  await expect(runOn).toHaveCount(0)
  local.allow = true
  await page.reload()
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await pillOf(page).click()
  await expect(runOn.getByRole("button", { name: /^This (Mac|computer)$/ })).toHaveAttribute("aria-pressed", "true")
  await runOn.getByRole("button", { name: "Cloud computer", exact: true }).click()
  await expect(page.getByRole("dialog").getByRole("textbox", { name: "What should Vector do?" })).toBeVisible()
})

test("flag on: a new session meant for the cloud computer can come back once Vector Local shuts it", async ({
  page,
}) => {
  const local = { allow: true }
  const changed = await openCloud(page, "draft", local)
  const runOn = page.getByRole("group", { name: "Run on" })
  await pillOf(page).click()
  await runOn.getByRole("button", { name: "Cloud computer", exact: true }).click()
  await expect(pillOf(page)).toHaveAccessibleName(/^Cloud computer, Vector Local: your network/)
  await expect(pillOf(page)).toBeFocused()
  local.allow = false
  changed()
  await pillOf(page).click()
  await expect(runOn.getByRole("button", { name: "Cloud computer", exact: true })).toBeDisabled()
  await runOn.getByRole("button", { name: /^This (Mac|computer)$/ }).click()
  await expect(pillOf(page)).toHaveAccessibleName(/^This (Mac|computer), Vector Local: your network/)
})

test("flag on: on Vector Local the place button opens what the session sent, over the message box's left edge", async ({
  page,
}) => {
  await open(page, { local: true, sent: {} })
  await pillOf(page).click()
  const popover = sentOf(page)
  await expect(popover.getByRole("listitem")).toHaveText([
    "Model calls: 14 to gpu-box:8000",
    "Web: 2 pages, 3 other hosts they loaded, 1 search",
    "Memory sent: 2 repository excerpts, all to gpu-box:8000",
    "Blocked: 1 (Web reads 1)",
    "Including 4 helper requests",
  ])
  await expect
    .poll(async () => {
      const at = await rect(popover)
      const box = await rect(boxOf(page))
      return { width: at.width, left: Math.abs(at.left - box.left) < 0.1, gap: Math.round(box.top - at.bottom) }
    })
    .toEqual({ width: 320, left: true, gap: 8 })
  expect(await old(popover)).toBe(0)
  // Escape closes it and hands the focus back to the pill; a click beside it closes it too.
  await page.keyboard.press("Escape")
  await expect(popover).toHaveCount(0)
  await expect(pillOf(page)).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(popover).toBeVisible()
  await page.mouse.click(900, 60)
  await expect(popover).toHaveCount(0)
})

for (const link of ["What Vector sent", "What Vector Local covers"])
  for (const by of ["mouse", "keyboard"])
    test(`flag on: "${link}" opens by ${by}`, async ({ page }) => {
      await open(page, { local: true, sent: {} })
      if (by === "mouse") {
        await pillOf(page).click()
        await sentOf(page).getByRole("button", { name: link, exact: true }).click()
      }
      if (by === "keyboard") {
        await pillOf(page).focus()
        await page.keyboard.press("Enter")
        await expect(sentOf(page)).toBeVisible()
        await sentOf(page).getByRole("button", { name: link, exact: true }).focus()
        await page.keyboard.press("Enter")
      }
      await expect(sentOf(page)).toHaveCount(0)
      const dialog = page.getByRole("dialog", { name: link, exact: true })
      await expect(dialog).toBeVisible()
      // The focus is in the dialog, not back behind it.
      await expect.poll(() => dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true)
    })

test("flag on: Settings opens the settings of Vector Local, by mouse and by keyboard", async ({ page }) => {
  await open(page, { local: true, sent: {} })
  const settings = page.locator('[data-vxs-settings="root"]')
  const title = settings.getByRole("heading", { level: 1, name: "Vector Local", exact: true })
  await pillOf(page).click()
  await sentOf(page).getByRole("button", { name: "Settings", exact: true }).click()
  await expect(title).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(settings).toHaveCount(0)
  await pillOf(page).focus()
  await page.keyboard.press("Enter")
  await sentOf(page).getByRole("button", { name: "Settings", exact: true }).press("Enter")
  await expect(title).toBeVisible()
})

test("flag on: Enter held on the pill opens the popover and presses nothing in it", async ({ page }) => {
  await open(page, { local: true, sent: {} })
  await pillOf(page).focus()
  await page.keyboard.down("Enter")
  await expect(sentOf(page)).toBeFocused()
  for (const _ of [1, 2, 3]) await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await expect(sentOf(page)).toBeVisible()
  await expect(page.getByRole("dialog")).toHaveCount(1)
  // The links are the next stops.
  for (const name of ["What Vector sent", "What Vector Local covers", "Settings"]) {
    await page.keyboard.press("Tab")
    await expect(sentOf(page).getByRole("button", { name, exact: true })).toBeFocused()
  }
})

test("flag on: the counters are read while the popover is open, and not after it", async ({ page }) => {
  const reads: string[] = []
  page.on("request", (request) => {
    if (/\/local\/egress\/summary/.test(request.url())) reads.push(request.url())
  })
  await open(page, { local: true, sent: {} })
  await expect(pillOf(page)).toBeVisible()
  expect(reads).toEqual([])
  await pillOf(page).click()
  await expect(sentOf(page).getByRole("listitem")).toHaveCount(5)
  // Every four seconds.
  await expect.poll(() => reads.length).toBeGreaterThan(1)
  await page.keyboard.press("Escape")
  await expect(sentOf(page)).toHaveCount(0)
  const read = reads.length
  await page.waitForTimeout(4_500)
  expect(reads).toHaveLength(read)
})

test("flag on: on a new session the popover is about this Vector, in every word", async ({ page }) => {
  await open(page, { local: true, sent: {} }, { route: "new-session" })
  await pillOf(page).click()
  const popover = page.getByRole("dialog", { name: "Vector Local, this Vector", exact: true })
  await expect(popover.getByRole("list", { name: "What this Vector sent" })).toBeVisible()
  await expect(popover.locator('[data-slot="about"]')).toHaveText("This Vector")
  await expect(popover.getByRole("button", { name: "What Vector sent" })).toHaveAttribute(
    "title",
    "The network log for this Vector",
  )
})

test("flag on: the popover says who set Vector Local, what waits for the person and that there are no counters", async ({
  page,
}) => {
  await open(page, { local: true, sent: { lock: true, held: ["turns it off"], counters: "none" } })
  await expect(pillOf(page)).toHaveAttribute("data-locked", "")
  await expect(pillOf(page).getByRole("img", { name: "A change waits for you" })).toBeVisible()
  await pillOf(page).click()
  const popover = sentOf(page)
  await expect(popover).toContainText("Set by your company. Ask your administrator to change it.")
  await expect(popover).toContainText("No counters yet.")
  await expect(popover).toContainText(
    "A change to your config would loosen Vector Local: it turns it off. It waits for you in Settings.",
  )
})

test("flag on: while the counters are read the popover says so and the session stays on the page", async ({ page }) => {
  await open(page, { local: true, sent: { counters: "slow" } })
  await pillOf(page).click()
  await expect(sentOf(page)).toContainText("Reading the counters…")
  await expect(boxOf(page)).toBeVisible()
})

for (const seed of [
  { width: 1000, height: 700, sidebar: 228 },
  { width: 1000, height: 700, sidebar: 460 },
  { width: 1000, height: 320, sidebar: 228 },
])
  test(`flag on: the popover fits ${seed.width}x${seed.height} with the sidebar at ${seed.sidebar}`, async ({
    page,
  }) => {
    await open(page, { local: true, sent: { lock: true, held: ["turns it off"] } }, seed)
    await pillOf(page).click()
    await expect(sentOf(page).getByRole("listitem")).toHaveCount(5)
    await expectInside(page, sentOf(page))
    const settings = sentOf(page).getByRole("button", { name: "Settings", exact: true })
    await settings.scrollIntoViewIfNeeded()
    await expect(settings).toBeInViewport({ ratio: 1 })
  })

// ---- Flag off ----

test("flag off: today's three surfaces are what opens", async ({ page }) => {
  await open(page, { local: true, sent: {} }, { on: false })
  await pillOf(page).click()
  await expect(page.locator('[data-component="local-popover"]')).toBeVisible()
  await page.keyboard.press("Escape")
  await page.keyboard.press("Meta+Shift+P")
  await page.getByRole("dialog").locator("input").fill("Manage models")
  await page.getByRole("dialog").getByText("Manage models", { exact: true }).click()
  await expect(page.locator('[data-slot="manage-models-scroll"]')).toBeVisible()
  await expect(page.locator("[data-vxs-models]")).toHaveCount(0)
})

test("flag off: Manage models and Settings say which free models may train on prompts", async ({ page }) => {
  await open(page, {}, { on: false })
  const label = "May train on your prompts"
  const says = async (place: Locator) => {
    const row = (name: string) => place.locator('[data-component="settings-v2-row"]').filter({ hasText: name })
    await expect(row("North Coder")).toContainText(label)
    await expect(row("Harbor Code")).toBeVisible()
    await expect(row("Harbor Code")).not.toContainText(label)
  }
  await page.keyboard.press("Meta+Shift+P")
  await page.getByRole("dialog").locator("input").fill("Manage models")
  await page.getByRole("dialog").getByText("Manage models", { exact: true }).click()
  await says(page.locator('[data-slot="manage-models-scroll"]'))
  await page.keyboard.press("Escape")
  await says(await openSettings(page, "Default models"))
})

test("flag off: the training question is today's dialog", async ({ page }) => {
  await ask(page, { on: false })
  await expect(page.locator('[data-component="free-model-training"]')).toBeVisible()
  await expect(page.locator("[data-vxs-models]")).toHaveCount(0)
})
