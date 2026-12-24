import type { WorkflowSaved } from "@vectordevai/sdk/v2/client"
import { expect, test } from "../utils/test"
import { WorkflowPlan } from "@vectordevai/core/orchestration/plan"
import { composer, posts, rootID, setup } from "../utils/multiagent"

// Today's /workflow form, whose fields stay usable while a plan is checked. The new design's are read-only meanwhile
// (e2e/signature/workflow-dialogs.spec.ts).
test.use({ design: "old" })

const saved: WorkflowSaved[] = [
  {
    name: "tidy",
    title: "Tidy one area",
    description: "Cleans up one area of the code.",
    source: "user",
    inputs: [{ name: "area", required: true }],
  },
]

test("a plan checked for older values is not shown, and Run waits for the newest check", async ({ page }) => {
  const held: Record<string, PromiseWithResolvers<void>> = {
    parser: Promise.withResolvers<void>(),
    lexer: Promise.withResolvers<void>(),
  }
  const checked: string[] = []
  const app = await setup(page, {
    capabilities: { backgroundSubagents: true, workflows: true },
    workflow: (request) => {
      if (request.action === "saved") return { workflows: saved }
      if (request.action !== "validate" && request.action !== "start") return undefined
      const area = (request.body as { inputs: { area: string } }).inputs.area
      const built = WorkflowPlan.build(
        JSON.stringify({
          version: 1,
          title: `Tidy the ${area}`,
          stages: [{ id: "tidy", agent: "general", prompt: `Tidy the ${area}.` }],
        }),
        {
          agents: [{ name: "general", allowed: true, writes: true }],
          source: "owner",
          cpus: 8,
          modelAllowed: () => true,
        },
      )
      if (request.action === "start") return { runID: "ses_tidy", title: `Tidy the ${area}`, plan: built.plan }
      return { ok: built.ok, issues: built.issues, warnings: built.warnings, plan: built.plan }
    },
  })
  await page.route(/\/experimental\/workflow\/validate(?:\?|$)/, async (route) => {
    const area = route.request().postDataJSON()?.inputs?.area
    if (area) checked.push(area)
    await held[area]?.promise
    await route.fallback()
  })
  try {
    await app.open()
    await composer(page).fill("/workflow tidy")
    await page.keyboard.press("Enter")
    const dialog = page.getByRole("dialog")
    const area = dialog.getByLabel("area (required)", { exact: true })
    const plan = dialog.locator('[data-component="workflow-plan"]')
    const check = dialog.getByRole("button", { name: "Check plan", exact: true })
    const answer = async (value: string) => {
      const late = page.waitForResponse((response) => (response.request().postData() ?? "").includes(value))
      held[value]!.resolve()
      await late
      await page.waitForTimeout(300)
    }

    // Changed during the check: the older answer brings neither a plan nor Run.
    await area.fill("parser")
    await check.click()
    await expect.poll(() => checked).toEqual(["parser"])
    await expect(dialog.getByRole("button", { name: "Checking…", exact: true })).toBeDisabled()
    await area.fill("lexer")
    await answer("parser")
    await expect(plan).toHaveCount(0)
    await expect(check).toBeEnabled()

    // Checked again before the older answer is in: the newest one stays, although it came first.
    await check.click()
    await expect.poll(() => checked).toEqual(["parser", "lexer"])
    await area.fill("printer")
    await check.click()
    await expect(plan).toContainText("Tidy the printer")
    await answer("lexer")
    await expect(plan).toContainText("Tidy the printer")
    await expect(plan).not.toContainText("lexer")

    await dialog.getByRole("button", { name: "Run", exact: true }).click()
    const started = () => posts(app.capture.workflow, `/experimental/session/${rootID}/workflow`)
    await expect.poll(started).toHaveLength(1)
    expect(started()[0]!.body).toMatchObject({ name: "tidy", inputs: { area: "printer" } })
  } finally {
    Object.values(held).forEach((item) => item.resolve())
  }
})
