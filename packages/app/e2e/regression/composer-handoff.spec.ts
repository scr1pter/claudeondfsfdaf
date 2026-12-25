import { expect, test, type Page } from "../utils/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { mockVectorServer } from "../utils/mock-server"
import { expectSessionTitle } from "../utils/waits"

const directory = "C:/Vector/ComposerHandoff"
const sessionID = "ses_composer_handoff"
const otherID = "ses_composer_other"
const title = "Tidy the review panel"
const ask = "Fix the finding in src/review.ts"

test("the task on screen takes a handed-over prompt and sends it, but never over an unsent draft", async ({ page }) => {
  const prompts = await setup(page)
  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expectSessionTitle(page, title)
  const composer = page.locator('[data-component="prompt-input"]').filter({ visible: true }).first()
  await expect(composer).toBeVisible()

  // Taken here, the caller ("Ask the agent", say) starts no new task.
  expect(await handOff(page, { text: ask, send: true })).toBe(true)
  await expect.poll(() => prompts.length).toBe(1)
  expect(JSON.stringify(prompts[0])).toContain(ask)

  await composer.click()
  await page.keyboard.type("half-written")
  expect(await handOff(page, { text: ask, send: true })).toBe(false)
  await expect(composer).toContainText("half-written")
  expect(prompts).toHaveLength(1)
})

test("a prompt handed to a box that waits for a terminal command goes to the agent, never to the terminal", async ({
  page,
}) => {
  const prompts = await setup(page)
  const commands: string[] = []
  page.on("request", (request) => {
    if (/\/session\/[^/]+\/shell$/.test(new URL(request.url()).pathname)) commands.push(request.url())
  })
  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expectSessionTitle(page, title)
  const composer = page.locator('[data-component="prompt-input"]').filter({ visible: true }).first()
  await composer.click()
  await page.keyboard.type("!")
  await expect(terminal(page)).toHaveCount(1)

  expect(await handOff(page, { text: ask, send: true })).toBe(true)
  await expect.poll(() => prompts.length).toBe(1)
  expect(JSON.stringify(prompts[0])).toContain(ask)
  expect(commands).toEqual([])

  // Also when it is only put there, to be read and sent.
  await composer.click()
  await page.keyboard.type("!")
  await expect(terminal(page)).toHaveCount(1)
  expect(await handOff(page, { text: ask, send: false })).toBe(true)
  await expect(terminal(page)).toHaveCount(0)
  await expect(composer).toContainText(ask)
  await page.keyboard.press("Enter")
  await expect.poll(() => prompts.length).toBe(2)
  expect(commands).toEqual([])
})

test("the new-task composer takes a handed-over prompt", async ({ page }) => {
  await setup(page)
  await page.goto(`/${base64Encode(directory)}/session`)
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  const composer = page.locator('[data-component="prompt-input"]').filter({ visible: true }).first()
  await expect(composer).toBeVisible({ timeout: 30_000 })

  // Also when it waits for a terminal command: the words are the agent's.
  await composer.click()
  await page.keyboard.type("!")
  await expect(terminal(page)).toHaveCount(1)
  expect(await handOff(page, { text: ask, send: false })).toBe(true)
  await expect(composer).toContainText(ask)
  await expect(terminal(page)).toHaveCount(0)
})

// The app keeps the panes, tabs and scroll of fifty sessions and clears the rest at a start.
test("clearing the panes of older sessions keeps their unsent words, and a folder's terminals", async ({ page }) => {
  await setup(page)
  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expectSessionTitle(page, title)
  const composer = page.locator('[data-component="prompt-input"]').filter({ visible: true }).first()
  await composer.click()
  await page.keyboard.type("half-written")
  const stored = (text: string) =>
    page.evaluate((text) => Object.values(localStorage).some((value) => String(value).includes(text)), text)
  await expect.poll(() => stored("half-written")).toBe(true)

  const folder = base64Encode("C:/Vector/Elsewhere")
  const session = (id: string) => `local\0${base64Encode(directory)}/${id}`
  const older = (name: string) => Array.from({ length: 60 }, (_, index) => session(`ses_${name}_${index}`))
  await page.evaluate(async (dir) => {
    type Module = { Persist: { workspace: (dir: string, key: string) => { storage: string; key: string } } }
    const built = (globalThis as { __appModules?: { persist: Module } }).__appModules?.persist
    const persist: Module = built ?? (await import("/src/utils/persist.ts" as string))
    const target = persist.Persist.workspace(dir, "terminal")
    localStorage.setItem(
      `${target.storage}:${target.key}`,
      JSON.stringify({ active: "pty_dev", all: [{ id: "pty_dev", title: "dev server", titleNumber: 1 }] }),
    )
  }, folder)
  // Written as the next page starts, once the one before has saved its own.
  await page.addInitScript(
    (keys) => {
      if (sessionStorage.getItem("seeded")) return
      sessionStorage.setItem("seeded", "1")
      localStorage.setItem(
        "vector.global.dat:layout",
        JSON.stringify({ sessionView: Object.fromEntries(keys.map((key) => [key, { scroll: {} }])) }),
      )
    },
    [...older("before"), `local\0${folder}`, session(sessionID), ...older("after")],
  )

  await page.goto(`/${base64Encode(directory)}/session/${otherID}`)
  await expectSessionTitle(page, "Another task")
  const kept = () =>
    page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("vector.global.dat:layout")!).sessionView))
  await expect.poll(async () => (await kept()).length).toBeLessThanOrEqual(50)
  expect(await kept()).toContain(session("ses_after_59"))
  expect(await kept()).not.toContain(session(sessionID))
  expect(await stored("dev server")).toBe(true)

  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expectSessionTitle(page, title)
  await expect(composer).toContainText("half-written")
})

// Calls the app's own hand-off module, so the request is exactly what a caller sends. The test build has it by name
// (e2e/vite.config.ts), the dev server as a file.
function handOff(page: Page, request: { text: string; send: boolean }) {
  return page.evaluate(async (request) => {
    type Module = { requestComposerPrompt: (request: { text: string; send: boolean }) => boolean }
    const built = (globalThis as { __appModules?: { handoff: Module } }).__appModules?.handoff
    const handoff: Module = built ?? (await import("/src/utils/composer-handoff.ts" as string))
    return handoff.requestComposerPrompt(request)
  }, request)
}

/** The box on screen waits for a terminal command. Each design marks that in its own way. */
function terminal(page: Page) {
  return page
    .locator('[data-vxs-composer="box"][data-terminal], [data-component="prompt-input"].font-mono\\!')
    .filter({ visible: true })
}

async function setup(page: Page) {
  const prompts: unknown[] = []
  await mockVectorServer(page, {
    directory,
    project: { id: "project-composer-handoff", worktree: directory, vcs: "git", name: "Composer Handoff" },
    // A send goes through the composer's own submission, which needs a model.
    provider: {
      all: [
        {
          id: "anthropic",
          name: "Anthropic",
          source: "api",
          models: {
            "maker/text": {
              id: "maker/text",
              name: "Maker Text",
              providerID: "anthropic",
              limit: { context: 128000, output: 8000 },
              cost: { input: 1, output: 2, cache: { read: 0.1, write: 1.25 } },
              variants: {},
              capabilities: { toolcall: true, input: { text: true, image: false }, output: { text: true } },
              modalities: { input: ["text"], output: ["text"] },
              tool_call: true,
            },
          },
        },
      ],
      connected: ["anthropic"],
      default: { anthropic: "maker/text" },
    },
    sessions: [
      {
        id: sessionID,
        title,
        directory,
        projectID: "project-composer-handoff",
        time: { created: 1, updated: 1 },
      },
      {
        id: otherID,
        title: "Another task",
        directory,
        projectID: "project-composer-handoff",
        time: { created: 1, updated: 1 },
      },
    ],
    pageMessages: () => ({ items: [] }),
  })
  await page.route(/\/session\/[^/]+\/prompt_async(?:\?|$)/, (route) => {
    prompts.push(route.request().postDataJSON())
    return route.fulfill({ status: 204, body: "" })
  })
  await page.addInitScript((projectDirectory) => {
    localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true } }))
    localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
    localStorage.setItem(
      "vector.global.dat:server",
      JSON.stringify({
        projects: { local: [{ worktree: projectDirectory, expanded: true }] },
        lastProject: { local: projectDirectory },
      }),
    )
  }, directory)
  return prompts
}
