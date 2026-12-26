import { expect, test, type Locator } from "../utils/test"
import { openSettings } from "../utils/app"
import { reply } from "../utils/mock-server"
import { rootID, setup, type Setup } from "../utils/multiagent"

// Settings → Agents (5.I.4, B.11): with `subagentLimits` the owner sees the Limits card with the engine's defaults, and
// a save writes `budget.subagents` after asking to stop the running work; an older engine shows "Update this engine";
// a guest sees no card. In the new design the limits are a section of the page, and each one saves as it is picked.

function engine(extra: Setup = {}): Setup {
  return {
    capabilities: { backgroundSubagents: true, workDelegation: true, subagentLimits: true, workflows: true },
    globalConfig: {},
    // Work is running, so a save asks first.
    status: { [rootID]: { type: "busy" } },
    workflow: (request) => (request.action === "saved" ? { workflows: [] } : undefined),
    ...extra,
  }
}

test.describe("the old design", () => {
  test.use({ design: "old" })

  test("the owner sees 8, 32 and $25, and saving 4 writes budget.subagents.running after the stop-work dialog", async ({
    page,
  }) => {
    const app = await setup(page, engine())
    await app.open()
    const settings = await openSettings(page, "Agents")
    await expect(settings).toContainText("Up to 8 run at once in a conversation")
    await expect(settings).toContainText("One request starts at most 32; past that, launches are refused.")
    await expect(settings).toContainText("$25.00 spend ceiling")

    const limits = settings.locator('[data-component="subagent-limits"]')
    const running = limits.getByLabel("At once")
    await expect(running).toHaveValue("8")
    await expect(limits.getByLabel("Per request")).toHaveValue("32")
    await expect(limits.getByLabel("Spend ceiling (USD)")).toHaveValue("25")

    await running.fill("4")
    await limits.getByRole("button", { name: "Save limits", exact: true }).click()
    const dialog = page.getByRole("dialog", { name: "Save subagent limits?" })
    await expect(dialog).toContainText("1 session is working right now.")
    expect(app.capture.config).toHaveLength(0)
    await dialog.getByRole("button", { name: "Save anyway", exact: true }).click()

    await expect.poll(() => app.capture.config.length).toBe(1)
    expect(app.capture.config[0]).toEqual({ budget: { subagents: { running: 4, per_request: 32, usd: 25 } } })
    await expect(running).toHaveValue("4")
    await expect(settings).toContainText("Up to 4 run at once in a conversation")
  })

  test("an engine without subagentLimits shows Update this engine and no Limits card", async ({ page }) => {
    const app = await setup(page, engine({ capabilities: { backgroundSubagents: true } }))
    await app.open()
    const settings = await openSettings(page, "Agents")
    const update = settings.locator('[data-component="subagents-update"]')
    await expect(update).toContainText("Update this engine")
    await expect(update).toContainText("This engine predates 1.99.113.")
    await expect(settings.locator('[data-component="subagent-limits"]')).toHaveCount(0)
    await expect(settings.locator('[data-component="workflow-settings"]')).toHaveCount(0)
  })

  test("a guest, refused the owner-only route, sees no Limits or Workflows card", async ({ page }) => {
    let probed = false
    const app = await setup(
      page,
      engine({
        workflow: (request) => {
          if (request.action !== "saved") return undefined
          probed = true
          return reply(403, { name: "ForbiddenError", data: { message: "Only the server owner may do this" } })
        },
      }),
    )
    await app.open()
    const settings = await openSettings(page, "Agents")
    // The facts say what the engine does in a guest's conversations, the lower of the owner's limits and 4, 8 and $5;
    // only the owner's settings are hidden.
    await expect(settings).toContainText("Up to 4 run at once in a conversation")
    await expect(settings).toContainText("One request starts at most 8;")
    await expect(settings).toContainText("$5.00 spend ceiling")
    await expect.poll(() => probed).toBe(true)
    await page.waitForTimeout(500)
    await expect(settings.locator('[data-component="subagent-limits"]')).toHaveCount(0)
    await expect(settings.locator('[data-component="workflow-settings"]')).toHaveCount(0)
    await expect(settings.locator('[data-component="subagents-update"]')).toHaveCount(0)
  })
})

test.describe("the new design", () => {
  test.use({ design: "new" })

  const section = (settings: Locator, name: string) => settings.getByRole("region", { name, exact: true })

  test("the owner sees 8, 32 and $25, and picking 4 writes budget.subagents.running after the stop-work question", async ({
    page,
  }) => {
    const app = await setup(page, engine())
    await app.open()
    const settings = await openSettings(page, "Agents")
    await expect(settings).toContainText("Up to 8 run at once in a conversation")
    await expect(settings).toContainText("One request starts at most 32; past that, launches are refused.")
    await expect(settings).toContainText("$25.00 spend ceiling")

    const limits = section(settings, "Limits")
    const running = limits.getByRole("button", { name: /^At once \d+$/ })
    await expect(running).toHaveAccessibleName("At once 8")
    await expect(limits.getByRole("button", { name: "Per request 32", exact: true })).toBeVisible()
    await expect(limits.getByRole("button", { name: "Spend ceiling for your own keys $25", exact: true })).toBeVisible()

    await running.click()
    await page.getByRole("menuitemradio", { name: "4", exact: true }).click()
    const question = page.getByRole("alertdialog", { name: "Save subagent limits?", exact: true })
    await expect(question).toContainText("1 session is working right now.")
    expect(app.capture.config).toHaveLength(0)
    await question.getByRole("button", { name: "Save anyway", exact: true }).click()

    await expect.poll(() => app.capture.config.length).toBe(1)
    // Only the limit that was picked.
    expect(app.capture.config[0]).toEqual({ budget: { subagents: { running: 4 } } })
    await expect(running).toHaveAccessibleName("At once 4")
    await expect(settings).toContainText("Up to 4 run at once in a conversation")
  })

  test("an engine without subagentLimits shows Update this engine and no Limits", async ({ page }) => {
    const app = await setup(page, engine({ capabilities: { backgroundSubagents: true } }))
    await app.open()
    const settings = await openSettings(page, "Agents")
    const how = section(settings, "How subagents work")
    await expect(how).toContainText("Update this engine")
    await expect(how).toContainText("This engine predates 1.99.113.")
    await expect(section(settings, "Limits")).toHaveCount(0)
    await expect(section(settings, "Workflows")).toHaveCount(0)
  })

  test("a guest, refused the owner-only route, sees no Limits or Workflows", async ({ page }) => {
    const app = await setup(
      page,
      engine({
        workflow: (request) =>
          request.action === "saved"
            ? reply(403, { name: "ForbiddenError", data: { message: "Only the server owner may do this" } })
            : undefined,
      }),
    )
    await app.open()
    const refused = page.waitForResponse(
      (response) => response.status() === 403 && new URL(response.url()).pathname === "/experimental/workflow/saved",
    )
    const settings = await openSettings(page, "Agents")
    const how = section(settings, "How subagents work")
    // The facts say what the engine does in a guest's conversations, the lower of the owner's limits and 4, 8 and $5;
    // only the owner's settings are hidden.
    await expect(how).toContainText("Up to 4 run at once in a conversation")
    await expect(how).toContainText("One request starts at most 8;")
    await expect(how).toContainText("$5.00 spend ceiling")
    await (await refused).finished()
    // Two frames, so that the refusal has reached the page before anything is said to be missing.
    await page.evaluate(
      () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
    )
    await expect(section(settings, "Limits")).toHaveCount(0)
    await expect(section(settings, "Workflows")).toHaveCount(0)
    await expect(settings.getByText("Update this engine", { exact: true })).toHaveCount(0)
  })
})
