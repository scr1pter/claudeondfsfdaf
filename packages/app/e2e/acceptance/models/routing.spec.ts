import type { Locator, Page } from "@playwright/test"
import { expect, newSession, openProject, openSettings, restartEngine, sendPrompt, test, waitForReply } from "../helpers"
import { modelButton, scriptedModel, setModelShown } from "./support"

// Feature 19: automatic model routing (Settings > General, off by default). On, a prompt the app judges complex (one
// that asks for thoroughness) goes to the strongest model of the same provider instead of the one picked, at its
// highest effort, and the composer's chip moves to it. The scripted provider gets a much stronger model, Test Opus,
// and a middle one, Test Reasoner, so there is something to route to.
const MODELS = {
  provider: {
    scripted: {
      models: {
        "test-reasoner": scriptedModel("test-reasoner", "Test Reasoner", { reasoning: true }),
        "test-opus": scriptedModel("test-opus", "Test Opus", {
          reasoning: true,
          limit: { context: 200_000, output: 10_000 },
        }),
      },
    },
  },
}

const COMPLEX = "Be thorough: plan and implement a full rewrite of the README"

test.afterAll(async () => {
  await restartEngine()
})

function toast(page: Page, title: string) {
  return page.locator('[data-component="toast"], [data-component="toast-v2"]').filter({ hasText: title }).first()
}

function routingRow(settings: Locator) {
  return settings
    .locator(".settings-v2-row-modern")
    .filter({ has: settings.page().locator(".settings-v2-row-title", { hasText: /^Automatic model routing$/ }) })
}

async function setRouting(page: Page, on: boolean) {
  const settings = await openSettings(page, "General")
  const row = routingRow(settings)
  await expect(row).toBeVisible()
  const input = row.getByRole("switch")
  if ((await input.isChecked()) !== on) await row.locator('[data-slot="switch-control"]').click()
  if (on) await expect(input).toBeChecked()
  else await expect(input).not.toBeChecked()
  await page.keyboard.press("Escape")
  await expect(settings).toBeHidden()
}

/** The app's own settings in this browser's storage (context/settings.tsx persists them under settings.v3). */
async function storedRouting(page: Page) {
  return page.evaluate(() => {
    const raw = Object.entries(localStorage).find(([key]) => key.includes("settings.v3"))?.[1]
    return raw ? JSON.parse(raw).general?.autoModelRouting : undefined
  })
}

test("routing is off by default: a complex prompt stays on the model picked", async ({ page, model }) => {
  await restartEngine({ config: MODELS })
  await model.text("Answer on the picked model.")
  await openProject(page)
  await newSession(page)
  const settings = await openSettings(page, "General")
  await expect(routingRow(settings).getByRole("switch")).not.toBeChecked()
  await page.keyboard.press("Escape")

  await sendPrompt(page, COMPLEX)
  await waitForReply(page, "Answer on the picked model.")
  expect((await model.chats()).at(-1)!.body.model).toBe("test-model")
  await expect(modelButton(page)).toContainText("Test Model")
  await expect(toast(page, "Vector routed a complex task")).toHaveCount(0)
})

test("routing on: a complex prompt goes to the strongest model at high effort, the chip follows; a simple one does not move", async ({
  page,
  model,
}) => {
  await restartEngine({ config: MODELS })
  await model.queue({ text: "Answer on the simple prompt." }, { text: "Answer on the routed model." })
  await openProject(page)
  await newSession(page)
  await setRouting(page, true)
  expect(await storedRouting(page)).toBe(true)
  await page.reload()
  const kept = await openSettings(page, "General")
  await expect(routingRow(kept).getByRole("switch")).toBeChecked()
  await page.keyboard.press("Escape")

  // A plain request is not complex: it stays where it is.
  await sendPrompt(page, "List the headings of the README")
  await waitForReply(page, "Answer on the simple prompt.")
  expect((await model.chats()).at(-1)!.body.model).toBe("test-model")
  await expect(modelButton(page)).toContainText("Test Model")

  await sendPrompt(page, COMPLEX)
  await expect(toast(page, "Vector routed a complex task")).toBeVisible()
  await expect(toast(page, "Vector routed a complex task")).toContainText(
    "Switched to Test Opus for stronger planning and implementation.",
  )
  await waitForReply(page, "Answer on the routed model.")
  const routed = (await model.chats()).at(-1)!
  expect(routed.body.model).toBe("test-opus")
  expect(routed.body.reasoning_effort).toBe("high")
  await expect(modelButton(page)).toContainText("Test Opus")
})

test("routing never picks a model switched off in Default models", async ({ page, model }) => {
  await restartEngine({ config: MODELS })
  await model.text("Answer on the next strongest model.")
  await openProject(page)
  await newSession(page)
  await setRouting(page, true)

  await setModelShown(page, "opus", "Test Opus", false)

  await sendPrompt(page, COMPLEX)
  await expect(toast(page, "Vector routed a complex task")).toContainText("Switched to Test Reasoner")
  await waitForReply(page, "Answer on the next strongest model.")
  expect((await model.chats()).at(-1)!.body.model).toBe("test-reasoner")
  await expect(modelButton(page)).toContainText("Test Reasoner")
})
