import { expect, test, type Locator, type Page, type TestInfo } from "../utils/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { listedModels, modelPicker, modelSearch, modelSections, signature } from "../utils/app"
import { mockVectorServer } from "../utils/mock-server"

const directory = "C:/Vector/FreeModels"
const sessionID = "ses_free_models"
const modelID = "maker/coder:free"
const assistantID = "msg_free_assistant"
const title = "Free model conversation"

function catalog(input: { enabled: boolean; own?: boolean; mayTrain?: boolean }) {
  // A model whose provider may train on prompts, on both routes, carries that policy in its free-model tag.
  const policy = input.mayTrain ? { dataPolicy: "may-train" } : {}
  const model = {
    id: modelID,
    name: "Maker Coder:free",
    limit: { context: 128000 },
    cost: { input: 0, output: 0 },
    variants: {},
  }
  return {
    all: [
      {
        id: "vector",
        name: "Vector",
        source: "custom",
        models: input.enabled
          ? { [modelID]: { ...model, providerID: "vector", freeModel: { source: "shared", ...policy } } }
          : {},
      },
      {
        id: "openrouter",
        name: "OpenRouter",
        source: "api",
        models: {
          [modelID]: {
            ...model,
            providerID: "openrouter",
            ...(input.enabled ? { freeModel: { source: "openrouter", ...policy } } : {}),
          },
        },
      },
    ],
    connected: [...(input.enabled ? ["vector"] : []), ...(input.own === false ? [] : ["openrouter"])],
    default: { openrouter: modelID, ...(input.enabled ? { vector: modelID } : {}) },
  }
}

async function setup(
  page: Page,
  input: {
    enabled: boolean
    limited?: boolean
    own?: boolean
    resumed?: () => boolean
    paidAgent?: boolean
    mayTrain?: boolean
  },
) {
  const messages = () => ({
    items: input.limited
      ? [
          {
            info: {
              id: "msg_free_user",
              role: "user",
              sessionID,
              agent: "build",
              model: { providerID: "vector", modelID },
              time: { created: 1 },
            },
            parts: [
              {
                id: "prt_free_user",
                messageID: "msg_free_user",
                sessionID,
                type: "text",
                text: "Please continue this exact task",
              },
            ],
          },
          {
            info: {
              id: assistantID,
              role: "assistant",
              sessionID,
              parentID: "msg_free_user",
              agent: "build",
              mode: "build",
              providerID: "vector",
              modelID,
              time: { created: 2, completed: 3 },
              path: { cwd: directory, root: directory },
              cost: 0,
              tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
              finish: "error",
              error: input.resumed?.()
                ? undefined
                : {
                    name: "FreeModelsLimitError",
                    data: {
                      code: "VECTOR_FREE_MODELS_LIMIT",
                      reason: "user_daily",
                      resetAt: 1893542400000,
                      message: "RAW_UPSTREAM_QUOTA_DETAILS_MUST_NOT_RENDER",
                    },
                  },
            },
            parts: [],
          },
        ]
      : [],
  })
  await mockVectorServer(page, {
    directory,
    project: {
      id: "proj_free_models",
      worktree: directory,
      vcs: "git",
      name: "free-models",
      time: { created: 1, updated: 1 },
      sandboxes: [],
    },
    provider: catalog(input),
    sessions: [
      {
        id: sessionID,
        slug: "free-models",
        projectID: "proj_free_models",
        directory,
        title,
        version: "dev",
        time: { created: 1, updated: 1 },
      },
    ],
    ...(input.limited ? { capabilities: { permissionMode: true } } : {}),
    pageMessages: messages,
    events: () =>
      input.resumed?.()
        ? [{ directory, payload: { type: "message.updated", properties: { info: messages().items[1]?.info } } }]
        : [],
    eventRetry: 100,
  })
  if (input.paidAgent) {
    await page.route(/\/agent(?:\?|$)/, (route) =>
      route.fulfill({
        json: [
          { name: "build", mode: "primary" },
          { name: "specialist", mode: "primary", model: { providerID: "openrouter", modelID: "maker/paid" } },
        ],
      }),
    )
    await page.route(/\/provider(?:\?|$)/, (route) => {
      const provider = catalog(input)
      const router = provider.all.find((item) => item.id === "openrouter")!
      Object.assign(router.models, {
        "maker/paid": {
          id: "maker/paid",
          name: "Paid Specialist",
          providerID: "openrouter",
          limit: { context: 128000 },
          cost: { input: 10, output: 10 },
          variants: {},
        },
      })
      return route.fulfill({ json: provider })
    })
  }
  await page.addInitScript(
    (showCustomAgents) =>
      localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true, showCustomAgents } })),
    input.paidAgent ?? false,
  )
  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expect(page.locator('[data-component="session-composer"]')).toBeVisible()
  await expect(page.locator("#vector-launch")).toHaveCount(0)
}

/** A section's header opens and closes its rows. In the old design every section below Recently used starts closed; in
    the new one the section of the current model starts open. The header is a button even when it is the only one. */
async function openSection(page: Page, label: string) {
  const header = modelSections(page, label)
  await expect(header).toBeVisible()
  if ((await header.getAttribute("aria-expanded")) !== "true") await header.click()
  await expect(header).toHaveAttribute("aria-expanded", "true")
}

const openFreeModels = (page: Page) => openSection(page, "Free models inside of Vector")

const modelButton = (page: Page) => page.locator('[data-action="prompt-model"]').filter({ visible: true }).first()

/** The section a row of the new design's list stands in: the header or the caption above it. */
const sectionOf = (row: Locator) =>
  row.evaluate((el) => {
    for (let at = el.previousElementSibling; at; at = at.previousElementSibling)
      if (at.matches('[data-slot="head"], [data-slot="caption"]'))
        return (at.querySelector('[data-slot="name"]') ?? at).textContent
  })

// What the old design's list looks like, and which sections start open. The new one keeps the same promises below.
test.describe("the old design", () => {
  test.use({ design: "old" })

  test("lists each copy of a free model in its own place, Vector's under Free models inside of Vector, and hides the group when OFF", async ({
    page,
  }, testInfo) => {
    await setup(page, { enabled: true })
    await page.locator('[data-action="prompt-model"]').filter({ visible: true }).first().click()
    // The current model's section comes first, above the free models and every provider. The assertion waits: on a
    // loaded runner the picker can draw before the current model's row is known.
    await expect(page.locator("[data-model-section]").first()).toHaveAttribute("data-model-section", "recent")
    await openFreeModels(page)
    // A connected OpenRouter account never hides Vector's copy. Rows carry no source caption: Vector's copy is the one
    // under Free models inside of Vector, and the copy on the user's own account is that provider's, named "(free)".
    // Only the tooltip says where each runs.
    const shared = page.locator('[data-model-section="free"] [data-option-key="vector:maker/coder:free"]')
    await expect(shared).toHaveCount(1)
    await expect(shared.locator('[data-slot="model-row-name"]')).toHaveText("Maker Coder")
    await expect(shared).toHaveAttribute("title", /Provided by Vector/)
    await expect(page.locator('[data-model-section="free"] [data-option-key^="openrouter:"]')).toHaveCount(0)
    const picker = modelPicker(page)
    for (const text of ["Provided by Vector", "Your OpenRouter account"]) await expect(picker).not.toContainText(text)
    await page.screenshot({ path: testInfo.outputPath("free-model-picker.png") })
    // Searching opens every section with a match, whichever copy is current: each copy is listed once, in its place.
    await page.getByRole("searchbox").first().fill("maker")
    await expect(page.locator('[data-model-section="free"] [data-option-key="vector:maker/coder:free"]')).toHaveCount(1)
    const own = page.locator('[data-model-section="provider"] [data-option-key="openrouter:maker/coder:free"]')
    await expect(own).toHaveCount(1)
    await expect(own.locator('[data-slot="model-row-name"]')).toHaveText("Maker Coder (free)")
    await expect(own).toHaveAttribute("title", /Your OpenRouter account/)
    await page.keyboard.press("Escape")
    await page.unrouteAll({ behavior: "wait" })
    await setup(page, { enabled: false })
    await page.locator('[data-action="prompt-model"]').filter({ visible: true }).first().click()
    await expect(modelPicker(page)).toBeVisible()
    await expect(page.locator('[data-model-section="free"]')).toHaveCount(0)
    // OpenRouter is now the only section with a header. It still starts closed and opens when clicked.
    const lone = page.locator("button[data-model-section-toggle]").filter({ hasText: "OpenRouter" })
    await expect(page.locator("button[data-model-section-toggle]")).toHaveCount(1)
    await expect(lone).toHaveAttribute("aria-expanded", "false")
    await openSection(page, "OpenRouter")
    await expect(page.locator('[data-option-key="openrouter:maker/coder:free"]')).toBeVisible()
    await lone.click()
    await expect(lone).toHaveAttribute("aria-expanded", "false")
    await expect(page.locator('[data-option-key="openrouter:maker/coder:free"]')).toHaveCount(0)
  })

  test("clicking a provider's header shows its models, clicking it again hides them, and the picker remembers", async ({
    page,
  }, testInfo) => {
    await setup(page, { enabled: true, paidAgent: true })
    const picker = page.locator('[data-action="prompt-model"]').filter({ visible: true }).first()
    await picker.click()
    const provider = page.locator("button[data-model-section-toggle]").filter({ hasText: "OpenRouter" })
    const free = page.locator("button[data-model-section-toggle]").filter({ hasText: "Free models inside of Vector" })
    const paid = page.locator('[data-option-key="openrouter:maker/paid"]')
    // Sections below the current model start closed.
    await expect(provider).toHaveAttribute("aria-expanded", "false")
    await expect(free).toHaveAttribute("aria-expanded", "false")
    await expect(paid).toHaveCount(0)
    // Headers never take focus from search, so typing and the arrow keys keep driving the list.
    const search = page.getByRole("searchbox").first()
    await search.click()
    await provider.click()
    await expect(provider).toHaveAttribute("aria-expanded", "true")
    await expect(paid).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath("model-picker-provider-open.png") })
    await provider.click()
    await expect(provider).toHaveAttribute("aria-expanded", "false")
    await expect(paid).toHaveCount(0)
    // The keyboard reaches the headers too: Enter or Space on one toggles it, and focus stays in search.
    await expect(search).toBeFocused()
    await expect(provider).toHaveAttribute("data-active", "")
    await page.keyboard.press("Enter")
    await expect(provider).toHaveAttribute("aria-expanded", "true")
    await page.keyboard.press(" ")
    await expect(provider).toHaveAttribute("aria-expanded", "false")
    await expect(search).toHaveValue("")
    await page.keyboard.press("ArrowUp")
    await expect(free).toHaveAttribute("data-active", "")
    await page.keyboard.press("Enter")
    await expect(free).toHaveAttribute("aria-expanded", "true")
    await page.keyboard.press("Enter")
    await expect(free).toHaveAttribute("aria-expanded", "false")
    // Searching opens every section with a match; clearing it restores what was open.
    await provider.click()
    await expect(paid).toBeVisible()
    await search.fill("maker")
    await expect(page.locator("button[data-model-section-toggle]")).toHaveCount(0)
    await expect(page.locator('[data-option-key="vector:maker/coder:free"]')).toBeVisible()
    await expect(paid).toBeVisible()
    await search.fill("")
    await expect(provider).toHaveAttribute("aria-expanded", "true")
    await expect(free).toHaveAttribute("aria-expanded", "false")
    // The next picker opens with the same sections open.
    await page.keyboard.press("Escape")
    await picker.click()
    await expect(provider).toHaveAttribute("aria-expanded", "true")
    await expect(paid).toBeVisible()
  })

  test("the composer's model button names each copy as the picker does, the user's own with (free)", async ({
    page,
  }) => {
    await setup(page, { enabled: true })
    const button = page.locator('[data-action="prompt-model"]').filter({ visible: true }).first()
    await button.click()
    await openSection(page, "OpenRouter")
    const own = page.locator('[data-model-section="provider"] [data-option-key="openrouter:maker/coder:free"]')
    await expect(own.locator('[data-slot="model-row-name"]')).toHaveText("Maker Coder (free)")
    await own.click()
    await expect(modelPicker(page)).toHaveCount(0)
    await expect(button).toHaveText("Maker Coder (free)")
    // The chosen copy leads Recently used and stays under OpenRouter, whose count is still all of its models.
    await button.click()
    const recent = page.locator('[data-model-section="recent"] [data-option-key="recent:openrouter:maker/coder:free"]')
    await expect(recent).toHaveAttribute("data-checked", "")
    await expect(recent.locator('[data-slot="model-row-name"]')).toHaveText("Maker Coder (free)")
    await expect(own).toHaveAttribute("data-checked", "")
    const openrouter = page.locator("button[data-model-section-toggle]").filter({ hasText: "OpenRouter" })
    await expect(openrouter.locator('[data-slot="model-section-count"]')).toHaveText("1")
    // Vector's copy is the plain name, on its row and on the button.
    await openFreeModels(page)
    const shared = page.locator('[data-model-section="free"] [data-option-key="vector:maker/coder:free"]')
    await expect(shared.locator('[data-slot="model-row-name"]')).toHaveText("Maker Coder")
    await shared.click()
    await expect(button).toHaveText("Maker Coder")
  })

  // The old design says which agent and model a message went to; the new one says the model on its chip alone.
  test("quota recovery resumes the same failed turn without submitting a new prompt", async ({ page }, testInfo) => {
    await recoverFromQuota(page, testInfo, page.getByText("Build · Maker Coder", { exact: true }))
  })
})

test.describe("the new design", () => {
  test.use({ design: "new" })

  test("lists each copy of a free model in its own place, Vector's under Free models inside of Vector, and hides the group when OFF", async ({
    page,
  }) => {
    await setup(page, { enabled: true })
    await modelButton(page).click()
    await openFreeModels(page)
    // The rows' own keys; the current model has one more row at the top, whose key starts with "current:".
    const shared = modelPicker(page).locator('[data-option-key="vector:maker/coder:free"]')
    const own = modelPicker(page).locator('[data-option-key="openrouter:maker/coder:free"]')
    // The current model comes first, above the free models and every provider, and each copy is in its own place alone.
    await expect
      .poll(() => listedModels(page))
      .toEqual([
        { label: "Current", rows: ["current:openrouter:maker/coder:free"] },
        { label: "Free models inside of Vector", rows: ["vector:maker/coder:free"] },
        { label: "OpenRouter", rows: ["openrouter:maker/coder:free"] },
      ])
    await expect.poll(() => sectionOf(shared)).toBe("Free models inside of Vector")
    await expect(shared.locator('[data-slot="name"]')).toHaveText("Maker Coder")
    await expect(shared).toHaveAttribute("title", /Provided by Vector/)
    await expect.poll(() => sectionOf(own)).toBe("OpenRouter")
    // Only the tooltip says where each runs.
    for (const text of ["Provided by Vector", "Your OpenRouter account"])
      await expect(modelPicker(page)).not.toContainText(text)
    // A search lists each copy once, in its place.
    await modelSearch(page).fill("maker")
    await expect(modelSections(page)).toHaveCount(0)
    await expect.poll(() => sectionOf(shared)).toBe("Free models inside of Vector")
    await expect.poll(() => sectionOf(own)).toBe("OpenRouter")
    await expect(modelPicker(page).locator('[data-slot="row"]')).toHaveCount(2)
    await expect(own.locator('[data-slot="name"]')).toHaveText("Maker Coder (free)")
    await expect(own).toHaveAttribute("title", /Your OpenRouter account/)
    await page.keyboard.press("Escape")
    await page.unrouteAll({ behavior: "wait" })
    await setup(page, { enabled: false })
    await modelButton(page).click()
    // OpenRouter is now the only section, open because the current model is in it.
    const lone = modelSections(page, "OpenRouter")
    await expect(lone).toHaveAttribute("aria-expanded", "true")
    await expect(modelSections(page)).toHaveCount(1)
    await expect(own).toBeVisible()
    await lone.click()
    await expect(lone).toHaveAttribute("aria-expanded", "false")
    await expect(own).toHaveCount(0)
    await lone.click()
    await expect(lone).toHaveAttribute("aria-expanded", "true")
    await expect(own).toBeVisible()
  })

  test("clicking a section's header hides its models, clicking it again shows them, and the picker remembers", async ({
    page,
  }) => {
    await setup(page, { enabled: true, paidAgent: true })
    await modelButton(page).click()
    // One paid model on the key puts OpenRouter under Your API key, which holds the current model and so starts open.
    const provider = modelSections(page, "Your API key")
    const free = modelSections(page, "Free models inside of Vector")
    const paid = modelPicker(page).locator('[data-option-key="openrouter:maker/paid"]')
    const search = modelSearch(page)
    await expect(provider).toHaveAttribute("aria-expanded", "true")
    await expect(free).toHaveAttribute("aria-expanded", "false")
    await expect(paid).toBeVisible()
    // Headers never take focus from search, so typing and the arrow keys keep driving the list.
    await provider.click()
    await expect(provider).toHaveAttribute("aria-expanded", "false")
    await expect(paid).toHaveCount(0)
    await provider.click()
    await expect(provider).toHaveAttribute("aria-expanded", "true")
    await expect(paid).toBeVisible()
    await provider.click()
    await expect(provider).toHaveAttribute("aria-expanded", "false")
    await expect(paid).toHaveCount(0)
    await expect(search).toBeFocused()
    // The keyboard reaches the headers too: Enter or Space on one toggles it, and focus stays in search.
    await expect(provider).toHaveAttribute("data-active", "")
    await page.keyboard.press("Enter")
    await expect(provider).toHaveAttribute("aria-expanded", "true")
    await page.keyboard.press(" ")
    await expect(provider).toHaveAttribute("aria-expanded", "false")
    await expect(search).toHaveValue("")
    await page.keyboard.press("ArrowUp")
    await expect(free).toHaveAttribute("data-active", "")
    await page.keyboard.press("Enter")
    await expect(free).toHaveAttribute("aria-expanded", "true")
    await page.keyboard.press("Enter")
    await expect(free).toHaveAttribute("aria-expanded", "false")
    await page.keyboard.press("Enter")
    await expect(free).toHaveAttribute("aria-expanded", "true")
    // Searching shows every match without headers; clearing it restores what was open.
    await search.fill("maker")
    await expect(modelSections(page)).toHaveCount(0)
    await expect(modelPicker(page).locator('[data-option-key="vector:maker/coder:free"]')).toBeVisible()
    await expect(paid).toBeVisible()
    await search.fill("")
    await expect(provider).toHaveAttribute("aria-expanded", "false")
    await expect(free).toHaveAttribute("aria-expanded", "true")
    // The next picker opens with the same sections open.
    await page.keyboard.press("Escape")
    await expect(modelPicker(page)).toHaveCount(0)
    await modelButton(page).click()
    await expect(provider).toHaveAttribute("aria-expanded", "false")
    await expect(free).toHaveAttribute("aria-expanded", "true")
    await expect(paid).toHaveCount(0)
  })

  test("the composer's model chip names each copy as the picker does, the user's own with (free)", async ({ page }) => {
    await setup(page, { enabled: true })
    const chip = modelButton(page)
    await chip.click()
    const own = modelPicker(page).locator('[data-option-key="openrouter:maker/coder:free"]')
    const shared = modelPicker(page).locator('[data-option-key="vector:maker/coder:free"]')
    await openFreeModels(page)
    await expect(shared.locator('[data-slot="name"]')).toHaveText("Maker Coder")
    await shared.click()
    await expect(modelPicker(page)).toHaveCount(0)
    await expect(chip).toHaveText("Maker Coder")
    await chip.click()
    await openSection(page, "OpenRouter")
    await own.click()
    await expect(chip).toHaveText("Maker Coder (free)")
    // The chosen copy leads the list and stays under OpenRouter, whose count is still all of its models.
    await chip.click()
    const current = modelPicker(page).locator('[data-option-key="current:openrouter:maker/coder:free"]')
    await expect.poll(() => sectionOf(current)).toBe("Current")
    for (const row of [current, own]) {
      await expect(row).toHaveAttribute("aria-pressed", "true")
      await expect(row.locator('[data-slot="name"]')).toHaveText("Maker Coder (free)")
    }
    await expect(shared).toHaveAttribute("aria-pressed", "false")
    await expect(modelSections(page, "OpenRouter").locator('[data-slot="meta"]')).toHaveText("1")
  })

  test("quota recovery resumes the same failed turn without submitting a new prompt", async ({ page }, testInfo) => {
    await recoverFromQuota(page, testInfo, page.getByRole("button", { name: "Model: Maker Coder", exact: true }))
  })
})

test("a selected free model that may train shows only its label, under the composer and on its picker rows", async ({
  page,
}, testInfo) => {
  await setup(page, { enabled: true, mayTrain: true })
  const notice = page.locator('[data-component="free-model-training-notice"]')
  await expect(notice).toBeVisible()
  await expect(notice).toHaveText("May train on your prompts")
  await page.screenshot({ path: testInfo.outputPath("free-model-composer-notice.png") })
  await page.locator('[data-action="prompt-model"]').filter({ visible: true }).first().click()
  // Search shows both copies, whichever is current: each row is its name, the yellow label and its context size, which
  // the new design keeps in the row's name and tip.
  await modelSearch(page).fill("maker")
  const on = await signature(page)
  for (const [key, name] of [
    ["vector:maker/coder:free", "Maker Coder"],
    ["openrouter:maker/coder:free", "Maker Coder (free)"],
  ]) {
    const row = page.locator(`[data-option-key="${key}"]`)
    await expect(row.getByText("May train on your prompts", { exact: true })).toBeVisible()
    if (on) await expect(row).toHaveAccessibleName(/, 128k context, /)
    if (!on) await expect(row.getByText("128K", { exact: true })).toBeVisible()
    await expect(row).toHaveText(`${name}May train on your prompts${on ? "" : "128K"}`)
    await expect(row).not.toContainText("Vector itself never trains")
  }
  await expect(page.locator('[data-slot="model-row-training-detail"]')).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath("free-model-training-notice.png") })
})

test("a message is not on its way for ever when the release notes come over its question", async ({ page }) => {
  // The release notes after an update replace whatever is there in the old design. In the new one they wait for it.
  const notes = Promise.withResolvers<void>()
  await page.addInitScript(() => localStorage.setItem("highlights.v1", JSON.stringify({ version: "0.0.1" })))
  await page.route("https://vectordev.ai/changelog.json", async (route) => {
    await notes.promise
    return route.fulfill({
      json: {
        releases: [
          { tag: "v9.9.9", highlights: [{ source: "desktop", items: [{ title: "What's new", description: "News" }] }] },
        ],
      },
      headers: { "access-control-allow-origin": "*" },
    })
  })
  await setup(page, { enabled: true, mayTrain: true })
  const editor = page.locator('[data-component="prompt-input"]').first()
  const send = page.locator('[data-action="prompt-submit"]').first()
  const question = page.locator('[data-component="free-model-training"]')
  await editor.click()
  await page.keyboard.type("Sort these files")
  await page.keyboard.press("Enter")
  await expect(question).toBeVisible()
  // It waits for the person's own answer, so there is nothing to stop.
  await expect(send).toHaveAttribute("aria-busy", "true")
  await expect(send).toHaveAttribute("aria-label", "Send")
  const read = page.waitForResponse("https://vectordev.ai/changelog.json")
  notes.resolve()
  if (await signature(page)) {
    await (await read).finished()
    await page.waitForTimeout(1_000)
    await expect(question).toBeVisible()
    await expect(page.getByRole("dialog")).toHaveCount(1)
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog").filter({ hasText: "News" })).toBeVisible()
  }
  await expect(question).toHaveCount(0)
  await expect(send).not.toHaveAttribute("aria-busy")
  await expect(editor).toHaveText("Sort these files")
})

test("a no-training free model shows no training notice", async ({ page }) => {
  await setup(page, { enabled: true })
  await expect(page.locator('[data-action="prompt-model"]').filter({ visible: true }).first()).toContainText(
    "Maker Coder",
  )
  await expect(page.locator('[data-component="free-model-training-notice"]')).toHaveCount(0)
  await page.locator('[data-action="prompt-model"]').filter({ visible: true }).first().click()
  await openFreeModels(page)
  await expect(page.locator('[data-option-key="vector:maker/coder:free"]')).toBeVisible()
  await expect(modelPicker(page)).not.toContainText("May train on your prompts")
  await expect(page.locator('[data-slot="model-row-training-detail"]')).toHaveCount(0)
})

test("switching agents preserves the selected free model until an explicit paid model choice", async ({ page }) => {
  await setup(page, { enabled: true, paidAgent: true })
  const picker = page.locator('[data-action="prompt-model"]').filter({ visible: true }).first()
  await expect(picker).toContainText("Maker Coder")
  const agent = page.locator('[data-action="prompt-agent"]').filter({ visible: true }).first()
  await agent.click()
  await page.getByRole("option", { name: "specialist", exact: true }).click()
  await expect(agent).toContainText("specialist")
  await expect(picker).toContainText("Maker Coder")

  await picker.click()
  await openSection(page, (await signature(page)) ? "Your API key" : "OpenRouter")
  await page.locator('[data-option-key="openrouter:maker/paid"]').click()
  await expect(picker).toContainText("Paid Specialist")
})

async function recoverFromQuota(page: Page, testInfo: TestInfo, named: Locator) {
  await setup(page, { enabled: true, limited: true })
  const posts: Array<{ path: string; data: unknown }> = []
  await page.route(`**/session/${sessionID}/free-models/resume*`, (route) => {
    posts.push({ path: new URL(route.request().url()).pathname, data: route.request().postDataJSON() })
    return route.fulfill({ json: true })
  })
  page.on("request", (request) => {
    if (request.method() !== "POST") return
    const path = new URL(request.url()).pathname
    if (path.endsWith("/mode")) posts.push({ path, data: { mode: request.postDataJSON().mode } })
    if (/\/session\/[^/]+\/(message|prompt_async)$/.test(path))
      posts.push({ path: "unexpected-prompt", data: request.postDataJSON() })
  })
  const card = page.locator("[data-free-models-limit]")
  await expect(card).toBeVisible()
  await expect(card).toContainText("You've run out of free tokens for today")
  await expect(card).toContainText("More free tokens are available at")
  await expect(card).toContainText("2030")
  // Owner, 23 October 2026: never an allowance, and never shared with other people.
  await expect(card).not.toContainText(/allowance|\bshared\b|\bpool(?:ed)?\b/i)
  await expect(page.getByText("RAW_UPSTREAM_QUOTA_DETAILS_MUST_NOT_RENDER")).toHaveCount(0)
  await expect(page.getByText("Maker Coder:free")).toHaveCount(0)
  await expect(named).toBeVisible()
  // It says when the shared allowance resets and offers the user's own keys, never connecting OpenRouter.
  await expect(card).toContainText("add your own provider key in Settings → Providers")
  await expect(card.getByRole("button", { name: "Connect OpenRouter", exact: true })).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath("free-model-quota.png") })
  await card.getByRole("button", { name: "Continue with connected OpenRouter" }).click()
  await expect(card).toContainText("Continuing this conversation with your OpenRouter account.")
  // The turn goes on in the mode the message box shows, which this conversation had not been told.
  expect(posts).toEqual([
    { path: `/session/${sessionID}/mode`, data: { mode: "manual" } },
    { path: `/session/${sessionID}/free-models/resume`, data: { messageID: assistantID, modelID } },
  ])
  await expect(page.getByText("Please continue this exact task", { exact: true })).toHaveCount(1)
  await expect(page.locator('[data-action="prompt-model"]').filter({ visible: true }).first()).toContainText(
    "Maker Coder",
  )
}

test("without an OpenRouter account, the limit card offers the user's own keys and never OpenRouter", async ({
  page,
}) => {
  // The owner's decision of 17 October 2026: free models run on Vector's shared allowance, and its limit notice never
  // asks anyone to connect an OpenRouter account of their own.
  await setup(page, { enabled: true, limited: true, own: false })
  const prompts: string[] = []
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      /\/session\/[^/]+\/(message|prompt_async)$/.test(new URL(request.url()).pathname)
    )
      prompts.push(request.url())
  })
  const card = page.locator("[data-free-models-limit]")
  await expect(card).toBeVisible()
  await expect(card).toContainText("More free tokens are available at")
  await expect(card).toContainText("2030")
  await expect(card).toContainText("add your own provider key in Settings → Providers")
  await expect(card).not.toContainText("OpenRouter")
  await expect(card.getByRole("button", { name: "Continue with connected OpenRouter" })).toHaveCount(0)
  await card.getByRole("button", { name: "Use my own API key" }).click()
  await expect(page.getByPlaceholder("Search providers")).toBeVisible()
  await page.keyboard.press("Escape")
  expect(prompts).toEqual([])
  await expect(page.getByText("Please continue this exact task", { exact: true })).toHaveCount(1)
})
