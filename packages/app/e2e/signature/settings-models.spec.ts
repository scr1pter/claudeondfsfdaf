// Settings > Default models in the Signature shell (U38A): the switches keep today's picker choice, the jobs write
// today's config keys, and Check asks the engine only when it is pressed. Every provider, model and model server is
// made up (e2e/tools/signature-scenarios/models.ts); nothing here reaches a real one.
// Run: bunx playwright test e2e/signature/settings-models.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, { type ModelsOptions } from "../tools/signature-scenarios/models"
import { settingsSample } from "../tools/signature-scenarios/settings"
import { seedSignature } from "./flag"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"

async function open(
  page: Page,
  input: ModelsOptions & {
    width?: number
    on?: boolean
    capabilities?: Record<string, unknown>
    failing?: boolean
  } = {},
) {
  const setup = scenario({ ...input, settings: "models" })
  if (input.capabilities) setup.mock.capabilities = input.capabilities
  await page.setViewportSize({ width: input.width ?? 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: input.on ?? true,
    storage: {
      ...setup.storage,
      ...settingsSample("general").storage,
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  if (input.on === false) return
  await page.locator("[data-vxs-sidebar]").waitFor()
  if (input.failing) await failConfig(page, true)
  await page.keyboard.press("F9")
  await view(page).waitFor()
}

const failConfig = (page: Page, failing: boolean) =>
  page.evaluate(
    (value) => (window as unknown as { failConfig: (value: boolean) => Promise<boolean> }).failConfig(value),
    failing,
  )
const review = (page: Page) => page.locator('[data-role="review"] [data-part="review"]')
const view = (page: Page) => page.locator('[data-vxs-models="page"]')
const button = (page: Page, name: string) => view(page).getByRole("button", { name, exact: true })
const toggle = (page: Page, name: string) => view(page).getByRole("switch", { name, exact: true })
const show = (page: Page, model: string) => toggle(page, `Show ${model} in the model picker`)
const flip = (page: Page, model: string) =>
  view(page)
    .locator('[data-part="switch"]', {
      has: page.getByRole("switch", { name: `Show ${model} in the model picker`, exact: true }),
    })
    .locator('[data-slot="control"]')
    .click()
const card = (page: Page, name: string) => view(page).getByRole("button", { name: new RegExp(`^${name}`) })
const chip = (page: Page, job: string) => view(page).getByRole("button", { name: new RegExp(`^${job} model: `) })
const menu = (page: Page) => page.locator("[data-vxs-models-menu]")
const hidden = (page: Page) =>
  page.evaluate(() =>
    (
      JSON.parse(localStorage.getItem("vector.global.dat:model") ?? "{}") as {
        user: { modelID: string; visibility: string }[]
      }
    ).user
      .filter((item) => item.visibility === "hide")
      .map((item) => item.modelID),
  )
/** Bodies of the requests that change the config. */
function patches(page: Page) {
  const sent: unknown[] = []
  page.on("request", (request) => {
    if (request.method() === "PATCH" && new URL(request.url()).pathname === "/global/config")
      sent.push(request.postDataJSON())
  })
  return sent
}

test("a switch shows or hides its model in the picker, and the card counts it", async ({ page }) => {
  await open(page)
  await expect(card(page, "Your API key")).toContainText("4 of 12 in the picker")
  await expect(show(page, "Your API key model 1")).toBeChecked()
  await flip(page, "Your API key model 1")
  await expect(show(page, "Your API key model 1")).not.toBeChecked()
  await expect(card(page, "Your API key")).toContainText("3 of 12 in the picker")
  expect(await hidden(page)).toContain("key-1")
  await flip(page, "Codium model 4")
  await expect(show(page, "Codium model 4")).toBeChecked()
  expect(await hidden(page)).not.toContain("codium-4")

  await expect(toggle(page, "Codium Auto stays in the model picker")).toBeDisabled()
  await expect(show(page, "Codium model 7")).toBeDisabled()
  await expect(show(page, "embed-small")).toBeDisabled()
  await expect(show(page, "embed-small")).not.toBeChecked()
})

test("every Codium model says the plan it starts at, and an engine that does not name it shows none", async ({
  page,
}) => {
  const tags = (page: Page) => view(page).locator('[data-part="codium"]:not([data-auto])')
  await open(page)
  await expect(tags(page).nth(3)).toContainText("Plus and up")
  await expect(tags(page).nth(4)).toContainText("Max and up")
  await expect(tags(page).nth(5)).toContainText(/Ultra(?! and up)/)
  await open(page, { unnamed: true })
  await expect(tags(page).nth(5)).toContainText("Ultra")
  await expect(tags(page).filter({ hasText: "and up" })).toHaveCount(0)
})

test("a provider opens and closes, and Show 8 more lists the rest", async ({ page }) => {
  await open(page)
  await expect(show(page, "Your API key model 5")).toHaveCount(0)
  await button(page, "Show 8 more").click()
  await expect(show(page, "Your API key model 12")).toBeVisible()
  await button(page, "Show fewer").click()
  await expect(show(page, "Your API key model 5")).toHaveCount(0)
  await card(page, "Custom provider").click()
  await expect(show(page, "Custom provider model 3")).toBeVisible()
  await card(page, "Your API key").click()
  await expect(show(page, "Your API key model 1")).toHaveCount(0)
})

test("search looks through every provider and server, and Escape clears it before it closes", async ({ page }) => {
  await open(page)
  const search = page.getByRole("textbox", { name: "Search models" })
  await search.fill("model 12")
  for (const at of [5, 6, 7, 8, 9, 10, 11, 12]) {
    await search.fill(`model ${at}`)
    const before = await show(page, `Your API key model ${at}`).isChecked()
    await flip(page, `Your API key model ${at}`)
    await expect(show(page, `Your API key model ${at}`)).toBeChecked({ checked: !before })
  }
  // A provider that was closed opens for a match, and stays closed without one.
  await expect(card(page, "Custom provider")).toHaveAttribute("aria-expanded", "false")
  await search.fill("custom provider model 3")
  await expect(show(page, "Custom provider model 3")).toBeVisible()
  await search.fill("model 12")
  await expect(view(page).getByText("No Vector Codium models match “model 12”.")).toBeVisible()
  await expect(view(page).getByText("No models on gpu-box match “model 12”.")).toBeVisible()
  await expect(view(page).getByText("No models on this computer match “model 12”.")).toBeVisible()
  await search.press("Escape")
  await expect(search).toHaveValue("")
  await expect(view(page)).toBeVisible()
  // By the model's id and by its provider's name, which the card does not show.
  for (const term of ["cs-32", "desk models"]) {
    await search.fill(term)
    await expect(show(page, "coder-small")).toBeVisible()
    await expect(show(page, "coder-large")).toHaveCount(0)
  }
  await search.fill("coder")
  await expect(show(page, "coder-small")).toBeVisible()
  await page.getByRole("button", { name: "Clear model search" }).click()
  await expect(search).toBeFocused()
  await expect(search).toHaveValue("")
})

test("a job's model is saved under the config key Vector Local's Roles uses, and can be cleared", async ({ page }) => {
  const sent = patches(page)
  await open(page)
  await chip(page, "Main agent").click()
  await expect(menu(page).getByText("Now follows the session's model")).toBeVisible()
  // The one already chosen only closes the menu.
  await menu(page).getByRole("button", { name: "Same as the session's model" }).click()
  await expect(menu(page)).toHaveCount(0)
  await chip(page, "Titles and summaries").click()
  await menu(page).getByRole("button", { name: "Picked by Vector from the allowed models" }).click()
  await expect(menu(page)).toHaveCount(0)
  expect(sent).toEqual([])
  await chip(page, "Main agent").click()
  await menu(page).getByRole("textbox").fill("coder")
  await expect(menu(page).getByRole("button", { name: /Same as/ })).toHaveCount(0)
  await menu(page)
    .getByRole("button", { name: /coder-large/ })
    .hover()
  await expect(menu(page).getByText("Sends this job's requests to your model server gpu-box")).toBeVisible()
  await menu(page)
    .getByRole("button", { name: /coder-large/ })
    .click()
  await expect(menu(page)).toHaveCount(0)
  await expect(chip(page, "Main agent")).toHaveAccessibleName("Main agent model: coder-large")

  await chip(page, "Vectorscope").click()
  await menu(page)
    .getByRole("button", { name: /coder-small/ })
    .click()
  await expect(view(page).locator('[data-role="review"] [data-part="to"]')).toHaveText("this computer")
  await chip(page, "Vectorscope").click()
  await menu(page).getByRole("button", { name: "Same as the session's model" }).click()
  await expect(view(page).getByText("wherever the session's model runs")).toBeVisible()
  expect(sent).toEqual([
    { model: "gpu-box/coder-large" },
    { agent: { review: { model: "this-computer/cs-32" } } },
    { agent: { review: { model: "" } } },
  ])
})

test("a free model that may train on prompts says so wherever the page offers it", async ({ page }) => {
  await open(page, { free: true })
  const label = "May train on your prompts"
  await chip(page, "Titles and summaries").click()
  const row = menu(page).getByRole("button", { name: /^Free model 1/ })
  await expect(row).toContainText(label)
  await expect(menu(page).getByRole("button", { name: /^Free model 2/ })).not.toContainText(label)
  await row.hover()
  await expect(menu(page).locator('[data-part="foot"]')).toHaveText("Sends this job's requests to Vector")
  await page.keyboard.press("Escape")
  await expect(menu(page)).toHaveCount(0)

  await page.getByRole("textbox", { name: "Search models" }).fill("Free model")
  const listed = (name: string) => view(page).locator('[data-part="model"]').filter({ hasText: name })
  await expect(listed("Free model 1")).toContainText(label)
  await expect(listed("Free model 2")).toBeVisible()
  await expect(listed("Free model 2")).not.toContainText(label)
})

test("a model is found by the name it is shown under, on the page and in a job's menu", async ({ page }) => {
  await open(page, { free: true })
  await page.getByRole("textbox", { name: "Search models" }).fill("auto (f")
  await expect(show(page, "Auto (free)")).toBeVisible()
  await expect(show(page, "Free model 1")).toHaveCount(0)
  await chip(page, "Titles and summaries").click()
  await menu(page).getByRole("textbox").fill("auto (f")
  await expect(menu(page).getByRole("button", { name: /^Auto \(free\)/ })).toBeVisible()
  await expect(menu(page).getByRole("button", { name: /^Free model 1/ })).toHaveCount(0)
})

test("the keys of a word an input method is still writing do nothing else on the page", async ({ page }) => {
  await open(page)
  const press = (field: Locator, key: string) => field.dispatchEvent("keydown", { key, isComposing: true })
  const search = page.getByRole("textbox", { name: "Search models" })
  await search.fill("coder")
  await press(search, "Escape")
  await expect(search).toHaveValue("coder")
  await search.fill("")

  await chip(page, "Judge").click()
  const field = menu(page).getByRole("textbox")
  await press(field, "ArrowDown")
  await press(field, "Escape")
  await page.keyboard.type("nothing like it")
  await expect(field).toHaveValue("nothing like it")
  await expect(menu(page).getByText("No models match.")).toBeVisible()
})

test("the menu works with the keyboard and hands focus back", async ({ page }) => {
  await open(page)
  await chip(page, "Judge").focus()
  await page.keyboard.press("Enter")
  await expect(menu(page).getByRole("textbox")).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(menu(page).getByRole("button", { name: "Same as the session's model" })).toBeFocused()
  await page.keyboard.press("ArrowUp")
  await page.keyboard.type("nothing like it")
  await expect(menu(page).getByText("No models match.")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(menu(page)).toHaveCount(0)
  await expect(chip(page, "Judge")).toBeFocused()
  await expect(view(page)).toBeVisible()
})

test("Check asks the engine only when pressed, and Load it anyway answers its question", async ({ page }) => {
  const asked: unknown[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/local/check")
      asked.push(request.postDataJSON())
  })
  await open(page, { check: "ask", reviewer: "gpu-box/coder-large" })
  await expect(view(page).locator('[data-state="ready"]')).toHaveCount(2)
  expect(asked).toEqual([])
  await button(page, "Check the Vectorscope model").click()
  await expect(view(page).getByText(/^Needs your answer first\. /)).toBeVisible()
  await button(page, "Load it anyway").click()
  await expect(view(page).getByText("Works with Vector's tools")).toBeVisible()
  await expect(button(page, "Load it anyway")).toHaveCount(0)
  const model = "gpu-box/coder-large"
  expect(asked).toEqual([
    { model, role: "review" },
    { model, role: "review", confirmed: true },
  ])
})

test("a check the engine could not run says so in today's words", async ({ page }) => {
  await open(page, { check: "error", reviewer: "gpu-box/coder-large" })
  await button(page, "Check the Vectorscope model").click()
  await expect(view(page).locator('[data-role="review"] [data-part="found"]')).toHaveText(
    "Vector could not reach its engine. Try again in a moment.",
  )
})

test("Vector Local on: cloud models are refused, say why, and cannot be chosen", async ({ page }) => {
  const sent = patches(page)
  await open(page, { local: true })
  await button(page, "Why are cloud models off").click()
  await expect(view(page).getByText(/so Vector Codium is refused/)).toBeVisible()
  await button(page, "Why are your providers' models off").click()
  await expect(view(page).getByText(/Your keys stay saved in Providers & keys/)).toBeVisible()
  // The engine lists no models of Codium or of a provider a person set up: each is drawn with the engine's reason.
  const reason = "Its models run on servers outside your company."
  await expect(view(page).locator('[data-part="refused"]')).toHaveText([
    `Vector Codium${reason}`,
    `Custom providerCustom${reason}`,
  ])
  await expect(card(page, "Your API key")).not.toContainText("Custom")
  await expect(show(page, "Your API key model 1")).toBeDisabled()
  await expect(show(page, "coder-large")).toBeEnabled()
  await expect(button(page, "View usage")).toBeDisabled()
  await expect(chip(page, "Vectorscope")).toHaveAccessibleName("Vectorscope model: Off in Vector Local")
  await expect(view(page).getByText("Sends no code")).toBeVisible()
  await chip(page, "Main agent").click()
  const refused = menu(page)
    .getByRole("button", { name: /Your API key model 1/ })
    .first()
  await expect(refused).toHaveAttribute("aria-disabled", "true")
  await refused.dispatchEvent("click")
  await expect(menu(page)).toBeVisible()
  expect(sent).toEqual([])
})

test("a company lock keeps the jobs as they are, and the repository's own file is shown", async ({ page }) => {
  await open(page, { locked: true, review: { version: 1, triageModel: "gpu-box/coder-small" } })
  await expect(chip(page, "Main agent")).toBeDisabled()
  await expect(chip(page, "Vectorscope")).toBeDisabled()
  await expect(chip(page, "Titles and summaries")).toBeEnabled()
  await expect(view(page).getByText("Triage model: gpu-box/coder-small")).toBeVisible()
})

test("View usage opens the Usage page", async ({ page }) => {
  await open(page)
  await button(page, "View usage").click()
  await expect(page.getByRole("heading", { level: 1, name: "Usage & streak" })).toBeVisible()
})

for (const name of ["Vector Local", "Add server"]) {
  test(`${name} opens the Vector Local page`, async ({ page }) => {
    await open(page)
    await button(page, name).click()
    await expect(page).toHaveURL(/\/place\/settings\/local$/)
    await expect(page.locator('[data-vxs-settings="content"] h1')).toHaveText("Vector Local")
  })
}

test("Providers & keys opens its page", async ({ page }) => {
  await open(page)
  await button(page, "Providers & keys").press("Enter")
  await expect(page).toHaveURL(/\/place\/settings\/providers$/)
  await expect(page.locator('[data-vxs-settings="content"] h1')).toHaveText("Providers")
  // The button went with its page: the keyboard goes on in the new one.
  await expect(page.locator('[data-vxs-settings="content"]')).toBeFocused()
})

test("Check beside a cloud model says why it cannot be checked, and sends nothing", async ({ page }) => {
  const asked: string[] = []
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/local/check") asked.push(request.url())
  })
  await open(page)
  await expect(chip(page, "Vectorscope")).toHaveAccessibleName("Vectorscope model: Codium Auto")
  await button(page, "Check the Vectorscope model").click()
  await expect(view(page).locator('[data-role="review"] [data-part="found"]')).toHaveText(
    "Vector can check only a model on a server you or someone hosts.",
  )
  expect(asked).toEqual([])
})

test("while VectorScope runs reviews itself, the row says which reviews it is about and what the service uses", async ({
  page,
}) => {
  const scoped = "for pull request reviews and vector review"
  await open(page)
  await expect(review(page)).toContainText("Sends the diff to")
  await expect(review(page)).not.toContainText(scoped)

  await open(page, { scope: { model: "gpu-box/coder-medium" } })
  await expect(review(page)).toContainText(scoped)
  await expect(review(page)).toContainText("Reviews VectorScope runs itself use coder-medium.")

  await open(page, { scope: {} })
  await expect(review(page)).toContainText("Reviews VectorScope runs itself use Vector's default model.")

  await open(page, { capabilities: { connections: true } })
  await expect(review(page)).toContainText(scoped)
})

test("a server is called reachable only when it was found, and is asked once a visit", async ({ page }) => {
  const asked: string[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/local/probe")
      asked.push((request.postDataJSON() as { url: string }).url)
  })
  await open(page, { probe: "none" })
  await expect.poll(() => asked.toSorted()).toEqual(["http://gpu-box:8000", "http://localhost:8080"])
  await chip(page, "Main agent").click()
  await menu(page)
    .getByRole("button", { name: /coder-large/ })
    .click()
  await expect(chip(page, "Main agent")).toHaveAccessibleName("Main agent model: coder-large")
  await expect(view(page).locator('[data-part="reach"]')).toHaveCount(0)
  expect(asked).toHaveLength(2)
})

test("a config that cannot be read is not shown as nothing set, and Try again reads it", async ({ page }) => {
  await open(page, { failConfig: true, failing: true })
  await expect(view(page).getByRole("alert")).toContainText("Vector could not read which model does each job.")
  await expect(chip(page, "Main agent")).toHaveAccessibleName("Main agent model: Not read")
  await failConfig(page, false)
  await button(page, "Try again").click()
  await expect(view(page).getByRole("alert")).toHaveCount(0)
  await expect(chip(page, "Vectorscope")).toHaveAccessibleName("Vectorscope model: Codium Auto")

  // A later read that fails keeps what was read.
  await failConfig(page, true)
  await chip(page, "Main agent").click()
  await menu(page)
    .getByRole("button", { name: /coder-large/ })
    .click()
  await expect(view(page).getByRole("alert")).toContainText("These are the ones it read last.")
  await expect(chip(page, "Vectorscope")).toHaveAccessibleName("Vectorscope model: Codium Auto")
})

test("an invited guest is told whose the jobs' models are", async ({ page }) => {
  await open(page, { guest: true })
  await expect(view(page).getByText("The model for each job is visible to the owner of this Vector.")).toBeVisible()
  await expect(view(page).locator('[data-part="job"]')).toHaveCount(0)
})

test("a review.json that could not be read is not said to set nothing", async ({ page }) => {
  await open(page, { review: "error" })
  await expect(review(page)).toContainText("Vector could not read this repository's .vector/review.json.")
  await expect(review(page)).not.toContainText("sets none")
  await expect(review(page)).not.toContainText("Triage model")
  await open(page)
  await expect(review(page)).toContainText("vector sets none.")
})

for (const width of [1132, 977, 900]) {
  test(`the page fits in a window of ${width} px`, async ({ page }) => {
    await open(page, { width })
    await card(page, "Custom provider").click()
    for (const width of [1360, 900]) {
      await page.setViewportSize({ width, height: 860 })
      const content = page.locator('[data-vxs-settings="content"]')
      await expect.poll(() => content.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
      const clipped = await page.locator('[data-vxs-settings="page"] > [data-part="column"]').evaluate((root) => {
        const edge = root.getBoundingClientRect()
        return [
          ...root.querySelectorAll(
            "button, input[type=text], [data-part=switch], [data-part=tag], [data-part=reach], [data-part=to]",
          ),
        ]
          .map((node) => ({ node, box: node.getBoundingClientRect() }))
          .filter((item) => item.box.left < edge.left - 0.5 || item.box.right > edge.right + 0.5)
          .map((item) => item.node.getAttribute("aria-label") ?? item.node.textContent)
      })
      expect(clipped).toEqual([])
    }
    await chip(page, "Deep research").click()
    const box = (await menu(page).boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(900)
  })
}

test("with the switch off, today's app has none of it", async ({ page }) => {
  await open(page, { on: false })
  await expect(page.locator("html")).not.toHaveAttribute("data-shell", "signature")
  await page.keyboard.press("F9")
  await expect(page.locator("[data-vxs-models]")).toHaveCount(0)
})

test("the page draws at once however slow the engine is to answer", async ({ page }) => {
  const setup = scenario({ settings: "models" })
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  // From here the engine takes every question and answers none.
  await page.route(/(?:127\.0\.0\.1|localhost):4096\//, () => {})
  await page.keyboard.press("F9")
  await expect(page.locator('[data-vxs-settings="content"] h1')).toBeVisible()
})

test("a job's model changed and changed back quickly ends on the one picked last", async ({ page }) => {
  const sent = patches(page)
  await open(page)
  const held = Promise.withResolvers<void>()
  await page.route(/\/global\/config(?:\?|$)/, async (route) => {
    if (route.request().method() === "PATCH") await held.promise
    return route.fallback()
  })
  await chip(page, "Main agent").click()
  await menu(page)
    .getByRole("button", { name: /coder-large/ })
    .click()
  await expect(menu(page)).toHaveCount(0)
  await chip(page, "Main agent").click()
  await menu(page).getByRole("button", { name: "Same as the session's model" }).click()
  await expect(menu(page)).toHaveCount(0)
  held.resolve()
  await expect.poll(() => sent).toEqual([{ model: "gpu-box/coder-large" }, { model: "" }])
  await expect(chip(page, "Main agent")).toHaveAccessibleName("Main agent model: Same as the session's model")
})

test("a job's save that never answers holds back no other job, and a failed one loses no later choice", async ({
  page,
}) => {
  const sent = patches(page)
  await open(page)
  const held = Promise.withResolvers<void>()
  const seen = { main: 0 }
  await page.route(/\/global\/config(?:\?|$)/, async (route) => {
    if (route.request().method() !== "PATCH" || !("model" in route.request().postDataJSON())) return route.fallback()
    if (++seen.main > 1) return route.fallback()
    await held.promise
    return route.fulfill({ status: 500, json: {} })
  })
  const pick = async (job: string, name: RegExp | string) => {
    await chip(page, job).click()
    await menu(page).getByRole("button", { name }).click()
    await expect(menu(page)).toHaveCount(0)
  }
  const same = "Same as the session's model"
  await pick("Main agent", /coder-large/)
  await pick("Vectorscope", /coder-small/)
  await expect
    .poll(() => sent)
    .toEqual([{ model: "gpu-box/coder-large" }, { agent: { review: { model: "this-computer/cs-32" } } }])
  await pick("Main agent", same)
  await pick("Main agent", /coder-large/)
  held.resolve()
  await pick("Main agent", same)
  await expect.poll(() => sent.length).toBe(5)
  expect(sent.at(-1)).toEqual({ model: "" })
  await expect(chip(page, "Main agent")).toHaveAccessibleName(`Main agent model: ${same}`)
  await expect(view(page).getByRole("alert")).toHaveCount(0)
})
