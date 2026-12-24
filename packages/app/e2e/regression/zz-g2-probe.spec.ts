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
    false,
  )
  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expect(page.locator('[data-component="session-composer"]')).toBeVisible()
  await expect(page.locator("#vector-launch")).toHaveCount(0)
}

const provided = "Free models inside of Vector"
// The section of the person's own OpenRouter account. With a model the account pays for, the new design lists it under
// "Your API key".
const own = /OpenRouter|Your API key/

/** Opens or closes a section by its header, which is a button even when it is the only one. Sections start closed; in
    the new design the one that holds the model in use starts open. */
async function setSection(page: Page, label: string | RegExp, open = true) {
  const header = modelSections(page, label)
  await expect(header).toBeVisible()
  if ((await header.getAttribute("aria-expanded")) !== String(open)) await header.click()
  await expect(header).toHaveAttribute("aria-expanded", String(open))
}

/** The keys of the rows a section shows now. */
const rowsUnder = async (page: Page, label: string) =>
  (await listedModels(page)).find((section) => section.label === label)?.rows

const nameOf = (row: Locator) => row.locator('[data-slot="model-row-name"], [data-slot="name"]')

/** The row of the model in use, checked in either design. */
const checked = (row: Locator) => row.and(row.page().locator('[data-checked], [aria-pressed="true"]'))

test("a selected free model that may train shows only its label, under the composer and on its picker rows", async ({
  page,
}, testInfo) => {
  await setup(page, { enabled: true, mayTrain: true })
  const notice = page.locator('[data-component="free-model-training-notice"]')
  await expect(notice).toBeVisible()
  await expect(notice).toHaveText("May train on your prompts")
  await page.screenshot({ path: testInfo.outputPath("free-model-composer-notice.png") })
  await page.locator('[data-action="prompt-model"]').filter({ visible: true }).first().click()
  // Search shows both copies, whichever is current: each row is its name, the yellow label and its context size.
  await modelSearch(page).fill("maker")
  const size = (await signature(page)) ? "128k" : "128K"
  for (const [key, name] of [
    ["vector:maker/coder:free", "Maker Coder"],
    ["openrouter:maker/coder:free", "Maker Coder (free)"],
  ]) {
    const row = page.locator(`[data-option-key="${key}"]`)
    await expect(row.locator('[data-slot="model-row-training"], [data-slot="tag"][data-tone="needs"]')).toHaveText(
      "May train on your prompts",
    )
    await expect(row.locator('[data-slot="model-row-context"], [data-slot="context"]')).toHaveText(size)
    await expect(row).toHaveText(`${name}May train on your prompts${size}`)
    await expect(row).not.toContainText("Vector itself never trains")
  }
  await expect(page.locator('[data-slot="model-row-training-detail"]')).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath("free-model-training-notice.png") })
})

test("a no-training free model shows no training notice", async ({ page }) => {
  await setup(page, { enabled: true })
  await expect(page.locator('[data-action="prompt-model"]').filter({ visible: true }).first()).toContainText(
    "Maker Coder",
  )
  await expect(page.locator('[data-component="free-model-training-notice"]')).toHaveCount(0)
  await page.locator('[data-action="prompt-model"]').filter({ visible: true }).first().click()
  await setSection(page, provided)
  await expect(page.locator('[data-option-key="vector:maker/coder:free"]')).toBeVisible()
  await expect(page.locator('[data-slot="model-row-training-detail"]')).toHaveCount(0)
  await expect(modelPicker(page)).not.toContainText("May train on your prompts")
})

test("the composer's model button names each copy as the picker does, the user's own with (free)", async ({ page }) => {
  await setup(page, { enabled: true })
  const button = page.locator('[data-action="prompt-model"]').filter({ visible: true }).first()
  await button.click()
  await setSection(page, "OpenRouter")
  await expect.poll(() => rowsUnder(page, "OpenRouter")).toEqual(["openrouter:maker/coder:free"])
  const row = page.locator('[data-option-key="openrouter:maker/coder:free"]')
  await expect(nameOf(row)).toHaveText("Maker Coder (free)")
  await row.click()
  await expect(modelPicker(page)).toHaveCount(0)
  await expect(button).toHaveText("Maker Coder (free)")
  // The chosen copy leads the list, as the first of Recently used or as Current, and stays under OpenRouter, whose
  // count is still all of its models.
  await button.click()
  const top = (await signature(page))
    ? { label: "Current", key: "current:openrouter:maker/coder:free" }
    : { label: "Recently used", key: "recent:openrouter:maker/coder:free" }
  await expect.poll(async () => (await listedModels(page))[0]?.label).toBe(top.label)
  expect((await listedModels(page))[0]!.rows[0]).toBe(top.key)
  const first = page.locator(`[data-option-key="${top.key}"]`)
  await expect(checked(first)).toBeVisible()
  await expect(nameOf(first)).toHaveText("Maker Coder (free)")
  await expect(checked(row)).toBeVisible()
  await expect(
    modelSections(page, "OpenRouter").locator('[data-slot="model-section-count"], [data-slot="meta"]'),
  ).toHaveText("1")
  // Vector's copy is the plain name, on its row and on the button.
  await setSection(page, provided)
  await expect.poll(() => rowsUnder(page, provided)).toEqual(["vector:maker/coder:free"])
  const shared = page.locator('[data-option-key="vector:maker/coder:free"]')
  await expect(nameOf(shared)).toHaveText("Maker Coder")
  await expect(checked(shared)).toHaveCount(0)
  await shared.click()
  await expect(button).toHaveText("Maker Coder")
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
  await setSection(page, own)
  await page.locator('[data-option-key="openrouter:maker/paid"]').click()
  await expect(picker).toContainText("Paid Specialist")
})

// In the old design every section below the model in use starts closed; in the new one the section that holds it is open.
// The old design says which agent and model a message went to; the new one says the model on its chip alone.
test.describe("the old design", () => {
  test.use({ design: "old" })

  test("lists each copy of a free model in its own place, Vector's under Free models inside of Vector, and hides the group when OFF", async ({
    page,
  }, testInfo) => {
    await listsEachCopy(page, testInfo, {
      top: "Current model",
      key: "recent:openrouter:maker/coder:free",
      open: false,
    })
  })

  test("clicking a provider's header shows its models, clicking it again hides them, and the picker remembers", async ({
    page,
  }, testInfo) => {
    await opensAndCloses(page, testInfo, { own: "OpenRouter", open: false })
  })

  test("quota recovery resumes the same failed turn without submitting a new prompt", async ({ page }, testInfo) => {
    await recoverFromQuota(page, testInfo, page.getByText("Build · Maker Coder", { exact: true }))
  })
})

test.describe("the new design", () => {
  test.use({ design: "new" })

  test("lists each copy of a free model in its own place, Vector's under Free models inside of Vector, and hides the group when OFF", async ({
    page,
  }, testInfo) => {
    await listsEachCopy(page, testInfo, {
      top: "Current",
      key: "current:openrouter:maker/coder:free",
      open: true,
    })
  })

  test("clicking a provider's header shows its models, clicking it again hides them, and the picker remembers", async ({
    page,
  }, testInfo) => {
    await opensAndCloses(page, testInfo, { own: "Your API key", open: true })
  })

  test("quota recovery resumes the same failed turn without submitting a new prompt", async ({ page }, testInfo) => {
    await recoverFromQuota(page, testInfo, page.getByRole("button", { name: "Model: Maker Coder", exact: true }))
  })
})

/** `open`: whether the section of the model in use opens by itself. */
async function listsEachCopy(page: Page, testInfo: TestInfo, design: { top: string; key: string; open: boolean }) {
  await setup(page, { enabled: true })
  await page.locator('[data-action="prompt-model"]').filter({ visible: true }).first().click()
  // The current model comes first, above the free models and every provider. The assertion waits: on a loaded runner the
  // picker can draw before the current model's row is known.
  await expect.poll(async () => (await listedModels(page))[0]).toEqual({ label: design.top, rows: [design.key] })
  await setSection(page, provided)
  // A connected OpenRouter account never hides Vector's copy. Rows carry no source caption: Vector's copy is the one
  // under Free models inside of Vector, and the copy on the user's own account is that provider's, named "(free)".
  // Only the tooltip says where each runs.
  await expect.poll(() => rowsUnder(page, provided)).toEqual(["vector:maker/coder:free"])
  const shared = page.locator('[data-option-key="vector:maker/coder:free"]')
  await expect(nameOf(shared)).toHaveText("Maker Coder")
  await expect(shared).toHaveAttribute("title", /Provided by Vector/)
  const picker = modelPicker(page)
  for (const text of ["Provided by Vector", "Your OpenRouter account"]) await expect(picker).not.toContainText(text)
  await page.screenshot({ path: testInfo.outputPath("free-model-picker.png") })
  // Searching opens every section with a match, whichever copy is current: each copy is listed once, in its place.
  await modelSearch(page).fill("maker")
  await expect
    .poll(() => listedModels(page))
    .toEqual([
      { label: provided, rows: ["vector:maker/coder:free"] },
      { label: "OpenRouter", rows: ["openrouter:maker/coder:free"] },
    ])
  const account = page.locator('[data-option-key="openrouter:maker/coder:free"]')
  await expect(nameOf(account)).toHaveText("Maker Coder (free)")
  await expect(account).toHaveAttribute("title", /Your OpenRouter account/)
  await page.keyboard.press("Escape")
  await page.unrouteAll({ behavior: "wait" })
  await setup(page, { enabled: false })
  await page.locator('[data-action="prompt-model"]').filter({ visible: true }).first().click()
  await expect(picker).toBeVisible()
  // OpenRouter is now the only section with a header, and it still opens and closes when clicked.
  const lone = modelSections(page, "OpenRouter")
  await expect(lone).toHaveAttribute("aria-expanded", String(design.open))
  await expect(modelSections(page)).toHaveCount(1)
  await expect(picker).not.toContainText(provided)
  await setSection(page, "OpenRouter")
  await expect(account).toBeVisible()
  await lone.click()
  await expect(lone).toHaveAttribute("aria-expanded", "false")
  await expect(account).toHaveCount(0)
  await lone.click()
  await expect(lone).toHaveAttribute("aria-expanded", "true")
  await expect(account).toBeVisible()
}

/** `open`: whether the section of the model in use, the one on the person's own account, opens by itself. */
async function opensAndCloses(page: Page, testInfo: TestInfo, design: { own: string; open: boolean }) {
  await setup(page, { enabled: true, paidAgent: true })
  const picker = page.locator('[data-action="prompt-model"]').filter({ visible: true }).first()
  await picker.click()
  const provider = modelSections(page, design.own)
  const free = modelSections(page, provided)
  const paid = page.locator('[data-option-key="openrouter:maker/paid"]')
  await expect(provider).toHaveAttribute("aria-expanded", String(design.open))
  await expect(free).toHaveAttribute("aria-expanded", "false")
  await expect(paid).toHaveCount(design.open ? 1 : 0)
  // Headers never take focus from search, so typing and the arrow keys keep driving the list.
  const search = modelSearch(page)
  await search.click()
  await setSection(page, design.own, false)
  await expect(paid).toHaveCount(0)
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
  await expect(modelSections(page)).toHaveCount(0)
  await expect(page.locator('[data-option-key="vector:maker/coder:free"]')).toBeVisible()
  await expect(paid).toBeVisible()
  await search.fill("")
  await expect(provider).toHaveAttribute("aria-expanded", "true")
  await expect(free).toHaveAttribute("aria-expanded", "false")
  // The next picker opens with the same sections open.
  await page.keyboard.press("Escape")
  await picker.click()
  await expect(provider).toHaveAttribute("aria-expanded", "true")
  await expect(free).toHaveAttribute("aria-expanded", "false")
  await expect(paid).toBeVisible()
}

async function recoverFromQuota(page: Page, testInfo: TestInfo, named: Locator) {
  await setup(page, { enabled: true, limited: true })
  const posts: Array<{ path: string; data: unknown }> = []
  await page.route(`**/session/${sessionID}/free-models/resume*`, (route) => {
    posts.push({ path: new URL(route.request().url()).pathname, data: route.request().postDataJSON() })
    return route.fulfill({ json: true })
  })
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      /\/session\/[^/]+\/(message|prompt_async)$/.test(new URL(request.url()).pathname)
    )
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
  expect(posts).toEqual([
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

test("probe focus", async ({ page }) => {
  await page.addInitScript(() => {
    const real = HTMLElement.prototype.focus
    const log: string[] = []
    Object.assign(window, { __focus: log })
    const raf = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (run) => {
      const from = new Error().stack ?? ""
      return raf((at) => {
        Object.assign(window, { __from: from })
        run(at)
        Object.assign(window, { __from: "" })
      })
    }
    HTMLElement.prototype.focus = function (...args) {
      log.push(`${Math.round(performance.now())} ${this.getAttribute("data-component") ?? this.tagName} raf-from: ${((window as unknown as { __from?: string }).__from ?? "").split("\n").slice(1, 9).join(" < ")}`)
      return real.apply(this, args)
    }
  })
  await setup(page, { enabled: true, paidAgent: true })
  await page.evaluate(() => localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true, showCustomAgents: true } })))
  await page.addInitScript(() => localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true, showCustomAgents: true } })))
  await page.reload()
  await expect(page.locator('[data-action="prompt-agent"]').filter({ visible: true }).first()).toBeVisible()
  await page.evaluate(() => ((window as unknown as { __focus: string[] }).__focus.length = 0))
  await page.locator('[data-action="prompt-model"]').filter({ visible: true }).first().click()
  await expect(modelPicker(page)).toBeVisible()
  const gone = await modelPicker(page).waitFor({ state: "detached", timeout: 8000 }).then(() => true, () => false)
  console.log("PICKER GONE", gone, JSON.stringify(await page.evaluate(() => (window as unknown as { __focus: string[] }).__focus), null, 1))
})
