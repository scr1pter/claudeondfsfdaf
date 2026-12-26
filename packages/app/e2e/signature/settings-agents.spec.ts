// Settings, Usage, Agents and Vectorscope (U42A, U42B): every control reads and writes what today's page does, and what
// it saved is there after a reload. The account, the engine and its answers are fakes (signature-scenarios/
// settings-usage.ts); nothing here reaches an account, a provider or a review. F9 opens Settings.
// Needs a development server. Run: bunx playwright test e2e/signature/settings-agents.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, { usageConfig } from "../tools/signature-scenarios/settings-usage"
import { seedSignature } from "./flag"

type Options = NonNullable<Parameters<typeof scenario>[0]> & { width?: number }

const root = (page: Page) => page.locator('[data-vxs-settings="root"]')
const button = (page: Page, name: string) => root(page).getByRole("button", { name, exact: true })
const toggle = (page: Page, name: string) => root(page).getByRole("switch", { name, exact: true })

async function show(page: Page, path: string) {
  await page.goto(path)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  await page.keyboard.press("F9")
  await expect(root(page).getByRole("heading", { level: 1 })).toBeVisible()
}

/** Opens the page; `saves` fills with the body of every save the engine is sent. */
async function open(page: Page, options: Options) {
  const setup = scenario({ idle: true, ...options })
  const saves: unknown[] = []
  page.on("request", (request) => {
    if (request.method() === "PATCH" && new URL(request.url()).pathname === "/global/config")
      saves.push(request.postDataJSON())
  })
  await page.setViewportSize({ width: options.width ?? 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: true,
    storage: {
      ...setup.storage,
      "vector.global.dat:shell.sidebar": JSON.stringify({ mode: "expanded", width: 383 }),
    },
  })
  await show(page, setup.paths.session)
  return { saves, reload: () => show(page, setup.paths.session) }
}

const reviewable = {
  settings: "review",
  capabilities: { vectorscopeSettings: true },
  config: { experimental: { vectorscope: true }, agent: { vectorscope: { model: "missing/old", variant: "old" } } },
}

test("usage shows Codium in percent only, and the own tokens beside it", async ({ page }) => {
  await open(page, { settings: "usage", usage: "mixed" })
  await expect(root(page).getByText("36% used · 64% left")).toBeVisible()
  await expect(root(page).getByText("12% · resets 4:00 PM")).toBeVisible()
  await expect(root(page).getByText("1.5M + Codium")).toBeVisible()
  await expect(root(page).getByText("Coder Large")).toBeVisible()
  // The plan's own section has no amount of any kind.
  const codium = root(page).getByRole("region", { name: "Vector Codium" })
  expect(await codium.innerText()).not.toMatch(/\$\s?\d|\d[\d.,]*\s*[KMB]?\s*(tokens|credits)/i)
})

test("the usage alert is saved and asks nothing of the engine", async ({ page }) => {
  const app = await open(page, { settings: "usage" })
  const alert = root(page).getByRole("checkbox", { name: /Notify me when 80%/ })
  await expect(alert).not.toBeChecked()
  await alert.press("Space")
  await expect(alert).toBeChecked()
  // `seedSignature` writes the starting settings before every load, so the reload reads what was saved here.
  const saved = await page.evaluate(() => localStorage.getItem("settings.v3"))
  expect(JSON.parse(saved!)).toMatchObject({ codium: { alert80: true } })
  await page.addInitScript((value) => localStorage.setItem("settings.v3", value), saved!)
  await app.reload()
  await expect(alert).toBeChecked()
  expect(app.saves).toEqual([])
})

test("each square counts its day, its week or all so far", async ({ page }) => {
  await open(page, { settings: "usage" })
  const group = root(page)
    .getByRole("radiogroup", { name: "Each square counts" })
    .or(root(page).getByRole("group", { name: "Each square counts" }))
  await group.getByText("All so far").click()
  await expect(root(page).locator("[data-vxs-usage]")).toContainText("Hold the pointer over a square")
  await expect(
    group.locator('[aria-checked="true"], [aria-pressed="true"], [data-checked], :checked').first(),
  ).toBeAttached()
})

for (const usage of ["none", "failed"] as const)
  test(`usage says so when the engine's counts are ${usage}`, async ({ page }) => {
    await open(page, { settings: "usage", usage })
    await expect(root(page).getByText("36% used · 64% left")).toBeVisible()
    await expect(root(page).getByText("NaN")).toHaveCount(0)
    await expect(root(page).getByText("undefined")).toHaveCount(0)
  })

test("switches save the same patch as today and are there after a reload", async ({ page }) => {
  const app = await open(page, { settings: "subagents" })
  await expect(toggle(page, "Performance specialist")).not.toBeChecked()
  await toggle(page, "General subagents").press("Space")
  await expect.poll(() => app.saves).toEqual([{ agent: { general: { disable: true } } }])
  await toggle(page, "Performance specialist").press("Space")
  await expect.poll(() => app.saves.length).toBe(2)
  expect(app.saves[1]).toEqual({ agent: { performance: { disable: false } } })
  await app.reload()
  await expect(toggle(page, "General subagents")).not.toBeChecked()
  await expect(toggle(page, "Performance specialist")).toBeChecked()
})

test("turning every specialist off says who does the work", async ({ page }) => {
  await open(page, { settings: "subagents" })
  await toggle(page, "Subagent specialists").press("Space")
  await expect(root(page).getByText("Specialists are off, so the agent does this work itself.")).toBeVisible()
  await expect(toggle(page, "Explore specialist")).not.toBeChecked()
})

test("limits save as they are picked, a typed one is checked, and defaults come back", async ({ page }) => {
  const app = await open(page, { settings: "subagents" })
  const control = (name: string) => root(page).getByRole("button", { name: new RegExp(`^${name} `) })
  await control("At once").click()
  await page.getByRole("menuitemradio", { name: /^4/ }).click()
  await expect.poll(() => app.saves.length).toBe(1)
  expect(app.saves[0]).toEqual({ budget: { subagents: { running: 4 } } })

  await control("Per request").click()
  await page.getByRole("menuitemradio", { name: /^Other/ }).click()
  const field = root(page).getByRole("textbox", { name: "Per request" })
  await expect(field).toBeFocused()
  await field.fill("0")
  await field.press("Enter")
  await expect(root(page).getByRole("alert")).toBeVisible()
  expect(app.saves).toHaveLength(1)
  await field.fill("20")
  await field.press("Enter")
  await expect.poll(() => app.saves.length).toBe(2)
  expect(app.saves[1]).toEqual({ budget: { subagents: { per_request: 20 } } })
  await expect(control("Per request")).toBeFocused()

  await app.reload()
  await expect(control("At once")).toContainText("4")
  await expect(control("Per request")).toContainText("20")
  await button(page, "Reset to defaults").click()
  await expect(control("Per request")).toContainText("32")
  await expect(button(page, "Reset to defaults")).toHaveCount(0)
})

test("Escape leaves the typed limit and not Settings", async ({ page }) => {
  await open(page, { settings: "subagents" })
  await root(page)
    .getByRole("button", { name: /^At once / })
    .click()
  await page.getByRole("menuitemradio", { name: /^Other/ }).click()
  await root(page).getByRole("textbox", { name: "At once" }).press("Escape")
  await expect(root(page).getByRole("button", { name: /^At once / })).toBeFocused()
})

test("with work running a switch asks first", async ({ page }) => {
  const app = await open(page, { settings: "subagents", idle: false })
  await toggle(page, "General subagents").press("Space")
  const dialog = page.getByRole("alertdialog")
  await expect(dialog).toBeVisible()
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(dialog).toHaveCount(0)
  expect(app.saves).toEqual([])
  await expect(toggle(page, "General subagents")).toBeChecked()
})

test("two changes at once with work running ask one after the other", async ({ page }) => {
  const app = await open(page, { settings: "subagents", idle: false })
  // Both in one tick: the second comes before the first question is on screen.
  await expect(toggle(page, "Test specialist")).toBeChecked()
  await root(page).evaluate((node) =>
    ["Review specialist", "Test specialist"].forEach((name) => {
      const item = node.querySelector<HTMLElement>(`[role="switch"][aria-label="${name}"]`)!
      item.focus()
      item.click()
    }),
  )
  const dialog = page.getByRole("alertdialog")
  await expect(dialog).toContainText("Review")
  await dialog.getByRole("button", { name: "Turn off anyway" }).click()
  await expect(dialog).toContainText("Test")
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(() => app.saves).toEqual([{ agent: { review: { disable: true } } }])
  await expect(toggle(page, "Test specialist")).toBeFocused()
  await expect(toggle(page, "Review specialist")).not.toBeChecked()
  await expect(toggle(page, "Test specialist")).toBeChecked()
})

test("the focus goes back to a limit's menu after Save anyway, and after Cancel", async ({ page }) => {
  const app = await open(page, { settings: "subagents", idle: false })
  const menu = root(page).getByRole("button", { name: /^At once / })
  const pick = async (answer: string) => {
    await menu.click()
    await page.getByRole("menuitemradio", { name: /^4/ }).click()
    await page.getByRole("alertdialog").getByRole("button", { name: answer }).press("Enter")
    await expect(page.getByRole("alertdialog")).toHaveCount(0)
  }
  await pick("Cancel")
  await expect(menu).toBeFocused()
  expect(app.saves).toEqual([])
  await pick("Save anyway")
  await expect.poll(() => app.saves).toEqual([{ budget: { subagents: { running: 4 } } }])
  await expect(menu).toContainText("4")
  await expect(menu).toBeFocused()
})

test("a limit's menu keeps the focus while a slow save runs, and does not open", async ({ page }) => {
  const app = await open(page, { settings: "subagents" })
  const answer = Promise.withResolvers<void>()
  await page.route("**/global/config*", async (route) => {
    if (route.request().method() === "PATCH") await answer.promise
    await route.fallback()
  })
  const menu = root(page).getByRole("button", { name: /^At once / })
  await menu.click()
  await page.getByRole("menuitemradio", { name: /^4/ }).click()
  await expect.poll(() => app.saves.length).toBe(1)
  await expect(menu).toBeFocused()
  await menu.press("Enter")
  await expect(menu).toHaveAttribute("aria-expanded", "false")
  answer.resolve()
  await expect(menu).toContainText("4")
  await expect(menu).toBeFocused()
  await menu.press("Enter")
  await expect(page.getByRole("menuitemradio", { name: /^4/ })).toBeFocused()
})

test("a switch whose question starts a slow save has the focus again when it is saved", async ({ page }) => {
  await open(page, { settings: "subagents", idle: false })
  const engine = Promise.withResolvers<void>()
  await page.route(/\/global\/config(?:\?|$)/, async (route) => {
    if (route.request().method() === "PATCH") await engine.promise
    return route.fallback()
  })
  const workflows = toggle(page, "Workflows")
  await workflows.press("Space")
  await page.getByRole("alertdialog").getByRole("button", { name: "Save anyway" }).press("Enter")
  await expect(page.getByRole("alertdialog")).toHaveCount(0)
  await expect(workflows).toBeDisabled()
  // Longer than the frame looks for the place the keyboard goes back to.
  await page.waitForTimeout(800)
  engine.resolve()
  await expect(workflows).toBeEnabled()
  await expect(workflows).toBeFocused()
})

for (const [when, wait] of [
  ["at once", 0],
  ["after a while", 800],
] as const)
  test(`the end of a slow save takes the keyboard from nobody who reads on, ${when}`, async ({ page }) => {
    await open(page, { settings: "subagents", idle: false })
    const engine = Promise.withResolvers<void>()
    await page.route(/\/global\/config(?:\?|$)/, async (route) => {
      if (route.request().method() === "PATCH") await engine.promise
      return route.fallback()
    })
    const asked = toggle(page, "Workflows")
    await asked.press("Space")
    await page.getByRole("alertdialog").getByRole("button", { name: "Save anyway" }).press("Enter")
    await expect(page.getByRole("alertdialog")).toHaveCount(0)
    await expect(asked).toBeDisabled()
    const content = page.locator('[data-vxs-settings="content"]')
    await expect(content).toBeFocused()
    await page.keyboard.press("End")
    await page.waitForTimeout(wait)
    engine.resolve()
    await expect(asked).toBeEnabled()
    await page.waitForTimeout(700)
    await expect(content).toBeFocused()
  })

test("a button that is gone after its slow save leaves the keyboard on the page, not nowhere", async ({ page }) => {
  await open(page, {
    settings: "subagents",
    idle: false,
    config: { ...usageConfig, budget: { subagents: { running: 4 } } },
  })
  const engine = Promise.withResolvers<void>()
  await page.route(/\/global\/config(?:\?|$)/, async (route) => {
    if (route.request().method() === "PATCH") await engine.promise
    return route.fallback()
  })
  const reset = button(page, "Reset to defaults")
  await reset.press("Enter")
  await page.getByRole("alertdialog").getByRole("button", { name: "Save anyway" }).press("Enter")
  await expect(page.getByRole("alertdialog")).toHaveCount(0)
  await expect(reset).toBeDisabled()
  // Longer than the frame looks for the place the keyboard goes back to.
  await page.waitForTimeout(800)
  engine.resolve()
  await expect(reset).toHaveCount(0)
  await expect(page.locator('[data-vxs-settings="content"]')).toBeFocused()
})

test("workflows and the question before a run are the same setting here and on the Playbooks page", async ({
  page,
}) => {
  const app = await open(page, { settings: "subagents" })
  const before = root(page).getByRole("button", { name: /^Before a run / })
  await expect(before).toContainText("Wait for my approval")
  await before.click()
  await page.getByRole("menuitemradio", { name: "Start right away" }).click()
  await expect.poll(() => app.saves).toEqual([{ permission: { workflow: "allow" } }])
  await expect(before).toBeFocused()

  // The Playbooks page has it at once, with no reload, and what changes there is here at once.
  await button(page, "Open").first().click()
  await expect(page).toHaveURL(/\/place\/settings\/playbooks$/)
  await expect(before).toContainText("Run within these limits without asking")
  await toggle(page, "Workflows").press("Space")
  await expect.poll(() => app.saves.length).toBe(2)
  // By the navigation: Settings is one step of the browser's history, whose Back leads out of it.
  await page
    .getByRole("navigation", { name: "Settings pages" })
    .getByRole("button", { name: "Agents", exact: true })
    .click()
  await expect(root(page).getByRole("heading", { name: "Limits" })).toBeVisible()
  await expect(toggle(page, "Workflows")).not.toBeChecked()
  await expect(before).toBeDisabled()

  await app.reload()
  await expect(toggle(page, "Workflows")).not.toBeChecked()
  await toggle(page, "Workflows").press("Space")
  await expect(toggle(page, "Workflows")).toBeChecked()
  await expect(before).toBeEnabled()
  // Off and ask or allow are one setting in the engine, so on starts at the default again, as in today's app.
  await expect(before).toContainText("Wait for my approval")
  expect(app.saves.slice(1)).toMatchObject([{ permission: { workflow: "deny" } }, { permission: { workflow: "ask" } }])
})

test("a pick made while workflows are being turned off does not turn them on again", async ({ page }) => {
  const app = await open(page, { settings: "subagents", idle: false, capabilities: { backgroundShells: true } })
  // Both changes are made before the check for running commands answers, so both questions wait.
  const asked = Promise.withResolvers<void>()
  const answer = Promise.withResolvers<void>()
  await page.route(/\/experimental\/session\/[^/]+\/tasks\?.*limit=1\b/, async (route) => {
    asked.resolve()
    await answer.promise
    await route.fulfill({ json: { tasks: [], shells: [] } })
  })
  await toggle(page, "Workflows").press("Space")
  await asked.promise
  await root(page)
    .getByRole("button", { name: /^Before a run / })
    .click()
  await page.getByRole("menuitemradio", { name: "Start right away" }).click()
  answer.resolve()
  const dialog = page.getByRole("alertdialog")
  await expect(dialog).toContainText("Turn workflows off?")
  await dialog.getByRole("button", { name: "Save anyway" }).press("Enter")
  await expect(dialog).toContainText("Change when workflows ask?")
  await dialog.getByRole("button", { name: "Save anyway" }).press("Enter")
  await expect(dialog).toHaveCount(0)
  await expect(toggle(page, "Workflows")).not.toBeChecked()
  await page.waitForTimeout(500)
  expect(app.saves).toMatchObject([{ permission: { workflow: "deny" } }])
})

test("a typed workflow limit stays when Before a run changes, a decimal comma is refused, and Reset says what it keeps", async ({
  page,
}) => {
  const app = await open(page, {
    settings: "playbooks",
    config: { ...usageConfig, budget: { workflow: { max_agents: 50, usd: 5 } } },
  })
  const limits = root(page).getByRole("group", { name: "Workflow limits" })
  const spend = limits.getByRole("textbox", { name: "Spend per run (USD)" })
  await expect(spend).toHaveValue("5")
  await spend.fill("0,50")
  await root(page)
    .getByRole("button", { name: /^Before a run/ })
    .click()
  await page.getByRole("menuitemradio", { name: "Run within these limits without asking" }).click()
  await expect.poll(() => app.saves).toEqual([{ permission: { workflow: "allow" } }])
  await expect(root(page).getByRole("button", { name: /^Before a run/ })).toContainText("Run within")
  await expect(spend).toHaveValue("0,50")
  await button(page, "Save workflow limits").click()
  await expect(root(page).getByRole("alert")).toHaveText(
    "Spend per run (USD): Use a point for cents, as in 1.50, and commas only between thousands.",
  )
  expect(app.saves).toHaveLength(1)
  await spend.fill("0.50")
  await button(page, "Save workflow limits").click()
  await expect.poll(() => app.saves[1]).toEqual({ budget: { workflow: { usd: 0.5 } } })
  await expect(button(page, "Reset to defaults")).toHaveAccessibleDescription(
    "Reset to defaults keeps your spend and token limits.",
  )
})

test("workflows turned off as a tool show as off", async ({ page }) => {
  await open(page, { settings: "subagents", config: { ...usageConfig, tools: { workflow: false } } })
  await expect(toggle(page, "Workflows")).not.toBeChecked()
  await expect(root(page).getByRole("button", { name: /^Before a run / })).toBeDisabled()
})

test("a guest sees no limits, and an account without a plan no Codium ceiling", async ({ page }) => {
  await open(page, { settings: "subagents", guest: true })
  await expect(root(page).getByRole("heading", { name: "How subagents work" })).toBeVisible()
  await expect(root(page).getByRole("heading", { name: "Limits" })).toHaveCount(0)
  await page.unrouteAll({ behavior: "ignoreErrors" })
  await open(page, { settings: "subagents", codium: "none" })
  await expect(root(page).getByRole("heading", { name: "Limits" })).toBeVisible()
  await expect(root(page).getByText("Spend ceiling", { exact: true })).toHaveCount(0)
})

test("the link rows open Playbooks and Connected tools", async ({ page }) => {
  const app = await open(page, { settings: "subagents" })
  await expect(root(page).getByText("14 tools")).toBeVisible()
  await button(page, "Open").first().click()
  await expect(page).toHaveURL(/\/place\/settings\/playbooks$/)
  await app.reload()
  await button(page, "Open").nth(1).click()
  await expect(page).toHaveURL(/\/place\/connections$/)
  await expect(page.getByRole("heading", { level: 1, name: "Connected tools" })).toBeVisible()
})

test("Vectorscope saves the model, the variant and the switch together", async ({ page }) => {
  const app = await open(page, reviewable)
  await expect(root(page).getByRole("button", { name: "Model, Unavailable: missing/old" })).toBeVisible()
  await toggle(page, "Vectorscope reviews").press("Space")
  await button(page, "Discard").click()
  await expect(toggle(page, "Vectorscope reviews")).toBeChecked()
  await button(page, "Use default model").click()
  await toggle(page, "Vectorscope reviews").press("Space")
  expect(app.saves).toEqual([])
  await button(page, "Save").click()
  await expect(root(page).getByText("Vectorscope settings saved.")).toBeVisible()
  expect(app.saves).toEqual([{ agent: { vectorscope: { model: "", variant: "", disable: true } } }])
  await app.reload()
  await expect(toggle(page, "Vectorscope reviews")).not.toBeChecked()
  await expect(root(page).getByRole("button", { name: "Model, Default model" })).toBeVisible()
})

test("Vectorscope's model comes from the same picker as the composer's", async ({ page }) => {
  const app = await open(page, reviewable)
  await root(page)
    .getByRole("button", { name: /^Model, / })
    .click()
  await page.getByPlaceholder("Search models").fill("Haiku")
  await page.getByRole("dialog", { name: "Choose model" }).locator('[data-slot="row"]', { hasText: "Haiku" }).click()
  await expect(root(page).getByText("Your changes are not saved yet.")).toBeVisible()
  await expect(root(page).getByRole("button", { name: /^Model, .*Haiku/ })).toBeVisible()
  await root(page).getByRole("button", { name: "Variant Default", exact: true }).click()
  await page.getByRole("menuitemradio", { name: "high", exact: true }).click()
  await button(page, "Save").click()
  await expect
    .poll(() => app.saves)
    .toEqual([{ agent: { vectorscope: { model: "vector-plan/claude-haiku-5-5", variant: "high", disable: false } } }])
})

test("Vectorscope settings a company locked cannot be changed", async ({ page }) => {
  await open(page, { ...reviewable, config: { ...reviewable.config, locked: ["agent.vectorscope.model"] } })
  await expect(root(page).getByText("Your organization manages these settings.")).toBeVisible()
  await expect(toggle(page, "Vectorscope reviews")).toBeDisabled()
})

test("without them on this server, Vectorscope says who has these settings", async ({ page }) => {
  await open(page, { settings: "review", config: usageConfig })
  await expect(root(page).getByText("This server does not offer these settings.")).toBeVisible()
  await expect(root(page).getByRole("switch")).toHaveCount(0)
})

for (const width of [1052, 820])
  test(`the pages fit in a window of ${width} px`, async ({ page }) => {
    for (const options of [{ settings: "usage", usage: "mixed" as const }, { settings: "subagents" }, reviewable]) {
      await page.unrouteAll({ behavior: "ignoreErrors" })
      await open(page, { ...options, width })
      // Nothing reaches past the page's column, whether or not anything would scroll to show it.
      const overflow = await root(page).evaluate((node) => {
        const column = node.querySelector('[data-part="column"]')!.getBoundingClientRect()
        return (
          [...node.querySelectorAll('[data-part="column"] *')]
            // The 40 weeks scroll inside their own box.
            .filter((item) => !item.parentElement?.closest('[data-part="map"]'))
            .filter((item) => item.getBoundingClientRect().right > column.right + 1)
            .map((item) => item.getAttribute("data-part") ?? item.tagName)
        )
      })
      expect(overflow).toEqual([])
      await page.screenshot({ path: test.info().outputPath(`${options.settings}-${width}.png`) })
    }
  })
