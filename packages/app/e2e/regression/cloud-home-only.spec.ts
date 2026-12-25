import { expect, test, type Page } from "../utils/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { mockVectorServer } from "../utils/mock-server"
import { expectSessionTitle } from "../utils/waits"

const directory = "C:/Vector/CloudHomeOnly"
const sessionID = "ses_cloud_home_only"
const prompt = "Add sign-in with a users table"

test("a task's view has no Cloud controls", async ({ page }, testInfo) => {
  const prompts = await setup(page)
  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expectSessionTitle(page, prompt)
  // An absence check passes at once, so wait until the header tools have rendered: the review toggle sits in the
  // same row the Cloud button rendered in, after the launch screen goes.
  await expect(page.locator("#vector-launch")).toHaveCount(0)
  const header = page.locator("[data-vector-session-header]")
  await expect(header.getByRole("button", { name: "Toggle review" })).toBeVisible()
  await expect(header.getByRole("button", { name: /Vector Cloud/ })).toHaveCount(0)
  await expect(page.locator(".vx-cloud-launch")).toHaveCount(0)
  await expect(page.locator("[data-vector-cloud-card]")).toHaveCount(0)

  // The database proposal used to appear as soon as a prompt about sign-in or data was sent.
  await page.locator('[data-component="prompt-input"]').filter({ visible: true }).first().click()
  await page.keyboard.type(prompt)
  await page.keyboard.press("Enter")
  await expect.poll(() => prompts.length).toBe(1)
  await expect(page.getByText("This looks like it needs a database")).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath("task-view.png") })
})

test.describe("the old design", () => {
  test.use({ design: "old" })

  test("Vector Cloud opens from Home", async ({ page }, testInfo) => {
    await setup(page)
    await page.goto("/")
    const cloud = page.getByRole("button", { name: "Vector Cloud", exact: true })
    await expect(cloud).toBeVisible()
    await cloud.click()
    await expect(page).toHaveURL(/\/cloud/)
    await expect(page.locator("[data-vector-cloud-home]")).toBeVisible()
    await expect(page.locator("#vector-launch")).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath("cloud-from-home.png") })
  })
})

test.describe("the new design", () => {
  test.use({ design: "new" })

  // A window of the desktop app opens where it was last, which was the console for some when they updated.
  for (const address of ["/cloud", `/cloud?project=${encodeURIComponent(directory)}&section=connections`])
    test(`${address} opens the start instead of the console`, async ({ page }) => {
      await setup(page)
      await page.goto(address)
      await expect(page).toHaveURL(/\/new-session\?/)
      await expect(page.locator('[data-component="prompt-input"]').filter({ visible: true })).toBeVisible()
      await expect(page.locator("[data-vector-cloud-home]")).toHaveCount(0)
    })

  // The console behind the button is not part of the new design, so nothing in the window may lead to it.
  test("the new session that took Home's place offers no Vector Cloud, nor does the More menu", async ({ page }) => {
    await setup(page)
    await page.goto("/")
    await expect(page).toHaveURL(/\/new-session\?/)
    await expect(page.locator("#vector-launch")).toHaveCount(0)
    await expect(page.locator('[data-component="prompt-input"]').filter({ visible: true })).toBeVisible()
    await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "More", exact: true }).click()
    await expect(page.getByRole("menu", { name: "More", exact: true }).getByRole("menuitem").first()).toBeVisible()
    await expect(page.getByText("Vector Cloud")).toHaveCount(0)
  })
})

// The two pushes and Publish run in this computer's folders. `build-box.test` is a second server with a repository at the
// same path, answered here and never reached.
test.describe("Vector Cloud in the old design", () => {
  test.use({ design: "old" })

  test("a repository of another server is neither pushed nor published from this computer's folder", async ({
    page,
  }) => {
    await openCloud(page, "https://build-box.test:4096")
    expect(await sendAll(page)).toEqual([])
    const reason = "This repository is on build-box.test:4096. Choose one on this computer."
    await expect(page.getByText(reason, { exact: true })).toBeVisible()
    await page.locator('[data-section="connections"]').click()
    for (const host of ["GitHub", "GitLab"]) {
      await expect(page.getByRole("button", { name: `Push to ${host}`, exact: true })).toHaveAttribute("title", reason)
    }
  })

  test("a repository of this computer is pushed and published", async ({ page }) => {
    await openCloud(page)
    expect(await sendAll(page)).toEqual([`github ${directory}`, `gitlab ${directory}`, `publish ${directory}`])
  })
})

test("the task's preview has no Publish", async ({ page }, testInfo) => {
  await setup(page)
  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expectSessionTitle(page, prompt)
  await expect(page.locator("#vector-launch")).toHaveCount(0)

  // /browser opens the preview beside the task, whose top bar used to carry Publish.
  await page.locator('[data-component="prompt-input"]').filter({ visible: true }).first().click()
  await page.keyboard.type("/browser")
  await page.locator('[data-slash-id="vector.preview.open"]').click()
  const preview = page.locator("[data-vector-browser-panel], [data-vxs-browser]")
  // An absence check passes at once, so wait for the top bar the Publish button rendered in. A narrow preview hides
  // that bar's right-hand group, so hidden buttons count too.
  await expect(preview.getByRole("button", { name: "Reload page" })).toBeVisible()
  await expect(preview.locator('[data-vector-browser-secondary], [data-vxs-part="browser-controls"]')).toHaveCount(1)
  await expect(preview.getByRole("button", { name: /Publish/, includeHidden: true })).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath("task-preview.png") })
})

/** The Cloud page of the repository, with every account connected; `server` is the one selected in the app. */
async function openCloud(page: Page, server?: string) {
  await setup(page)
  await page.addInitScript(
    ({ directory, server }) => {
      const sent: string[] = []
      const send = (what: string) => async (input: { projectPath: string }) => {
        sent.push(`${what} ${input.projectPath}`)
        return { ok: true, target: "vercel", log: "" }
      }
      const auth = { status: async () => ({ configured: true, authenticated: true, login: "you" }) }
      const repo = { id: 1, owner: "you", name: "app", private: true }
      const { cloud } = (window as unknown as { api: { cloud: object } }).api
      Object.assign(window, {
        __sent: sent,
        api: {
          github: {
            auth,
            repos: { list: async () => [{ ...repo, fullName: "you/app", htmlUrl: "https://github.com/you/app" }] },
            pushOauth: send("github"),
          },
          gitlab: {
            auth,
            repos: {
              list: async () => [
                {
                  ...repo,
                  pathWithNamespace: "you/app",
                  webUrl: "https://gitlab.com/you/app",
                  httpUrl: "https://gitlab.com/you/app.git",
                },
              ],
            },
            pushOauth: send("gitlab"),
          },
          publish: {
            targets: async () => [{ id: "vercel", label: "Vercel", loginHint: "", available: true }],
            run: send("publish"),
            subscribe: () => () => undefined,
          },
          cloud: {
            ...cloud,
            connections: {
              list: async () => [
                { provider: "vercel", configured: true, connected: true, account: "acme", detail: "" },
              ],
            },
            providers: {
              resources: async () => [],
              links: async () => [
                { provider: "vercel", projectId: "prj_1", projectName: "app", linkedAt: "2026-01-01T00:00:00Z" },
              ],
            },
            deployments: { list: async () => [] },
            env: { list: async () => [] },
            database: { get: async () => null },
            build: { get: async () => null },
          },
        },
      })
      if (!server) return
      localStorage.setItem("vector.settings.dat:defaultServerUrl", server)
      localStorage.setItem(
        "vector.global.dat:server",
        JSON.stringify({ list: [server], projects: { [server]: [{ worktree: directory, expanded: true }] } }),
      )
    },
    { directory, server },
  )
  await page.goto("/cloud")
  await page
    .getByRole("region", { name: "Repositories available to Vector Cloud" })
    .getByRole("button", { name: /CloudHomeOnly/ })
    .click()
}

/** Presses what can be pressed of the two pushes and Publish. Gives back what the desktop was asked to send. */
async function sendAll(page: Page) {
  await page.locator('[data-section="connections"]').click()
  await expect(page.getByText("Signed in as acme")).toBeVisible()
  for (const host of ["GitHub", "GitLab"]) {
    const push = page.getByRole("button", { name: `Push to ${host}`, exact: true })
    await expect(push).toBeVisible()
    if (await push.isDisabled()) continue
    await push.click()
    const dialog = page.getByRole("dialog", { name: `Push to ${host}` })
    await dialog.getByRole("radio", { name: /you\/app/ }).click()
    await dialog.getByRole("button", { name: "Commit & push" }).click()
    await expect(dialog.getByText("Repository is up to date")).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(dialog).toHaveCount(0)
  }
  await page.locator('[data-section="deployments"]').click()
  const publish = page.getByRole("button", { name: "Publish preview →" })
  await expect(publish).toBeVisible()
  if (await publish.isEnabled()) await publish.click()
  return page.evaluate(() => (window as unknown as { __sent: string[] }).__sent)
}

async function setup(page: Page) {
  const prompts: unknown[] = []
  await mockVectorServer(page, {
    directory,
    project: { id: "project-cloud-home-only", worktree: directory, vcs: "git", name: "Cloud Home Only" },
    // A model has to be selected for a prompt to get as far as the database proposal used to.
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
        title: prompt,
        directory,
        projectID: "project-cloud-home-only",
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
    // The desktop's Cloud bridge, which every task view used to read for its Cloud button.
    Object.assign(window, {
      api: {
        cloud: {
          overview: async (path: string) => ({
            projectPath: path,
            directory: path,
            hosting: { provider: "Vercel", connected: false },
            database: { provider: "Supabase", accountConnected: false, connected: false },
          }),
          onChange: () => () => undefined,
        },
      },
    })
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
