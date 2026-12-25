// Settings, GitHub and Playbooks (U39B): every step's buttons reach the same desktop calls and engine routes as today.
// The desktop bridge is a fake (signature-scenarios/settings-github.ts); nothing here reaches GitHub. F9 opens Settings.
// Needs a development server. Run: bunx playwright test e2e/signature/settings-github.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { installScenario, projects } from "../tools/signature-scenarios/base"
import { NO_MEMORY } from "../tools/signature-scenarios/connections"
import scenario, { type GithubOptions, type GithubStep } from "../tools/signature-scenarios/settings-github"
import { permissionAgents, permissionsServer, routes } from "../tools/signature-scenarios/settings-permissions"
import { seedSignature } from "./flag"

/** Where the desktop puts an agent's copy of a repository. */
const AGENT_FOLDER =
  "/Users/you/Library/Application Support/vector/parallel-workspace-runs/123e4567-e89b-12d3-a456-426614174000/workspace"

async function open(
  page: Page,
  input: {
    settings?: "github" | "playbooks"
    step?: GithubStep
    runsOn?: GithubOptions["runsOn"]
    workflow?: GithubOptions["workflow"]
    working?: boolean
    old?: boolean
    /** What the desktop answers a binding. */
    bind?: GithubOptions["bind"]
    width?: number
    /** The folder of the repository picked last, when it is not the open session's. */
    last?: string
    /** What Settings is opened from: a session's id, a draft that makes a worktree, an agent's session, or Home. */
    route?: string
    /** The agent's session is then opened by a click on its row in the sidebar. */
    clicked?: boolean
    /** The switch. Off opens nothing: today's Settings is a dialog. */
    on?: boolean
  } = {},
) {
  const setup = scenario({
    settings: input.settings ?? "github",
    github: input.step,
    runsOn: input.runsOn,
    workflow: input.workflow,
    working: input.working,
    old: input.old,
    bind: input.bind,
  })
  await page.setViewportSize({ width: input.width ?? 1520, height: 900 })
  if (input.route === "agent" || input.route === "agent-link") {
    const list = setup.mock.sessions as Record<string, unknown>[]
    list.push({
      ...list.find((item) => item.id === "ses_hands_0"),
      id: "ses_agent",
      slug: "ses_agent",
      title: "Port the hover cards apart",
      directory: AGENT_FOLDER,
      // What the desktop writes into an agent's session: a link without `project` and `parentSession` has only this.
      ...(input.route === "agent-link"
        ? {
            metadata: {
              vector: {
                kind: "parallel-agent",
                workspaceId: "ws_agent",
                sourcePath: projects[2]!.directory,
                parentSessionId: "ses_hands_0",
              },
            },
          }
        : {}),
    })
  }
  if (input.clicked) setup.mock.agents = permissionAgents
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  // The engine lists the agent's copy with the repository's worktrees; the sidebar's rows follow that list.
  if (input.clicked) {
    await routes(page, permissions)
    const all = projects.map((item) => ({
      id: item.id,
      worktree: item.directory,
      vcs: "git",
      name: item.name,
      time: { created: 1, updated: 1 },
      sandboxes: item === projects[2] ? [AGENT_FOLDER] : [],
    }))
    await page.route(/\/project(?:\/current)?(?:\?|$)/, (route) => {
      const request = route.request()
      if (request.resourceType() !== "fetch" || request.method() !== "GET") return route.fallback()
      const url = new URL(request.url())
      const directory = url.searchParams.get("directory") ?? projects[0]!.directory
      return route.fulfill({
        headers: { "access-control-allow-origin": "*" },
        json: url.pathname.endsWith("/current")
          ? (all.find((item) => item.worktree === directory || item.sandboxes.includes(directory)) ?? all[0])
          : all,
      })
    })
    await page.route(/\/session(?:\?|$)/, (route) => {
      const request = route.request()
      const own = new URL(request.url()).searchParams.get("directory") === AGENT_FOLDER
      if (!own || request.resourceType() !== "fetch" || request.method() !== "GET") return route.fallback()
      return route.fulfill({
        headers: { "access-control-allow-origin": "*" },
        json: setup.mock.sessions.filter((item) => item.id === "ses_agent"),
      })
    })
  }
  const server = JSON.parse(setup.storage!["vector.global.dat:server"]!)
  await seedSignature(page, {
    on: input.on ?? true,
    storage: {
      ...setup.storage,
      ...(input.last
        ? { "vector.global.dat:server": JSON.stringify({ ...server, lastProject: { local: input.last } }) }
        : {}),
      ...(input.route === "draft"
        ? {
            "vector.window.browser.dat:tabs": JSON.stringify([
              {
                type: "draft",
                draftID: "worktree-draft",
                server: "http://127.0.0.1:4096",
                directory: projects[2]!.directory,
                worktree: "create",
              },
            ]),
          }
        : {}),
      "vector.global.dat:shell.sidebar": JSON.stringify({ mode: "expanded", width: 383 }),
    },
  })
  await page.goto(
    !input.route
      ? setup.paths.session
      : input.route === "home"
        ? "/"
        : input.route === "draft"
          ? "/new-session?draftId=worktree-draft"
          : input.route === "agent"
            ? `/server/${base64Encode("http://127.0.0.1:4096")}/session/ses_agent?${new URLSearchParams({ project: projects[2]!.directory, parentSession: "ses_hands_0" })}`
            : input.route === "agent-link"
              ? `/server/${base64Encode("http://127.0.0.1:4096")}/session/ses_agent`
              : `/${base64Encode(projects[2]!.directory)}/session/${input.route}`,
  )
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  if (input.on === false) return
  await page.locator("[data-vxs-sidebar]").waitFor()
  if (input.clicked) {
    const sidebar = page.locator("[data-vxs-sidebar]")
    // Its row is there once the app has read the agent's folder: away to the session it works for, and back.
    const group = sidebar.getByRole("button", { name: /^vector-hands hands/ })
    if ((await group.getAttribute("aria-expanded")) !== "true") await group.click()
    await sidebar.getByRole("button", { name: /^Show 5/ }).click()
    await sidebar.getByRole("button", { name: /^Port the hover cards,/ }).click()
    await expect(page).toHaveURL(/\/session\/ses_hands_0/)
    await sidebar.getByRole("button", { name: /^Port the hover cards apart/ }).click()
    await expect(page).toHaveURL(/\/session\/ses_agent$/)
  }
  await page.keyboard.press("F9")
  await expect(root(page).getByRole("heading", { level: 1 })).toBeVisible()
}

/** What Permissions asks the engine, in the one test that opens it. */
const permissions = permissionsServer()
const root = (page: Page) => page.locator('[data-vxs-settings="root"]')
const button = (page: Page, name: string) => root(page).getByRole("button", { name, exact: true })
/** Today's settings at GitHub, with the switch off. */
const today = async (page: Page) => {
  await expect(page.locator('[data-component="prompt-input"]')).toBeVisible()
  const mac = await page.evaluate(() => /(Mac|iPod|iPhone|iPad)/.test(navigator.platform))
  await page.keyboard.press(`${mac ? "Meta" : "Control"}+Comma`)
  await page.getByRole("dialog").getByRole("tab", { name: "GitHub" }).click()
  return page.getByRole("dialog")
}
const calls = (page: Page, name: string) =>
  page.evaluate(
    (name) =>
      (window as unknown as { githubCalls: { name: string; input: unknown }[] }).githubCalls
        .filter((call) => call.name === name)
        .map((call) => call.input),
    name,
  )

test("bound repository: unbind asks first, then unbinds that binding", async ({ page }) => {
  await open(page)
  await button(page, "Unbind").click()
  await button(page, "Keep binding").click()
  expect(await calls(page, "unbind")).toHaveLength(0)
  await button(page, "Unbind").click()
  await button(page, "Confirm unbind").click()
  await expect.poll(async () => (await calls(page, "unbind")).length).toBe(1)
  expect((await calls(page, "unbind"))[0]).toMatchObject({ repositoryId: "1", authorityId: "authority-binding" })
  // The reload starts the proposals over instead of losing them.
  await expect(root(page).getByText("3 proposals returned from runs")).toBeVisible()
})

test("Brain proposals are read on open and imported only on the button", async ({ page }) => {
  await open(page)
  await expect(root(page).getByText("3 proposals returned from runs")).toBeVisible()
  expect(await calls(page, "importReturned")).toHaveLength(0)
  await button(page, "Preview").click()
  await expect(root(page).getByText("Snapshot tests live next to each component").first()).toBeVisible()
  // What the rows leave out is in the exact file under them.
  await expect(root(page).getByLabel("Exact returned file")).toContainText("bun lint --fix")
  await button(page, "Import as proposals").click()
  await expect.poll(async () => (await calls(page, "importReturned")).length).toBe(1)
  expect((await calls(page, "importReturned"))[0]).toEqual({ previewId: "returned", approvedSha256: "f".repeat(64) })
})

test("a run without proposals is silent on open and says so when asked", async ({ page }) => {
  await open(page)
  await expect(root(page).getByText("3 proposals returned from runs")).toBeVisible()
  await expect(root(page).getByRole("alert")).toHaveCount(0)
  await button(page, "Show proposals returned by Update the docs index · PR #2171").click()
  await expect(root(page).getByRole("alert")).toContainText("Could not preview returned Brain proposals.")
})

test("a run with Brain starts only after its exact content is approved", async ({ page }) => {
  await open(page)
  await button(page, "Run in GitHub").click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByRole("textbox", { name: "What should Vector do?" })).toBeFocused()
  const start = dialog.getByRole("button", { name: "Start run" })
  await expect(start).toBeDisabled()
  await dialog.getByRole("textbox", { name: "What should Vector do?" }).fill("Fix the flaky test")
  await expect(start).toBeEnabled()
  await dialog.getByText("Include repository Brain for this run").click()
  await expect(start).toBeDisabled()
  await dialog.getByRole("button", { name: "Preview Brain" }).click()
  await dialog.getByText("I approve this exact Brain content").click()
  await start.click()
  await expect(dialog.getByText("Run dispatched.")).toBeVisible()
  expect(await calls(page, "run")).toHaveLength(1)
  expect((await calls(page, "run"))[0]).toMatchObject({
    prompt: "Fix the flaky test",
    brain: { previewId: "brain", approvedSha256: "a".repeat(64) },
  })
  await dialog.getByRole("button", { name: "Done" }).click()
  await expect(dialog).toHaveCount(0)
  await expect(button(page, "Run in GitHub")).toBeFocused()
})

test("the task of a run is there again after Escape and a press outside, until it runs", async ({ page }) => {
  await open(page)
  const dialog = page.getByRole("dialog")
  const task = dialog.getByRole("textbox", { name: "What should Vector do?" })
  await button(page, "Run in GitHub").click()
  await task.fill("Fix the flaky test")
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await button(page, "Run in GitHub").click()
  await expect(task).toHaveValue("Fix the flaky test")
  await task.fill("Fix both flaky tests")
  await page.mouse.click(5, 450)
  await expect(dialog).toHaveCount(0)
  await button(page, "Run in GitHub").click()
  await expect(task).toHaveValue("Fix both flaky tests")
  await dialog.getByRole("button", { name: "Start run" }).click()
  await expect(dialog.getByText("Run dispatched.")).toBeVisible()
  await dialog.getByRole("button", { name: "Done" }).click()
  await expect(dialog).toHaveCount(0)
  await button(page, "Run in GitHub").click()
  await expect(task).toHaveValue("")
})

test("an unbound repository binds", async ({ page }) => {
  await open(page, { step: "bind" })
  await button(page, "Bind repository").click()
  await expect.poll(async () => (await calls(page, "bind")).length).toBe(1)
  expect((await calls(page, "bind"))[0]).toMatchObject({ expectedRepositoryId: "1", authorityId: "authority" })
})

for (const [state, answer, says, link] of [
  [
    "pending",
    { state: "pending", runUrl: "https://github.com/example/vector/actions/runs/7" },
    "Binding is still pending. Check the Actions run, then check again.",
    "https://github.com/example/vector/actions/runs/7",
  ],
  [
    "failed",
    { state: "failed", workflowUpdate: "https://github.com/example/vector/blob/main/vector.yml" },
    "Binding did not complete. Check the workflow and try again.",
    "https://github.com/example/vector/blob/main/vector.yml",
  ],
] as const) {
  test(`a ${state} binding says so and keeps its link until it is checked again`, async ({ page }) => {
    await open(page, { step: "bind", bind: answer })
    const asked = (await calls(page, "status")).length
    await button(page, "Bind repository").click()
    await expect(root(page).getByRole("alert")).toHaveText(says)
    await expect(root(page).getByRole("link", { name: "Open on GitHub" })).toHaveAttribute("href", link)
    // A run has nothing to merge.
    await expect(root(page).getByText("Check and merge workflow changes")).toHaveCount(state === "failed" ? 1 : 0)
    await expect(button(page, "Bind repository")).toBeEnabled()
    expect(await calls(page, "status")).toHaveLength(asked)
    // The same operation again: the desktop answers it from memory and starts no second run.
    await button(page, "Bind repository").click()
    await expect.poll(async () => (await calls(page, "bind")).length).toBe(2)
    const [first, second] = (await calls(page, "bind")) as { operationId: string }[]
    expect(second!.operationId).toBe(first!.operationId)
    await expect(root(page).getByRole("alert")).toHaveText(says)

    await button(page, "Check again").click()
    await expect(root(page).getByRole("alert")).toHaveCount(0)
    await expect(root(page).getByRole("link", { name: "Open on GitHub" })).toHaveCount(0)
    await button(page, "Bind repository").click()
    await expect.poll(async () => (await calls(page, "bind")).length).toBe(3)
    expect(((await calls(page, "bind"))[2] as { operationId: string }).operationId).not.toBe(first!.operationId)
  })
}

test("flag off: Run in GitHub opens above today's Settings and takes the keyboard", async ({ page }) => {
  await open(page, { on: false })
  const settings = await today(page)
  await settings.getByRole("button", { name: "Run in GitHub", exact: true }).click()
  const run = page.getByRole("dialog", { name: "Run in GitHub" })
  const task = run.getByRole("textbox", { name: "What should Vector do?" })
  await expect(task).toBeFocused()
  await task.click()
  await page.keyboard.type("Fix the flaky test")
  await run.getByRole("button", { name: "Start run" }).click()
  await expect(run.getByText("Run dispatched.")).toBeVisible()
  expect(await calls(page, "run")).toHaveLength(1)
  await run.getByRole("button", { name: "Close" }).click()
  await expect(run).toHaveCount(0)
  await expect(settings.getByRole("button", { name: "Run in GitHub", exact: true })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(task).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(run).toHaveCount(0)
  await expect(settings.getByRole("button", { name: "Run in GitHub", exact: true })).toBeFocused()
})

test("flag off: Escape after a run that failed or started closes that window, not today's Settings", async ({
  page,
}) => {
  await open(page, { on: false })
  const settings = await today(page)
  const opener = settings.getByRole("button", { name: "Run in GitHub", exact: true })
  await opener.click()
  const run = page.getByRole("dialog", { name: "Run in GitHub" })
  const start = run.getByRole("button", { name: /^(Start run|Starting…)$/ })
  const task = run.getByRole("textbox", { name: "What should Vector do?" })
  // The desktop answers when the test says so.
  await page.evaluate(() => {
    const api = (window as unknown as { api: { githubAgents: { run: (input: unknown) => Promise<unknown> } } }).api
    const answer = api.githubAgents.run
    api.githubAgents.run = async (input) => {
      const value = await answer(input)
      const ok = await new Promise((done) => Object.assign(window, { finish: done }))
      if (!ok) throw new Error("offline")
      return value
    }
  })
  const finish = (ok: boolean) =>
    page.evaluate((ok) => (window as unknown as { finish: (ok: boolean) => void }).finish(ok), ok)

  await task.fill("Fix the flaky test")
  await start.press("Enter")
  await expect(start).toHaveText("Starting…")
  await expect(start).toBeDisabled()
  await expect(start).toBeFocused()
  // Pressed again, and Escape: neither does anything while it starts.
  await page.keyboard.press("Enter")
  await page.keyboard.press("Escape")
  await expect(run).toBeVisible()
  expect(await calls(page, "run")).toHaveLength(1)
  await finish(false)
  await expect(run.getByRole("alert")).toContainText("may be uncertain")
  await expect(start).toBeFocused()
  await expect(task).toHaveValue("Fix the flaky test")
  await page.keyboard.press("Escape")
  await expect(run).toHaveCount(0)
  await expect(opener).toBeFocused()

  await opener.click()
  await task.fill("Fix the flaky test")
  await start.press("Enter")
  await expect(start).toHaveText("Starting…")
  await finish(true)
  await expect(run.getByText("Run dispatched.")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(run).toHaveCount(0)
  await expect(opener).toBeFocused()
})

test("flag off: Preview Brain keeps the keyboard, so Escape closes that window alone", async ({ page }) => {
  await open(page, { on: false })
  const settings = await today(page)
  const opener = settings.getByRole("button", { name: "Run in GitHub", exact: true })
  await opener.click()
  const run = page.getByRole("dialog", { name: "Run in GitHub" })
  await run.getByRole("checkbox", { name: "Include repository Brain for this run" }).check()
  const preview = run.getByRole("button", { name: "Preview Brain" })
  await page.evaluate(() => {
    const api = (window as unknown as { api: { githubAgents: { previewBrain: () => Promise<unknown> } } }).api
    api.githubAgents.previewBrain = () => new Promise((_, fail) => Object.assign(window, { finish: fail }))
  })
  await preview.press("Enter")
  await expect(preview).toBeDisabled()
  await expect(preview).toBeFocused()
  await page.evaluate(() => (window as unknown as { finish: (error: Error) => void }).finish(new Error("offline")))
  await expect(run.getByRole("alert")).toBeVisible()
  await expect(preview).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(run).toHaveCount(0)
  await expect(opener).toBeFocused()
})

test("flag off: a pending binding says so and keeps its link too", async ({ page }) => {
  const runUrl = "https://github.com/example/vector/actions/runs/7"
  await open(page, { step: "bind", bind: { state: "pending", runUrl }, on: false })
  const dialog = await today(page)
  await dialog.getByRole("button", { name: "Bind repository" }).click()
  await expect(dialog.getByRole("alert")).toHaveText(
    "Binding is still pending. Check the Actions run, then check again.",
  )
  await expect(dialog.getByRole("link", { name: "Open on GitHub" })).toHaveAttribute("href", runUrl)
  await expect(dialog.getByText("Check and merge workflow changes")).toHaveCount(0)
})

/** Every folder the desktop was asked about or changed. */
const folders = async (page: Page) => [
  ...(await calls(page, "status")),
  ...(await calls(page, "bind")).map((input) => (input as { cwd: string }).cwd),
]
const bind = async (page: Page) => {
  await button(page, "Bind repository").click()
  await expect.poll(async () => (await calls(page, "bind")).length).toBe(1)
}

/** The folders the Repository trust page has a card for: the session's own first, if it has one, then the repository. */
const trusted = (page: Page) =>
  root(page)
    .locator("[data-vxs-trust] [data-workspace]")
    .evaluateAll((cards) => cards.map((card) => card.getAttribute("data-workspace")))

test("it acts on the open session's repository, not on the one picked last, and names it", async ({ page }) => {
  // Neither the first repository in the list nor the last one.
  await open(page, { step: "bind", route: "ses_hands_0", last: projects[1]!.directory })
  await expect(root(page).locator('[data-part="repository"]')).toHaveText("vector")
  await bind(page)
  expect(new Set(await folders(page))).toEqual(new Set([projects[2]!.directory]))
})

test("a draft that makes a worktree: it acts on the draft's repository", async ({ page }) => {
  await open(page, { step: "bind", route: "draft", last: projects[1]!.directory })
  await bind(page)
  expect(new Set(await folders(page))).toEqual(new Set([projects[2]!.directory]))
})

for (const [route, over] of [
  ["agent", "an agent's session"],
  ["agent-link", "an agent's session opened by a plain link"],
] as const) {
  test(`over ${over} it acts on the repository of the session it works for`, async ({ page }) => {
    await open(page, { step: "bind", route, last: projects[1]!.directory })
    await bind(page)
    expect(new Set(await folders(page))).toEqual(new Set([projects[2]!.directory]))
  })

  test(`over ${over} Repository trust is about its repository and its own folder`, async ({ page }) => {
    await open(page, { route, last: projects[1]!.directory })
    await page
      .getByRole("navigation", { name: "Settings pages" })
      .getByRole("button", { name: "Repository trust", exact: true })
      .click()
    await expect.poll(() => trusted(page)).toEqual([AGENT_FOLDER, projects[2]!.directory])
  })

  test(`over ${over} the launcher starts agents for the session it works for`, async ({ page }) => {
    await open(page, { route, last: projects[1]!.directory })
    await page.evaluate(() => {
      const created: unknown[] = []
      const api = (window as unknown as { api: Record<string, unknown> }).api
      api.parallelWorkspaces = {
        list: async () => [],
        create: async (input: unknown) => {
          created.push(input)
          throw new Error("Not started in this test")
        },
        run: async () => undefined,
        refresh: async () => undefined,
      }
      Object.assign(window, { created })
      window.dispatchEvent(new CustomEvent("vector:delegate-parallel", { detail: { missions: ["Fix the tests"] } }))
    })
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Launch/ })
      .last()
      .click()
    const created = () => page.evaluate(() => (window as unknown as { created: unknown[] }).created)
    await expect.poll(async () => (await created()).length).toBe(1)
    expect((await created())[0]).toMatchObject({ sourcePath: projects[2]!.directory, parentSessionId: "ses_hands_0" })
  })
}

test("an agent's session clicked in the sidebar: Repository trust and Permissions are about its repository and its folder", async ({
  page,
}) => {
  await open(page, { route: "agent-link", last: projects[1]!.directory, clicked: true })
  const nav = page.getByRole("navigation", { name: "Settings pages" })
  await nav.getByRole("button", { name: "Repository trust", exact: true }).click()
  await expect.poll(() => trusted(page)).toEqual([AGENT_FOLDER, projects[2]!.directory])
  await nav.getByRole("button", { name: "Permissions", exact: true }).click()
  await expect(root(page).locator('[data-vxs-permissions="folder"]')).toHaveText(AGENT_FOLDER)
  // The page names the folder before the engine is asked for its answers.
  await expect.poll(() => [...new Set(permissions.listed)]).toEqual([AGENT_FOLDER])
})

test("Memory opens its own page, and a page within another selects that one's row", async ({ page }) => {
  await open(page)
  await page.route(/\/memory(?:\?|$)/, (route) =>
    route.request().resourceType() === "document"
      ? route.fallback()
      : route.fulfill({ json: NO_MEMORY, headers: { "access-control-allow-origin": "*" } }),
  )
  const row = (name: string) =>
    page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name, exact: true })
  // Its row also says how many memories wait for a review.
  await page
    .getByRole("navigation", { name: "Settings pages" })
    .getByRole("button", { name: /^Memory/ })
    .click()
  await expect(page).toHaveURL(/\/place\/settings\/memory$/)
  await expect(root(page).getByRole("heading", { level: 1 })).toHaveText("Memory")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(row("Playbooks")).toHaveCount(0)
  await page.evaluate(() => {
    history.pushState(null, "", "/place/settings/playbooks")
    dispatchEvent(new PopStateEvent("popstate", { state: null }))
  })
  await expect(root(page).getByRole("heading", { level: 1 })).toHaveText("Subagents and subagent specialists")
  await expect(row("Agents")).toHaveAttribute("aria-current", "page")
})

test("flag off: today's dialog over such a draft acts on the draft's repository", async ({ page }) => {
  await open(page, { step: "bind", route: "draft", last: projects[1]!.directory, on: false })
  await today(page)
  await expect.poll(async () => (await folders(page)).length).toBeGreaterThan(0)
  expect(new Set(await folders(page))).toEqual(new Set([projects[2]!.directory]))
})

test("with nothing open it is about the repository used last, not the first in the list", async ({ page }) => {
  await open(page, { step: "bind", route: "home", last: projects[1]!.directory })
  await bind(page)
  expect(new Set(await folders(page))).toEqual(new Set([projects[1]!.directory]))
})

test("a repository without a workflow previews it, then opens the pull request", async ({ page }) => {
  await open(page, { step: "workflow" })
  await expect(root(page).locator('[data-section="vxs.settings.github.setup"] [data-part="repository"]')).toHaveText(
    "vector",
  )
  expect(await calls(page, "setup")).toHaveLength(0)
  // Codium is chosen while it is offered, and what is picked stays after "Check again".
  const mode = root(page).getByRole("button", { name: /^Run with/ })
  await expect(mode).toContainText("Codium")
  await mode.click()
  await page.getByRole("menuitemradio", { name: "Your own key" }).click()
  await button(page, "Check again").click()
  await expect(mode).toContainText("Your own key")
  await root(page).getByRole("textbox", { name: "Provider/model" }).fill("company/coder-large")
  const secrets = root(page).getByRole("textbox", { name: "Provider secret names, separated by commas" })
  await secrets.fill("")
  await expect(button(page, "Preview workflow")).toBeDisabled()
  await secrets.fill("COMPANY_API_KEY")
  await button(page, "Preview workflow").click()
  await expect(root(page).getByRole("heading", { name: ".github/workflows/vector.yml" })).toBeVisible()
  await button(page, "Open setup pull request").click()
  await expect.poll(async () => (await calls(page, "setup")).length).toBe(1)
  await expect(root(page).getByRole("link", { name: "Open on GitHub" })).toBeVisible()
})

test("a repository waiting for its binding can still change its setup", async ({ page }) => {
  await open(page, { step: "bind" })
  await button(page, "Workflow options").click()
  await page.getByRole("menuitem", { name: "Change setup" }).click()
  await expect(root(page).getByRole("heading", { name: "Workflow setup" })).toBeVisible()
  await expect(button(page, "Preview workflow")).toBeVisible()
})

for (const [runsOn, shown] of [
  ["own-key", "Your own key"],
  ["codium", "Codium"],
] as const)
  test(`the setup of a repository that runs on ${shown} opens with it`, async ({ page }) => {
    await open(page, { step: "stale", runsOn })
    const mode = root(page).getByRole("button", { name: /^Run with/ })
    await expect(mode).toContainText(shown)
    await button(page, "Check again").click()
    await expect(mode).toContainText(shown)
  })

for (const [provider, model] of [
  ["amazon-bedrock", "anthropic.model-large"],
  ["vector", "vector/codium-auto"],
  ["company", "coder-large"],
] as const)
  test(`a workflow on ${provider} that names no secret can be changed without one`, async ({ page }) => {
    await open(page, { step: "stale", runsOn: "own-key", workflow: { provider, model, keys: [] } })
    const field = root(page).getByRole("textbox", { name: "Provider/model" })
    const secrets = root(page).getByRole("textbox", { name: "Provider secret names, separated by commas" })
    const preview = button(page, "Preview workflow")
    await expect(field).toHaveValue(`${provider}/${model}`)
    await expect(secrets).toHaveValue("")
    await expect(preview).toBeEnabled()
    await root(page).getByRole("checkbox", { name: "Review pull requests automatically" }).press("Space")
    await expect(preview).toBeEnabled()
    // Another provider needs its secret, unless it is one that never has any.
    await field.fill("other/coder-large")
    await expect(preview).toBeDisabled()
    await secrets.fill("OTHER_API_KEY")
    await expect(preview).toBeEnabled()
    await secrets.fill("")
    await field.fill("amazon-bedrock/anthropic.model-small")
    await expect(preview).toBeEnabled()
    await field.fill("vector/other")
    await expect(preview).toBeEnabled()
  })

test("the setup of a repository on the person's own key opens with its settings, and keeps what is changed", async ({
  page,
}) => {
  await open(page, {
    step: "stale",
    runsOn: "own-key",
    workflow: {
      provider: "company",
      model: "team/coder-large",
      keys: ["COMPANY_API_KEY", "SEARCH_KEY"],
      autoReview: true,
      share: true,
    },
  })
  const model = root(page).getByRole("textbox", { name: "Provider/model" })
  const secrets = root(page).getByRole("textbox", { name: "Provider secret names, separated by commas" })
  const reviews = root(page).getByRole("checkbox", { name: "Review pull requests automatically" })
  const share = root(page).getByRole("checkbox", { name: /share link/ })
  const shown = async (name: string) => {
    await expect(model).toHaveValue(name)
    await expect(secrets).toHaveValue("COMPANY_API_KEY, SEARCH_KEY")
    await expect(reviews).toBeChecked()
    await expect(share).toBeChecked()
  }
  await shown("company/team/coder-large")
  await button(page, "Check again").click()
  await shown("company/team/coder-large")
  // What the person typed stays, and the rest of the workflow with it.
  await model.fill("company/other")
  await button(page, "Check again").click()
  await expect(button(page, "Preview workflow")).toBeEnabled()
  await shown("company/other")
  await button(page, "Preview workflow").click()
  await expect
    .poll(async () => (await calls(page, "preview")).at(-1))
    .toMatchObject({
      mode: "own-key",
      model: "company/other",
      keys: ["COMPANY_API_KEY", "SEARCH_KEY"],
      autoReview: true,
      share: true,
    })
})

test("Codium picked for a repository on the person's own key stays after Check again", async ({ page }) => {
  await open(page, { step: "stale", runsOn: "own-key" })
  const mode = root(page).getByRole("button", { name: /^Run with/ })
  await expect(mode).toContainText("Your own key")
  await mode.click()
  await page.getByRole("menuitemradio", { name: /^Codium/ }).click()
  await expect(mode).toContainText("Codium")
  await button(page, "Check again").click()
  await expect(button(page, "Preview workflow")).toBeEnabled()
  await expect(mode).toContainText("Codium")
})

test("signed out, the page offers the sign-in", async ({ page }) => {
  await open(page, { step: "signin" })
  await button(page, "Sign in to GitHub").click()
  await expect(root(page).getByText("Approve GitHub access to set up this repository's workflow.")).toBeVisible()
  // The code comes at once, as in "Clone from GitHub", and the keyboard waits on what goes to GitHub.
  await expect(root(page).getByText("WDJB-MJHT")).toBeVisible()
  await expect(root(page).getByText("GitHub also asks to let Vector change workflow files.")).toBeVisible()
  await expect(button(page, "Open GitHub")).toBeFocused()
  await button(page, "Cancel").click()
  await expect(root(page).getByText("WDJB-MJHT")).toHaveCount(0)
})

test("turning workflows off during work asks first", async ({ page }) => {
  const saves: string[] = []
  page.on("request", (request) => {
    if (request.method() === "PATCH" && request.url().includes("/config")) saves.push(request.url())
  })
  await open(page, { settings: "playbooks", working: true })
  const toggle = root(page).getByRole("switch", { name: "Workflows" })
  await toggle.press("Space")
  const dialog = page.getByRole("alertdialog")
  await dialog.getByRole("button", { name: "Cancel" }).click()
  expect(saves).toHaveLength(0)
  await toggle.press("Space")
  await dialog.getByRole("button", { name: "Save anyway" }).click()
  await expect.poll(() => saves.length).toBeGreaterThan(0)
})

test("a Playbook installs, and Connected tools has its row", async ({ page }) => {
  await open(page, { settings: "playbooks" })
  const request = page.waitForRequest((request) => request.url().includes("/playbooks/install"))
  await button(page, "Install Flaky test hunt").click()
  await request
  await expect(root(page).getByText("14 tools")).toBeVisible()
})

for (const width of [1052, 820]) {
  test(`both pages fit in a window of ${width} px`, async ({ page }) => {
    for (const settings of ["github", "playbooks"] as const) {
      await open(page, { settings, width })
      // Nothing reaches past the page's column, whether or not anything would scroll to show it.
      const overflow = await root(page).evaluate((node) => {
        const column = node.querySelector('[data-part="column"]')!.getBoundingClientRect()
        return [...node.querySelectorAll('[data-part="column"] *')]
          .filter((item) => !item.closest("pre") && item.getBoundingClientRect().right > column.right + 1)
          .map((item) => item.getAttribute("data-part") ?? item.tagName)
      })
      expect(overflow).toEqual([])
      await page.screenshot({ path: test.info().outputPath(`${settings}-${width}.png`) })
    }
  })
}

for (const step of ["stale", "taken"] as const) {
  test(`${step}: bindings, Unbind, runs and schedules stay`, async ({ page }) => {
    await open(page, { step })
    await expect(button(page, "Unbind")).toBeVisible()
    await expect(root(page).getByText("Fix the lint error · PR #2188")).toBeVisible()
    await expect(root(page).getByText("nightly-deps")).toBeVisible()
  })
}

test("Connected tools opens its place, where the review settings are", async ({ page }) => {
  await open(page, { settings: "playbooks" })
  await button(page, "Open").click()
  await expect(page).toHaveURL(/\/place\/connections$/)
  await expect(page.getByRole("button", { name: /^Max rounds/ })).toBeVisible()
})

test("an older engine is said to have no workflow settings", async ({ page }) => {
  await open(page, { settings: "playbooks", old: true })
  await expect(root(page).getByText("This server's version has no workflow settings.")).toBeVisible()
  await expect(root(page).getByText("Loading…", { exact: true })).toHaveCount(0)
})
