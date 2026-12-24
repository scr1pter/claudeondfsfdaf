import { existsSync, readFileSync } from "node:fs"
import { mkdir, rm, writeFile } from "node:fs/promises"
import type { Page } from "@playwright/test"
import { expect, harness, newSession, openProject, restartEngine, test } from "../helpers"
import { engine, modelButton, openModelPicker, openSessionID, paths, pickModel, typeAndSend } from "./support"

// Feature 18: free models and the one-time "may train on your prompts" consent. The free catalog comes from
// vectordev.ai, which this suite cannot reach: the spec plants the catalog file the engine keeps in its cache (the
// engine serves a saved catalog while the site is unreachable) and signs the engine in to Vector with VECTOR_CLI_TOKEN,
// as the CLI does. One model's provider may train on prompts (Poolside), the other's does not (Google AI Studio).
//
// Limit: a free model's chat goes to https://vectordev.ai/api/free-models/chat, fixed in core/src/free-models.ts, so the
// prompt the spec lets through is admitted and recorded by the engine but its answer never arrives here.
const MAY_TRAIN = "poolside/laguna-s-2.1:free"
const NO_TRAINING = "google/gemma-4-31b-it:free"

test.afterAll(async () => {
  await rm(paths().freeCatalog, { force: true })
  await rm(paths().trainingConsent, { force: true })
  await restartEngine()
})

async function plantCatalog() {
  await mkdir(paths().cache, { recursive: true })
  await writeFile(
    paths().freeCatalog,
    JSON.stringify({
      enabled: true,
      updatedAt: Date.now(),
      models: [
        {
          id: MAY_TRAIN,
          name: "Poolside: Laguna S 2.1",
          contextLength: 131072,
          maxOutputTokens: 8192,
          providers: [{ id: "poolside", name: "Poolside", retention: "May train", dataPolicy: "may-train" }],
        },
        {
          id: NO_TRAINING,
          name: "Google: Gemma 4 31B",
          contextLength: 262144,
          maxOutputTokens: 8192,
          providers: [{ id: "google-ai-studio", name: "Google AI Studio", retention: "55 days", dataPolicy: "no-training" }],
        },
      ],
    }),
  )
}

function consent() {
  return engine<{ training: boolean }>("/provider/free-models/consent")
}

/** Sessions the page creates and prompts it sends, as the engine receives them. */
function sends(page: Page) {
  const posts: string[] = []
  page.on("request", (request) => {
    if (request.method() !== "POST" || !request.url().startsWith(harness().engine)) return
    const route = new URL(request.url()).pathname
    if (/^\/session(\/[^/]+\/(message|prompt[^/]*))?$/.test(route)) posts.push(route)
  })
  return posts
}

type Stored = { info: { role: string; model?: { providerID: string; modelID: string } }; parts: { type: string; text?: string }[] }

async function userMessages(id: string) {
  const messages = await engine<Stored[]>(`/session/${id}/message`)
  return messages
    .filter((message) => message.info.role === "user")
    .map((message) => ({
      model: message.info.model,
      text: message.parts.flatMap((part) => (part.type === "text" && part.text ? [part.text] : [])).join(""),
    }))
}

async function stop(id: string) {
  await fetch(`${harness().engine}/session/${id}/abort`, { method: "POST" })
}

test("the picker labels the model that may train; sending to it asks first, and Don't send sends nothing", async ({
  page,
}) => {
  await rm(paths().trainingConsent, { force: true })
  await plantCatalog()
  await restartEngine({ env: { VECTOR_CLI_TOKEN: "acceptance-token" } })
  expect(await consent()).toEqual({ training: false })
  const posts = sends(page)
  await openProject(page)
  await newSession(page)

  // Both free models are offered; only the one whose provider may train carries the label.
  const picker = await openModelPicker(page)
  await picker.getByRole("searchbox").first().fill("free")
  const laguna = picker.locator('[data-component="menu-v2-item"]').filter({ hasText: /Laguna/ }).first()
  const gemma = picker.locator('[data-component="menu-v2-item"]').filter({ hasText: /Gemma/ }).first()
  await expect(laguna).toBeVisible()
  await expect(gemma).toBeVisible()
  await expect(laguna.locator('[data-slot="model-row-training"]')).toHaveText("May train on your prompts")
  await expect(gemma.locator('[data-slot="model-row-training"]')).toHaveCount(0)
  await laguna.click()
  await expect(picker).toBeHidden()
  await expect(modelButton(page)).toContainText(/Laguna/)
  await expect(page.locator('[data-component="free-model-training-notice"]').first()).toContainText(
    "May train on your prompts",
  )

  // The first prompt to it asks; Don't send keeps the prompt in the editor and sends nothing.
  await typeAndSend(page, "Summarise the README for me")
  const question = page.getByRole("dialog").filter({ has: page.locator('[data-component="free-model-training"]') })
  await expect(question).toBeVisible()
  await expect(question).toContainText("May train on your prompts")
  await question.locator('[data-action="free-model-training-cancel"]').click()
  await expect(question).toBeHidden()
  await expect(page.getByRole("textbox", { name: /^Ask anything/ })).toContainText("Summarise the README for me")
  expect(posts).toEqual([])
  expect(page.url()).not.toMatch(/\/session\/ses_/)
  expect(existsSync(paths().trainingConsent)).toBe(false)
  expect(await consent()).toEqual({ training: false })
})

test("Accept and send records the consent and sends; the next prompt does not ask; Withdraw makes it ask again", async ({
  page,
}) => {
  await rm(paths().trainingConsent, { force: true })
  await plantCatalog()
  await restartEngine({ env: { VECTOR_CLI_TOKEN: "acceptance-token" } })
  await openProject(page)
  await newSession(page)
  await pickModel(page, "laguna", /Laguna/)

  await typeAndSend(page, "Summarise the README for me")
  const question = page.getByRole("dialog").filter({ has: page.locator('[data-component="free-model-training"]') })
  await expect(question).toBeVisible()
  await question.locator('[data-action="free-model-training-accept"]').click()
  await expect(question).toBeHidden()

  // The engine keeps the acceptance in a file of its own and the prompt went to the free model.
  const id = await openSessionID(page)
  await expect.poll(() => existsSync(paths().trainingConsent)).toBe(true)
  expect(JSON.parse(readFileSync(paths().trainingConsent, "utf8"))).toMatchObject({ version: 1, training: true })
  expect(await consent()).toEqual({ training: true })
  await expect
    .poll(() => userMessages(id))
    .toEqual([{ model: expect.objectContaining({ modelID: MAY_TRAIN }), text: "Summarise the README for me" }])
  await stop(id)

  // Accepted once, a later prompt goes without the question.
  await typeAndSend(page, "And list its headings")
  await expect.poll(async () => (await userMessages(id)).map((message) => message.text)).toEqual([
    "Summarise the README for me",
    "And list its headings",
  ])
  await expect(question).toHaveCount(0)
  await stop(id)

  // The free models card in the Help panel says it was accepted, at once and after a reload, and offers to withdraw it.
  const help = page.getByRole("complementary", { name: "Vector Help AI Assistant" })
  const accepted = help.locator('[data-component="free-models-card"] [data-slot="free-models-training-consent"]')
  const openHelp = async () => {
    await page.getByRole("button", { name: "Help", exact: true }).click()
    // In a browser this row opens the Help panel; the desktop's saves its log instead.
    await page.getByRole("dialog", { name: "Vector help" }).getByRole("button", { name: "Diagnostics" }).click()
    await expect(help).toBeVisible()
  }
  await openHelp()
  await expect(accepted).toBeVisible()
  await page.reload()
  await openHelp()
  await expect(accepted).toBeVisible()
  await accepted.getByRole("button", { name: "Withdraw" }).click()
  await expect(accepted).toBeHidden()
  expect(existsSync(paths().trainingConsent)).toBe(false)
  expect(await consent()).toEqual({ training: false })
  await help.getByRole("button", { name: "Close help" }).click()
  await expect(help).toBeHidden()

  // Withdrawn, the next prompt asks again.
  await typeAndSend(page, "One more question")
  await expect(question).toBeVisible()
  await question.locator('[data-action="free-model-training-cancel"]').click()
  await expect(question).toBeHidden()
  expect((await userMessages(id)).map((message) => message.text)).not.toContain("One more question")
})
