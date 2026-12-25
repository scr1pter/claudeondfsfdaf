// The message box tells the engine its mode (Manual, Full access) before anything it sends, in both designs. The engine
// is a mock here; acceptance/smoke/manual.spec.ts does the same against the real one, with the questions it asks.
// Run: bunx playwright test e2e/regression/manual-mode.spec.ts
import { expect, test, type Page } from "@playwright/test"
import { seedSignature } from "../signature/flag"
import { installScenario, WARN_ID, type Scenario } from "../tools/signature-scenarios/base"
import composer from "../tools/signature-scenarios/composer"
import docks from "../tools/signature-scenarios/session-docks"

type Options = {
  on: boolean
  capabilities?: Record<string, unknown>
  globalConfig?: Record<string, unknown>
  /** Answers the mode call itself instead of the mock. */
  refuse?: () => boolean
  /** What the mode call waits for before it is answered. */
  hold?: () => Promise<void> | undefined
  /** What stands in the conversation; without it, an empty message box. */
  scenario?: Scenario
}

/** What reached the engine, in order: `mode manual`, `prompt Hello`, `resume ses_stopped`. */
async function open(page: Page, options: Options) {
  const setup = options.scenario ?? composer({})
  const seen: string[] = []
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(
    page,
    {
      ...setup,
      mock: {
        ...setup.mock,
        capabilities: options.capabilities,
        globalConfig: options.globalConfig ?? setup.mock.globalConfig,
      },
    },
    test.info().project.use.baseURL ?? "http://127.0.0.1:3000",
  )
  await page.route(new RegExp(`/session/${WARN_ID}/(mode|prompt_async|tasks/resume)(?:\\?|$)`), async (route) => {
    const body = route.request().postDataJSON()
    if (body.mode) seen.push(`mode ${body.mode}`)
    if (body.parts) seen.push(`prompt ${body.parts[0].text}`)
    if (body.taskIDs) seen.push(`resume ${body.taskIDs.join()}`)
    if (body.mode) await options.hold?.()
    if (!body.mode || !options.refuse?.()) return route.fallback()
    return route.fulfill({
      status: 403,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ message: "no" }),
    })
  })
  await seedSignature(page, { on: options.on, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  return seen
}

const editor = (page: Page) => page.locator('[data-component="prompt-input"]')
const chip = (page: Page) => page.locator('[data-action="prompt-mode"]').filter({ visible: true })

async function send(page: Page, text: string) {
  await editor(page).click()
  await page.keyboard.type(text)
  await page.keyboard.press("Enter")
}

/** The rows of the Mode menu: radio rows in the new design, buttons in today's. */
async function rows(page: Page, on: boolean) {
  await chip(page).click()
  return on
    ? page.getByRole("menu", { name: "Mode", exact: true }).getByRole("menuitemradio")
    : page.getByRole("group", { name: "Mode", exact: true }).getByRole("button")
}

for (const on of [true, false])
  test.describe(on ? "the message box in the new design" : "the message box with the switch off", () => {
    test("tells the engine its mode before the message, and each change after it", async ({ page }) => {
      const seen = await open(page, { on, capabilities: { permissionMode: true } })
      const options = await rows(page, on)
      await expect(options.first()).toContainText("Ask before editing files or running commands")
      await page.keyboard.press("Escape")
      await send(page, "One")
      await expect.poll(() => seen).toEqual(["mode manual", "prompt One"])
      await (await rows(page, on)).last().click()
      await expect(chip(page)).toContainText("Full access")
      await expect.poll(() => seen).toEqual(["mode manual", "prompt One", "mode full"])
      await send(page, "Two")
      // Told again with every message: another window may have changed it while this one heard nothing.
      await expect.poll(() => seen).toEqual(["mode manual", "prompt One", "mode full", "mode full", "prompt Two"])
    })

    test("tells every pick at once, and keeps the old mode with a busy mark until the engine took it", async ({
      page,
    }) => {
      const engine: { answers?: Promise<void>; refuses: boolean } = { refuses: false }
      const seen = await open(page, {
        on,
        capabilities: { permissionMode: true },
        hold: () => engine.answers,
        refuse: () => engine.refuses,
      })
      await expect(chip(page)).not.toHaveAttribute("aria-busy")
      // Nobody has sent here, and the box says Manual already: the engine hears of the pick all the same.
      await (await rows(page, on)).first().click()
      await expect.poll(() => seen).toEqual(["mode manual"])

      const first = Promise.withResolvers<void>()
      engine.answers = first.promise
      await (await rows(page, on)).last().click()
      await expect(chip(page)).toHaveAttribute("aria-busy", "true")
      await expect(chip(page)).toHaveAttribute("title", "Switching to Full access…")
      await expect(chip(page)).toContainText("Manual")
      first.resolve()
      await expect(chip(page)).toContainText("Full access")
      await expect(chip(page)).not.toHaveAttribute("aria-busy")

      const second = Promise.withResolvers<void>()
      engine.answers = second.promise
      engine.refuses = true
      await (await rows(page, on)).first().click()
      await expect(chip(page)).toHaveAttribute("title", "Switching to Manual…")
      await expect(chip(page)).toContainText("Full access")
      second.resolve()
      await expect(page.getByText("Vector could not change the mode")).toBeVisible()
      await expect(chip(page)).toContainText("Full access")
      await expect(chip(page)).not.toHaveAttribute("aria-busy")
      expect(seen).toEqual(["mode manual", "mode full", "mode manual"])
    })

    test("keeps the words when the engine does not take the mode", async ({ page }) => {
      const refuse = { mode: true }
      const seen = await open(page, { on, capabilities: { permissionMode: true }, refuse: () => refuse.mode })
      await send(page, "One")
      await expect(page.getByText("Vector could not change the mode")).toBeVisible()
      await expect(editor(page)).toHaveText("One")
      expect(seen).toEqual(["mode manual"])
      refuse.mode = false
      await editor(page).click()
      await page.keyboard.press("Enter")
      await expect.poll(() => seen).toEqual(["mode manual", "mode manual", "prompt One"])
      await expect(editor(page)).toHaveText("")
    })

    test("promises no question where the engine knows no modes, and still sends", async ({ page }) => {
      const seen = await open(page, { on })
      const options = await rows(page, on)
      await expect(options.first()).toContainText("Ask only where your permission settings say so")
      await page.keyboard.press("Escape")
      await send(page, "One")
      await expect.poll(() => seen).toEqual(["prompt One"])
    })

    test("does not promise to ask before each one where the person's own settings allow some", async ({ page }) => {
      await open(page, {
        on,
        capabilities: { permissionMode: true },
        globalConfig: { permission: { bash: { "git status*": "allow" } } },
      })
      await expect((await rows(page, on)).first()).toContainText("Ask only where your permission settings say so")
    })

    test("says Full access where the person's own settings allow everything", async ({ page }) => {
      const seen = await open(page, {
        on,
        capabilities: { permissionMode: true },
        globalConfig: { permission: { "*": "allow" } },
      })
      await expect(chip(page)).toContainText("Full access")
      const options = await rows(page, on)
      await expect(options.first()).toContainText("Your settings file allows everything without asking")
      await expect(options.first()).toBeDisabled()
      await page.keyboard.press("Escape")
      await send(page, "One")
      await expect.poll(() => seen).toEqual(["prompt One"])
    })
  })

// Nobody has sent from the message box in these conversations yet: they are from before the engine knew modes, or an
// automation's. What goes on in them runs in the mode the box shows, as a message from it would.
const goesOn = [
  {
    name: "a run that stopped at its limit",
    scenario: { budget: true },
    press: (page: Page) => page.getByRole("button", { name: "Continue with a new step limit" }),
    starts: "prompt Continue from where you stopped.",
  },
  {
    name: "subagents a restart stopped",
    scenario: { interrupted: true },
    press: (page: Page) => page.getByRole("button", { name: /^Resume/ }),
    starts: "resume ses_stopped",
  },
  {
    name: "a queue that was paused",
    scenario: { queue: "paused" as const },
    press: (page: Page) => page.getByRole("button", { name: /^Resume/ }),
    starts: "prompt Also check the Settings search box",
  },
]
for (const on of [true, false])
  for (const item of goesOn)
    test(`${item.name} goes on in the mode the box shows, ${on ? "in the new design" : "with the switch off"}`, async ({
      page,
    }) => {
      const refuse = { mode: true }
      const scenario = docks(item.scenario)
      const seen = await open(page, {
        on,
        scenario,
        capabilities: { ...scenario.mock.capabilities, permissionMode: true },
        refuse: () => refuse.mode,
      })
      await expect(chip(page)).toContainText("Manual")
      await item.press(page).click()
      await expect(page.getByText("Vector could not change the mode")).toBeVisible()
      expect(seen).toEqual(["mode manual"])
      refuse.mode = false
      await item.press(page).click()
      await expect.poll(() => seen).toEqual(["mode manual", "mode manual", item.starts])
    })
