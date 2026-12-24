import {
  expect,
  harness,
  lastUserText,
  newSession,
  openProject,
  openSettings,
  restartEngine,
  sendPrompt,
  settingsPanel,
  test,
  waitForReply,
} from "../helpers"
import { modelSearch } from "../../utils/app"
import {
  leaveSearch,
  modelButton,
  modelSwitchName,
  openModelPicker,
  openSessionID,
  pickModel,
  pickerRows,
  ROW,
  scriptedModel,
  setModelShown,
} from "./support"

// Feature 17: the composer's model picker, the thinking level (model effort) and Settings > Default models. The
// scripted provider gets two more models here: Test Reasoner, which reasons (so the engine offers low, medium and high
// effort for it, as for any OpenAI-compatible reasoning model), and Test Mini.
const MODELS = {
  provider: {
    scripted: {
      models: {
        "test-reasoner": scriptedModel("test-reasoner", "Test Reasoner", { reasoning: true }),
        "test-mini": scriptedModel("test-mini", "Test Mini"),
      },
    },
  },
}

test.afterAll(async () => {
  await restartEngine()
})

// The variant button reads the effort's label: low is Light, medium Balanced, high Extra (context/model-variant.ts).
function variantButton(page: import("@playwright/test").Page) {
  return page.locator('[data-action="prompt-model-variant"]').filter({ visible: true }).first()
}

async function setEffort(page: import("@playwright/test").Page, label: string) {
  await variantButton(page).click()
  // The new design has a step for each effort, with its name on it.
  const step = page.locator('[data-vxs-chips="effort"]').getByRole("radio", { name: label, exact: true })
  const effort = page.getByRole("slider", { name: "Model effort" })
  await expect(effort.or(step)).toBeVisible()
  if (await step.isVisible()) {
    await step.click()
    await expect(step).toBeChecked()
    await page.keyboard.press("Escape")
    await expect(step).toBeHidden()
    return expect(variantButton(page)).toHaveText(label)
  }
  const max = Number(await effort.getAttribute("max"))
  // The slider's steps are the model's efforts in order; step until the one named shows.
  for (const index of Array.from({ length: max + 1 }, (_, i) => i)) {
    await effort.fill(String(index))
    if ((await effort.getAttribute("aria-valuetext")) === label) break
  }
  await expect(effort).toHaveAttribute("aria-valuetext", label)
  await page.keyboard.press("Escape")
  await expect(variantButton(page)).toHaveText(label)
}

test("the picker finds a model by search, its effort goes with the prompt, and a reload keeps both", async ({
  page,
  model,
}) => {
  await restartEngine({ config: MODELS })
  await model.queue({ text: "Answer at Extra effort." }, { text: "Answer at Light effort." })
  await openProject(page)
  await newSession(page)
  await expect(modelButton(page)).toContainText("Test Model")

  // Search narrows the list to the reasoning model; the plain models are not offered for "reason".
  const picker = await openModelPicker(page)
  await modelSearch(page).fill("reason")
  const rows = picker.locator(ROW)
  await expect(rows.filter({ hasText: "Test Reasoner" }).first()).toBeVisible()
  await expect(rows.filter({ hasText: "Test Mini" })).toHaveCount(0)
  await rows.filter({ hasText: "Test Reasoner" }).first().click()
  await expect(picker).toBeHidden()
  await expect(modelButton(page)).toContainText("Test Reasoner")

  // The effort control offers the model's efforts; pick the highest.
  await setEffort(page, "Extra")
  await sendPrompt(page, "Plan the refactor of the README")
  await waitForReply(page, "Answer at Extra effort.")
  const id = await openSessionID(page)

  // The engine sent the turn to the chosen model with its high effort, and recorded both on the prompt.
  const first = (await model.chats()).at(-1)!
  expect(first.body.model).toBe("test-reasoner")
  expect(first.body.reasoning_effort).toBe("high")
  expect(lastUserText(first.body)).toContain("Plan the refactor of the README")
  const messages = (await (await fetch(`${harness().engine}/session/${id}/message`)).json()) as {
    info: { role: string; model?: { providerID: string; modelID: string; variant?: string } }
  }[]
  expect(messages[0].info.model).toMatchObject({ providerID: "scripted", modelID: "test-reasoner", variant: "high" })

  // A reload reads the choice back: same model, same effort.
  await page.reload()
  await expect(modelButton(page)).toContainText("Test Reasoner")
  await expect(variantButton(page)).toHaveText("Extra")

  // Lower it and send again: the next turn carries the lower effort.
  await setEffort(page, "Light")
  await sendPrompt(page, "Now just list the headings")
  await waitForReply(page, "Answer at Light effort.")
  const second = (await model.chats()).at(-1)!
  expect(second.body.model).toBe("test-reasoner")
  expect(second.body.reasoning_effort).toBe("low")
})

test("Cycle model variant (Shift+Ctrl+D) steps the effort, and the next turn uses it", async ({ page, model }) => {
  await restartEngine({ config: MODELS })
  await model.text("Answer after cycling.")
  await openProject(page)
  await newSession(page)
  await pickModel(page, "reason", "Test Reasoner")
  await setEffort(page, "Light")
  // One step up from low is medium.
  await page.keyboard.press("Shift+Control+D")
  await expect(variantButton(page)).toHaveText("Balanced")
  await sendPrompt(page, "Summarise the README in one line")
  await waitForReply(page, "Answer after cycling.")
  expect((await model.chats()).at(-1)!.body.reasoning_effort).toBe("medium")
})

test("Settings > Default models: search filters, a switched-off model leaves the picker until switched on again", async ({
  page,
  model,
}) => {
  await restartEngine({ config: MODELS })
  await model.text("Answer from the mini model.")
  await openProject(page)
  await newSession(page)
  expect(await pickerRows(page, "test")).toEqual(expect.arrayContaining(["Test Model", "Test Reasoner", "Test Mini"]))

  // Search narrows the page to the one model; its switch turns it off.
  const settings = await openSettings(page, "Default models")
  const panel = settingsPanel(settings, "Default models")
  await panel.getByPlaceholder("Search models").fill("mini")
  await expect(panel.getByRole("switch")).toHaveCount(1)
  const own = async (name: string) =>
    panel.getByRole("switch", { name: await modelSwitchName(page, name), exact: true })
  await expect(await own("Test Mini")).toBeChecked()
  await expect(await own("Test Reasoner")).toHaveCount(0)
  await leaveSearch(page, settings)
  await setModelShown(page, "mini", "Test Mini", false)

  // The picker leaves it out, and so does a reload, which reads the choice back from this browser's storage.
  expect(await pickerRows(page, "test")).not.toContain("Test Mini")
  await page.reload()
  expect(await pickerRows(page, "test")).not.toContain("Test Mini")
  const stored = await page.evaluate(() => localStorage.getItem("vector.global.dat:model"))
  expect(JSON.parse(stored ?? "{}").user).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ providerID: "scripted", modelID: "test-mini", visibility: "hide" }),
    ]),
  )

  // Switched on again, it is back and answers.
  await setModelShown(page, "mini", "Test Mini", true)
  await pickModel(page, "mini", "Test Mini")
  await sendPrompt(page, "Say hello from the mini model")
  await waitForReply(page, "Answer from the mini model.")
  expect((await model.chats()).at(-1)!.body.model).toBe("test-mini")
})
