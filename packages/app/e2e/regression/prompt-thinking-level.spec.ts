import { expect, test, type Locator, type Page } from "../utils/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { mockVectorServer } from "../utils/mock-server"
import { expectAppVisible } from "../utils/waits"

const directory = "C:/Vector/PromptThinkingLevelRegression"
const projectID = "proj_prompt_thinking_level_regression"
const sessionID = "ses_prompt_thinking_level_regression"

test("keeps the V2 thinking level control available in the Agent composer", async ({ page }) => {
  await mockVectorServer(page, {
    directory,
    project: {
      id: projectID,
      worktree: directory,
      vcs: "git",
      name: "prompt-thinking-level-regression",
      time: { created: 1700000000000, updated: 1700000000000 },
      sandboxes: [],
    },
    provider: {
      all: [
        {
          id: "anthropic",
          name: "Anthropic",
          models: {
            "thinking-model": {
              id: "thinking-model",
              name: "Thinking Model",
              limit: { context: 200_000 },
              variants: { high: {} },
            },
          },
        },
      ],
      connected: ["anthropic"],
      default: { providerID: "anthropic", modelID: "thinking-model" },
    },
    sessions: [
      {
        id: sessionID,
        slug: "prompt-thinking-level-regression",
        projectID,
        directory,
        title: "Prompt thinking level regression",
        version: "dev",
        time: { created: 1700000000000, updated: 1700000000000 },
      },
    ],
    pageMessages: () => ({ items: [] }),
  })
  await page.addInitScript(() => {
    localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true } }))
  })

  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  const composer = page.locator('[data-component="session-composer"]')
  const input = composer.locator('[data-component="prompt-input"]')
  // The old design has the control in the box, the new one in the row of chips under it.
  const control = page
    .locator('[data-component="session-composer-region"]')
    .locator('[data-component="prompt-variant-control"]')
  await expectAppVisible(composer)

  await idleComposer(page)
  await expect(control).toBeVisible()

  await composer.hover()
  await expect(control).toBeVisible()

  await control.locator('[data-action="prompt-model-variant"]').click()
  // A slider in the old design, a row of levels in the new one.
  const slider = page.getByRole("slider", { name: "Model effort" })
  const levels = page.getByRole("radiogroup", { name: "Model effort" })
  const effort = slider.or(levels)
  await expect(effort).toBeVisible()
  await page.mouse.move(0, 0)
  await expect(control).toBeVisible()
  await expect(effort).toBeVisible()
  await pickHighest(slider, levels)
  await page.keyboard.press("Escape")
  await expect(effort).toHaveCount(0)
  await expect(control.locator('[data-action="prompt-model-variant"]')).toHaveText("Extra")

  await idleComposer(page)
  await input.focus()
  await expect(control).toBeVisible()

  await idleComposer(page)
  await expect(control).toBeVisible()
})

async function pickHighest(slider: Locator, levels: Locator) {
  if (await levels.isVisible()) {
    await levels.getByRole("radio").last().click()
    await expect(levels.getByRole("radio").last()).toBeChecked()
    return
  }
  const max = await slider.getAttribute("max")
  expect(max).not.toBeNull()
  await slider.fill(max ?? "0")
}

async function idleComposer(page: Page) {
  await page.mouse.move(0, 0)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
}
