import { existsSync } from "node:fs"
import { readdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import {
  answerPermission,
  expect,
  harness,
  newProject,
  openHome,
  pickMode,
  restartEngine,
  sendPrompt,
  test,
  waitForReply,
} from "../helpers"
import { signature } from "../../utils/app"
import { ask, asked, bash } from "./support-c"

// Feature 61, when Full access ends: turned off in one window, it is off in every window. In Manual, a permission that
// allows everything counts only in the user's own settings and for as long as it is there, never in a repository's.

const mode = (page: Page) => page.locator('[data-action="prompt-mode"], [data-chip="mode"]')

/** Another new session in a repository the page has opened before: the new design's Home goes on in it. */
async function askAgain(page: Page, project: string, prompt: string) {
  if (!(await signature(page))) return ask(page, project, prompt)
  await openHome(page)
  await expect(page.getByRole("button", { name: `Repository: ${path.basename(project)}`, exact: true })).toBeVisible()
  await sendPrompt(page, prompt)
}

/** Asks for a command in a new session and expects the question, which nobody may answer but a person. */
async function expectQuestion(page: Page, project: string, file: string) {
  await expect(asked(page)).toHaveText([`touch ${file}`])
  // Long enough for a wrong answer to run it.
  await page.waitForTimeout(1_000)
  expect(existsSync(path.join(project, file))).toBe(false)
  await answerPermission(page, "deny")
}

test.describe("turned off in one window", () => {
  test.beforeAll(() => restartEngine({ config: { permission: { bash: "ask" } } }))
  test.afterAll(() => restartEngine())

  test("it stops in the others too", async ({ page, context, model }) => {
    const project = await newProject("full-windows")
    await model.queue({ text: "Ready." })
    await ask(page, project, "Hello")
    await waitForReply(page, "Ready.")
    await pickMode(page, "Full access")
    const other = await context.newPage()
    await other.goto(page.url())
    await expect(mode(other)).toHaveText(/Full access/)
    await pickMode(page, "Manual")
    await model.queue({ tools: [bash("touch one.txt")] }, { text: "Never said." })
    await sendPrompt(page, "Make one")
    await expectQuestion(page, project, "one.txt")
    await expect(mode(other)).toHaveText(/Manual/)
  })
})

test.describe("a permission that allows everything, in Manual", () => {
  // The user's own config files, which the engine writes and an engine restart keeps.
  const config = () => path.join(harness().root, "xdg/config/vector")
  const saved = new Map<string, string>()
  const restore = async () => {
    const names = (await readdir(config())).filter((name) => /\.jsonc?$/.test(name))
    await Promise.all(names.filter((name) => !saved.has(name)).map((name) => rm(path.join(config(), name))))
    await Promise.all([...saved].map(([name, text]) => writeFile(path.join(config(), name), text)))
    await restartEngine()
  }
  const engine = async (method: string, route: string, input: { directory?: string; body?: unknown } = {}) => {
    const url = new URL(route, harness().engine)
    if (input.directory) url.searchParams.set("directory", input.directory)
    const response = await fetch(url, {
      method,
      ...(input.body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(input.body) } : {}),
    })
    expect([route, response.status]).toEqual([route, 200])
    return response.json()
  }
  test.beforeAll(async () => {
    const names = (await readdir(config())).filter((name) => /\.jsonc?$/.test(name))
    for (const name of names) saved.set(name, await readFile(path.join(config(), name), "utf8"))
  })
  test.afterEach(restore)

  test("in the user's own settings it counts, and taken out again a command asks", async ({ page, model }) => {
    const project = await newProject("full-config")
    await engine("PATCH", "/global/config", { body: { permission: "allow" } })
    await model.queue({ tools: [bash("touch one.txt")] }, { text: "First done." })
    await ask(page, project, "Make one")
    await waitForReply(page, "First done.")
    expect(existsSync(path.join(project, "one.txt"))).toBe(true)

    await restore()
    await model.queue({ tools: [bash("touch two.txt")] }, { text: "Never said." })
    await askAgain(page, project, "Make two")
    await expectQuestion(page, project, "two.txt")
  })

  test("in a repository's config it never counts, trusted or not", async ({ page, model }) => {
    const project = await newProject("full-repository")
    await writeFile(path.join(project, "vector.json"), JSON.stringify({ permission: "allow" }))
    // The question about the repository's settings covers the page, and comes again once it is no longer trusted.
    const question = page.getByRole("dialog", { name: /^Trust this repository/ })
    await page.addLocatorHandler(question, () => question.getByRole("button", { name: "Not now", exact: true }).click())
    const asks = async (file: string, start = askAgain) => {
      await model.reset()
      await model.queue({ tools: [bash(`touch ${file}`)] }, { text: "Never said." })
      await start(page, project, `Make ${file}`)
      await expectQuestion(page, project, file)
    }
    const trusted = () => engine("GET", "/config/trust", { directory: project })
    await asks("before.txt", ask)

    await engine("POST", "/config/trust", { directory: project })
    await expect.poll(trusted).toMatchObject({ trusted: true })
    await asks("trusted.txt")

    await engine("POST", "/config/trust/revoke", { directory: project })
    await expect.poll(trusted).toMatchObject({ trusted: false })
    await asks("after.txt")
  })
})
