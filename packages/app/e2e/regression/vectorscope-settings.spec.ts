import { expect, test, type Locator, type Page } from "../utils/test"
import { openSettings } from "../utils/app"
import { reply } from "../utils/mock-server"
import { port, provider, rootID, setup, type Setup } from "../utils/multiagent"

const card = (page: Page) => page.locator('[data-component="vectorscope-settings"]')
async function disableReviews(settings: Locator) {
  const enabled = settings.getByRole("switch", { name: "Enable VectorScope reviews", exact: true })
  await expect(enabled).toBeChecked()
  // Kobalte's visible control covers its native input. Exercise the ordinary
  // keyboard interaction instead of forcing a pointer through that control.
  await enabled.focus()
  await expect(enabled).toBeFocused()
  await enabled.press("Space")
  await expect(enabled).not.toBeChecked()
}
function engine(extra: Setup = {}): Setup {
  return {
    capabilities: { vectorscopeSettings: true, subagentLimits: true, workDelegation: true },
    globalConfig: {
      experimental: { vectorscope: true },
      agent: {
        review: { model: "generic/reviewer", disable: true },
        vectorscope: { model: "missing/old", variant: "old", disable: false },
      },
    },
    workflow: (request) => (request.action === "saved" ? { workflows: [] } : undefined),
    ...extra,
  }
}
async function catalog(page: Page) {
  const data = provider()
  data.all[0]!.models["maker/text"]!.variants = { high: { reasoningEffort: "high" }, low: { reasoningEffort: "low" } }
  await page.route(
    (url) => url.port === port && url.pathname === "/provider",
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify(data),
      }),
  )
}

const HIDDEN = ["default-off", "old-engine", "guest", "owner-check-error", "owner-check-malformed"] as const
/** The app of someone who has no VectorScope settings, with how often it asked whether they are the owner. */
async function hidden(page: Page, mode: (typeof HIDDEN)[number]) {
  let ownerProbes = 0
  const behavior = engine(
    mode === "default-off"
      ? { globalConfig: {} }
      : mode === "old-engine"
        ? { capabilities: { subagentLimits: true } }
        : mode === "guest"
          ? { workflow: () => reply(403, { name: "Forbidden", data: { message: "Owner only" } }) }
          : mode === "owner-check-error"
            ? { workflow: () => reply(500, { name: "UnknownError", data: { message: "Unavailable" } }) }
            : { workflow: () => ({ workflows: "malformed" }) },
  )
  const app = await setup(page, {
    ...behavior,
    workflow: (request) => {
      if (request.action === "saved") ownerProbes++
      return behavior.workflow?.(request)
    },
  })
  return { app, probes: () => ownerProbes }
}
/**
 * The mock's mutation capture intentionally excludes GET. Observe the actual owner probe `show` causes and let its
 * response reach Solid before asserting a negative gate, rather than passing while authorization is still pending.
 */
async function ownerChecked<T>(page: Page, show: () => Promise<T>) {
  const checked = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return url.port === port && url.pathname === "/experimental/workflow/saved"
  })
  const shown = await show()
  await (await checked).finished()
  await page.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  )
  return shown
}
/** The engine refuses the first save. */
async function refuseOnce(page: Page) {
  let failures = 0
  await page.route(
    (url) => url.port === port && url.pathname === "/global/config",
    async (route) => {
      if (route.request().method() !== "PATCH" || failures) return route.fallback()
      failures++
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ name: "UnknownError", data: { message: "The fixture refused the save." } }),
      })
    },
  )
  return () => failures
}

test.describe("the old design", () => {
  test.use({ design: "old" })

  for (const mode of HIDDEN)
    test(`VectorScope settings stay hidden for ${mode}`, async ({ page }) => {
      const { app, probes } = await hidden(page, mode)
      await ownerChecked(page, async () => {
        await app.open()
        const settings = await openSettings(page, "Agents")
        await expect(settings.getByRole("heading", { name: "Subagents", exact: true })).toBeVisible()
      })
      expect(probes()).toBeGreaterThan(0)
      await expect(card(page)).toHaveCount(0)
      expect(app.capture.config).toEqual([])
    })

  test("the owner saves a separate model, variant and disable setting only after confirming running work", async ({
    page,
  }, info) => {
    const app = await setup(page, engine({ status: { [rootID]: { type: "busy" } } }))
    let pageErrors = 0
    page.on("pageerror", () => pageErrors++)
    await catalog(page)
    await app.open()
    await openSettings(page, "Agents")
    const settings = card(page)
    await expect(settings).toBeVisible()
    await expect(settings.getByRole("button", { name: "VectorScope model", exact: true })).toContainText(
      "Unavailable: missing/old",
    )
    await settings.getByRole("button", { name: "VectorScope model", exact: true }).click()
    const picker = page.locator(".vector-model-popover")
    await expect(picker).toBeVisible()
    const anthropic = picker.getByRole("button", { name: "Anthropic, 1 model", exact: true })
    await expect(anthropic).toHaveAttribute("aria-expanded", "false")
    await anthropic.click()
    await expect(anthropic).toHaveAttribute("aria-expanded", "true")
    const chosen = picker.getByRole("menuitemradio", { name: /^Maker Text, Anthropic,/ })
    await expect(chosen).toHaveAttribute("data-option-key", "anthropic:maker/text")
    await expect(chosen).toContainText("Maker Text")
    await chosen.click()
    expect(pageErrors).toBe(0)
    await expect(settings.getByRole("button", { name: "VectorScope model", exact: true })).toContainText("Maker Text")
    await settings.locator('[data-component="select-v2"]').click()
    await page.getByRole("option", { name: "high", exact: true }).click()
    await disableReviews(settings)
    expect(app.capture.config).toEqual([])
    await settings.getByRole("button", { name: "Save VectorScope settings", exact: true }).click()
    const confirm = page.getByRole("dialog", { name: "Save VectorScope settings?", exact: true })
    await expect(confirm).toBeVisible()
    await confirm.getByRole("button", { name: "Cancel", exact: true }).click()
    expect(app.capture.config).toEqual([])
    await settings.getByRole("button", { name: "Save VectorScope settings", exact: true }).click()
    await confirm.getByRole("button", { name: "Save anyway", exact: true }).click()
    await expect(settings.getByRole("status")).toHaveText("VectorScope settings saved.")
    expect(app.capture.config).toEqual([
      { agent: { vectorscope: { model: "anthropic/maker/text", variant: "high", disable: true } } },
    ])
    await expect(settings.getByRole("button", { name: "Save VectorScope settings", exact: true })).toBeDisabled()
    expect(pageErrors).toBe(0)
    await page.screenshot({ path: info.outputPath("vectorscope-settings-saved.png") })
  })

  test("failed saves retain the draft and retry without showing an unsaved choice as committed", async ({ page }) => {
    const app = await setup(page, engine())
    const failures = await refuseOnce(page)
    await app.open()
    await openSettings(page, "Agents")
    const settings = card(page)
    await disableReviews(settings)
    await settings.getByRole("button", { name: "Save VectorScope settings", exact: true }).click()
    await expect(settings.getByRole("alert")).toBeVisible()
    await expect(settings.getByRole("status")).toHaveCount(0)
    await expect(settings.getByRole("switch", { name: "Enable VectorScope reviews", exact: true })).not.toBeChecked()
    await expect(settings.getByRole("button", { name: "Save VectorScope settings", exact: true })).toBeEnabled()
    expect(app.capture.config).toEqual([])
    await settings.getByRole("button", { name: "Save VectorScope settings", exact: true }).click()
    await expect(settings.getByRole("status")).toHaveText("VectorScope settings saved.")
    expect(failures()).toBe(1)
    expect(app.capture.config).toHaveLength(1)
  })

  test("discarding a draft writes nothing and default-model reset clears its variant without enabling reviews", async ({
    page,
  }) => {
    const app = await setup(
      page,
      engine({
        globalConfig: {
          experimental: { vectorscope: true },
          agent: { vectorscope: { model: "anthropic/maker/text", variant: "high", disable: true } },
        },
      }),
    )
    await catalog(page)
    await app.open()
    await openSettings(page, "Agents")
    const settings = card(page)
    await settings.getByRole("button", { name: "Use default model", exact: true }).click()
    await settings.getByRole("button", { name: "Discard changes", exact: true }).click()
    await expect(settings.getByRole("button", { name: "VectorScope model", exact: true })).toContainText("Maker Text")
    expect(app.capture.config).toEqual([])
    await settings.getByRole("button", { name: "Use default model", exact: true }).click()
    await settings.getByRole("button", { name: "Save VectorScope settings", exact: true }).click()
    await expect(settings.getByRole("status")).toHaveText("VectorScope settings saved.")
    expect(app.capture.config).toEqual([{ agent: { vectorscope: { model: "", variant: "", disable: true } } }])
  })

  test("organization-managed VectorScope fields cannot be changed", async ({ page }) => {
    const app = await setup(
      page,
      engine({
        globalConfig: {
          experimental: { vectorscope: true },
          agent: { vectorscope: { model: "anthropic/maker/text" } },
          locked: ["agent.vectorscope.model"],
        },
      }),
    )
    await app.open()
    await openSettings(page, "Agents")
    await expect(card(page)).toContainText("Your organization manages these settings.")
    await expect(card(page).getByRole("button", { name: "VectorScope model", exact: true })).toBeDisabled()
    await expect(card(page).getByRole("switch", { name: "Enable VectorScope reviews", exact: true })).toBeDisabled()
    expect(app.capture.config).toEqual([])
  })
})

// The new design has a page for it. The page has no row of its own: the Agents page has one that opens it.
test.describe("the new design", () => {
  test.use({ design: "new" })

  const reviews = (settings: Locator) => settings.getByRole("switch", { name: "Vectorscope reviews", exact: true })
  const model = (settings: Locator) => settings.getByRole("button", { name: /^Model, / })
  // The list of pages has a status of its own.
  const saved = (settings: Locator) =>
    settings.getByRole("region", { name: "Review model", exact: true }).getByRole("status")
  const press = (settings: Locator, name: string) => settings.getByRole("button", { name, exact: true })
  async function turnOff(settings: Locator) {
    await expect(reviews(settings)).toBeChecked()
    await reviews(settings).focus()
    await expect(reviews(settings)).toBeFocused()
    await reviews(settings).press("Space")
    await expect(reviews(settings)).not.toBeChecked()
  }

  async function openVectorscope(page: Page) {
    const settings = await openSettings(page, "Agents")
    await settings
      .getByRole("region", { name: "Vectorscope", exact: true })
      .getByRole("button", { name: "Open", exact: true })
      .click()
    await expect(page).toHaveURL(/\/place\/settings\/review$/)
    await expect(settings.getByRole("heading", { name: "Vectorscope", exact: true, level: 1 })).toBeVisible()
    return settings
  }

  for (const mode of HIDDEN)
    test(`Vectorscope settings stay hidden for ${mode}`, async ({ page }) => {
      const { app, probes } = await hidden(page, mode)
      const settings = await ownerChecked(page, async () => {
        await app.open()
        return openSettings(page, "Agents")
      })
      await expect(settings.getByRole("heading", { name: "Subagents", exact: true })).toBeVisible()
      expect(probes()).toBeGreaterThan(0)
      await expect(settings.getByRole("region", { name: "Vectorscope", exact: true })).toHaveCount(0)

      // The page still has its address, and says there who has the settings.
      const before = probes()
      await ownerChecked(page, () =>
        page.evaluate(() => {
          history.pushState({}, "", "/place/settings/review")
          dispatchEvent(new PopStateEvent("popstate"))
        }),
      )
      expect(probes()).toBeGreaterThan(before)
      await expect(settings.getByRole("heading", { name: "Vectorscope", exact: true, level: 1 })).toBeVisible()
      await expect(settings.getByText(/^This server does not offer these settings\./)).toBeVisible()
      await expect(settings.getByRole("switch")).toHaveCount(0)
      await expect(model(settings)).toHaveCount(0)
      expect(app.capture.config).toEqual([])
    })

  test("the owner saves a separate model, variant and disable setting only after confirming running work", async ({
    page,
  }, info) => {
    const app = await setup(page, engine({ status: { [rootID]: { type: "busy" } } }))
    let pageErrors = 0
    page.on("pageerror", () => pageErrors++)
    await catalog(page)
    await app.open()
    const settings = await openVectorscope(page)
    await expect(model(settings)).toHaveAccessibleName("Model, Unavailable: missing/old")
    // Nothing is changed yet, so there is nothing to save.
    await expect(press(settings, "Save")).toHaveCount(0)
    await model(settings).click()
    const picker = page.getByRole("dialog", { name: "Choose model", exact: true })
    await expect(picker.getByRole("textbox", { name: "Search models" })).toBeFocused()
    // The models of every provider with a key of one's own are one section here, open because it is the only one.
    const own = picker.getByRole("button", { name: "Your API key, 1 model", exact: true })
    await expect(own).toHaveAttribute("aria-expanded", "true")
    const chosen = picker.getByRole("button", { name: /^Maker Text, Anthropic,/ })
    await expect(chosen).toHaveAttribute("data-option-key", "anthropic:maker/text")
    await expect(chosen).toHaveAttribute("aria-pressed", "false")
    await expect(chosen).toContainText("Maker Text")
    await chosen.click()
    await expect(picker).toHaveCount(0)
    expect(pageErrors).toBe(0)
    await expect(model(settings)).toHaveAccessibleName("Model, Maker Text")
    await settings.getByRole("button", { name: "Variant Default", exact: true }).click()
    await page.getByRole("menuitemradio", { name: "high", exact: true }).click()
    await expect(settings.getByRole("button", { name: "Variant high", exact: true })).toBeVisible()
    await turnOff(settings)
    expect(app.capture.config).toEqual([])
    await press(settings, "Save").click()
    const confirm = page.getByRole("alertdialog", { name: "Save Vectorscope settings?", exact: true })
    await expect(confirm).toBeVisible()
    await confirm.getByRole("button", { name: "Cancel", exact: true }).click()
    await expect(confirm).toHaveCount(0)
    expect(app.capture.config).toEqual([])
    await press(settings, "Save").click()
    await confirm.getByRole("button", { name: "Save anyway", exact: true }).click()
    await expect(saved(settings)).toHaveText("Vectorscope settings saved.")
    expect(app.capture.config).toEqual([
      { agent: { vectorscope: { model: "anthropic/maker/text", variant: "high", disable: true } } },
    ])
    await expect(press(settings, "Save")).toHaveCount(0)
    expect(pageErrors).toBe(0)
    await page.screenshot({ path: info.outputPath("vectorscope-settings-saved.png") })
  })

  test("failed saves retain the draft and retry without showing an unsaved choice as committed", async ({ page }) => {
    const app = await setup(page, engine())
    const failures = await refuseOnce(page)
    await app.open()
    const settings = await openVectorscope(page)
    await turnOff(settings)
    await press(settings, "Save").click()
    await expect(settings.getByRole("alert")).toBeVisible()
    await expect(saved(settings)).toHaveCount(0)
    await expect(reviews(settings)).not.toBeChecked()
    await expect(press(settings, "Save")).toBeEnabled()
    expect(app.capture.config).toEqual([])
    await press(settings, "Save").click()
    await expect(saved(settings)).toHaveText("Vectorscope settings saved.")
    expect(failures()).toBe(1)
    expect(app.capture.config).toHaveLength(1)
  })

  test("discarding a draft writes nothing and default-model reset clears its variant without enabling reviews", async ({
    page,
  }) => {
    const app = await setup(
      page,
      engine({
        globalConfig: {
          experimental: { vectorscope: true },
          agent: { vectorscope: { model: "anthropic/maker/text", variant: "high", disable: true } },
        },
      }),
    )
    await catalog(page)
    await app.open()
    const settings = await openVectorscope(page)
    await expect(model(settings)).toHaveAccessibleName("Model, Maker Text")
    await press(settings, "Use default model").click()
    await expect(model(settings)).toHaveAccessibleName("Model, Default model")
    await press(settings, "Discard").click()
    await expect(model(settings)).toHaveAccessibleName("Model, Maker Text")
    expect(app.capture.config).toEqual([])
    await press(settings, "Use default model").click()
    await press(settings, "Save").click()
    await expect(saved(settings)).toHaveText("Vectorscope settings saved.")
    expect(app.capture.config).toEqual([{ agent: { vectorscope: { model: "", variant: "", disable: true } } }])
  })

  test("organization-managed Vectorscope fields cannot be changed", async ({ page }) => {
    const app = await setup(
      page,
      engine({
        globalConfig: {
          experimental: { vectorscope: true },
          agent: { vectorscope: { model: "anthropic/maker/text" } },
          locked: ["agent.vectorscope.model"],
        },
      }),
    )
    await app.open()
    const settings = await openVectorscope(page)
    await expect(settings.getByText("Your organization manages these settings.", { exact: true })).toBeVisible()
    await expect(model(settings)).toBeDisabled()
    await expect(reviews(settings)).toBeDisabled()
    expect(app.capture.config).toEqual([])
  })
})
