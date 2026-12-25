// The Editor and the agent launcher, opened from a new session that was not sent yet: which server gets the session they
// make, and what was typed. Two servers, in both directions. `build-box.test` is a second server answered here and never
// reached; the desktop's agents are a stand-in.
// Run: bunx playwright test e2e/signature/draft-launch.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { installScenario, projects } from "../tools/signature-scenarios/base"
import scenario, { READY_AGENT, type FakeRuns } from "../tools/signature-scenarios/workflow-runs"
import { instructAgent, openLauncher } from "../utils/app"
import { installSseTransport } from "../utils/sse-transport"
import { seedSignature } from "./flag"

// https: the app's security policy allows plain http to this computer only.
const servers = { box: "https://build-box.test", here: "http://127.0.0.1:4096" }
type Server = keyof typeof servers
const directory = projects[0]!.directory
const words = "Explain the release script"
const UNNAMED = "New session - 2026-12-25T04:55:09.359Z"

/** `selected`: the server chosen in the app. `at`: the server of the draft, or of the session, on screen. */
async function open(
  page: Page,
  input: {
    selected: Server
    at: Server
    on: boolean
    session?: boolean
    model?: string
    /** The draft's own answer to where it starts, as the branch chip saves it. */
    worktree?: "create"
    /** The answer to the request that makes a session waits for this, or the first read of the made one does. */
    making?: Promise<void>
    reading?: Promise<void>
    slowStart?: boolean
    copy?: { folder: string; session: string }
    discarded?: "first" | "last"
    failed?: "alone" | "shared"
    /** The person's own agents of another task wait in this repository. */
    agents?: boolean
  },
) {
  const runs = scenario({
    runs: "none",
    slowStart: input.slowStart,
    copy: input.copy,
    discarded: input.discarded,
    failed: input.failed,
    own: input.agents,
  })
  const setup = { ...runs, mock: { ...runs.mock, ...(input.model ? { directoryConfig: { model: input.model } } : {}) } }
  const made: Server[] = []
  let metadata: unknown
  const began = Date.now() - 60_000
  const session = (id: string, title: string) => ({
    id,
    slug: id,
    projectID: "proj_vector",
    directory,
    title,
    version: "dev",
    time: { created: Date.now(), updated: Date.now() },
  })
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(`${servers.box}/**`, (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith("/event")) return route.fulfill({ contentType: "text/event-stream", body: "", headers })
    const answers: Record<string, unknown> = {
      "/global/health": { healthy: true, version: "2.0.0" },
      "/project": [{ id: "proj_vector", worktree: directory, vcs: "git", time: { created: 1, updated: 1 } }],
      "/path": { state: directory, config: directory, worktree: directory, directory, home: "/Users/you" },
      "/session": [],
      "/session/status": {},
      "/global/config": {},
      "/config": {},
      "/provider/auth": {},
      "/mcp": {},
      "/agent": [{ name: "build", mode: "primary", permission: [], options: {} }],
      "/provider": setup.mock.provider,
    }
    return route.fulfill({ json: answers[path] ?? [], headers })
  })
  for (const [name, url] of Object.entries(servers) as [Server, string][]) {
    await page.route(`${url}/session{,?*}`, async (route) => {
      if (route.request().method() !== "POST") return route.fallback()
      made.push(name)
      await input.making
      if (input.slowStart) metadata = (route.request().postDataJSON() as { metadata?: unknown } | null)?.metadata
      // As the engine makes it: a name of its own comes with the first message.
      return route.fulfill({ json: { ...session("ses_made", UNNAMED), metadata }, headers })
    })
    if (input.slowStart)
      await page.route(`${url}/session{,?*}`, (route) => {
        const asked = new URL(route.request().url()).searchParams.get("directory")
        if (route.request().method() !== "GET" || asked !== directory) return route.fallback()
        // As the engine names what has no title yet. The one the agent was launched from is there once it was made.
        const list = [...(made.length ? ["ses_made"] : []), "ses_plain"]
        const json = list.map((id) => ({
          ...session(id, UNNAMED),
          time: { created: began, updated: began },
          // The desktop writes to it when the agent ends.
          ...(id === "ses_made" ? { metadata, time: { created: began, updated: began + 3_245 } } : {}),
        }))
        return route.fulfill({ json, headers })
      })
    await page.route(`${url}/session/ses_made/message{,?*}`, async (route) => {
      if (route.request().method() !== "GET") return route.fallback()
      await input.reading
      return route.fulfill({ json: [], headers })
    })
    // Each server knows only the session that was made on it.
    await page.route(`${url}/session/ses_made{,?*}`, (route) =>
      made.includes(name)
        ? route.fulfill({ json: session("ses_made", "New session"), headers })
        : route.fulfill({ status: 404, json: { name: "NotFoundError", data: { message: "No session" } }, headers }),
    )
    await page.route(`${url}/session/ses_open{,?*}`, (route) =>
      name === input.at
        ? route.fulfill({ json: session("ses_open", "Sign the nightly build"), headers })
        : route.fulfill({ status: 404, json: { name: "NotFoundError", data: { message: "No session" } }, headers }),
    )
  }
  const saved = JSON.parse(setup.storage["vector.global.dat:server"]!) as { projects: object }
  await seedSignature(page, {
    on: input.on,
    storage: {
      ...setup.storage,
      ...(input.selected === "box" ? { "vector.settings.dat:defaultServerUrl": servers.box } : {}),
      "vector.global.dat:server": JSON.stringify({
        ...saved,
        list: [servers.box],
        projects: { ...saved.projects, [servers.box]: [{ worktree: directory, expanded: true }] },
      }),
      "vector.window.browser.dat:tabs": JSON.stringify([
        { type: "draft", draftID: "typed", server: servers[input.at], directory, worktree: input.worktree },
      ]),
    },
  })
  await page.goto(
    input.session ? `/server/${base64Encode(servers[input.at])}/session/ses_open` : "/new-session?draftId=typed",
  )
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(box(page)).toBeVisible()
  return made
}

const box = (page: Page) => page.locator('[data-component="prompt-input"]').filter({ visible: true }).first()
const mode = (page: Page) => page.locator('[data-vxs-part="mode-switch"], [data-vector-mode-switch]').first()
const launched = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { workflowRuns: FakeRuns }).workflowRuns
      .calls()
      .filter((call) => call.method === "workspace.create")
      .map((call) => (call.input as { parentSessionId?: string }).parentSessionId),
  )
const launching = async (page: Page, on: boolean) => {
  // In the new design by its keys, which stay with the session or draft on screen: a host's "+" starts on that host.
  if (on) await page.keyboard.press("ControlOrMeta+Shift+W")
  const launcher = on ? page.getByRole("dialog", { name: "New isolated agent" }) : await openLauncher(page)
  await instructAgent(launcher, "Fix the footer links")
  return launcher
}
const launch = async (page: Page, on: boolean) => {
  const launcher = await launching(page, on)
  await launcher.getByRole("button", { name: /^Launch/ }).click()
  return launcher
}
/** The person comes back to the window. */
const look = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")))
/** The repository's settings are trusted, until `change` puts others there. */
const trusted = async (page: Page) => {
  const state = {
    reads: 0,
    approvals: [] as (string | null)[],
    trusted: true,
    change: () => void (state.trusted = false),
  }
  await page.route(
    (url) => url.pathname === "/config/trust",
    (route) => {
      if (route.request().method() === "POST") {
        state.approvals.push(new URL(route.request().url()).searchParams.get("fingerprint"))
        state.trusted = true
      }
      state.reads++
      return route.fulfill({
        json: {
          workspace: directory,
          settings: true,
          ignored: !state.trusted,
          trusted: state.trusted,
          changed: !state.trusted,
          fingerprint: state.trusted ? "approved" : "changed",
        },
        headers: { "access-control-allow-origin": "*" },
      })
    },
  )
  await look(page)
  await expect.poll(() => state.reads).toBeGreaterThan(0)
  // The app keeps the answer. Changed before that, the settings would be new to it.
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("vector.global.dat:project-trust") ?? ""))
    .toContain("trusted")
  return state
}

for (const on of [true, false]) {
  const design = on ? "in the new design" : "with the switch off"

  for (const [selected, at] of [
    ["here", "here"],
    ["here", "box"],
    ["box", "here"],
  ] as const) {
    const where = `${selected === "here" ? "this computer" : "another server"} selected, a draft of ${at === "here" ? "this computer" : "another server"}`

    test(`${design}, ${where}: the Editor opens on the draft's server and keeps the words`, async ({ page }) => {
      const made = await open(page, { selected, at, on })
      await box(page).click()
      await page.keyboard.type(words)
      await mode(page).getByRole("button", { name: "Editor" }).click()
      await expect(page).toHaveURL(new RegExp(`/server/${base64Encode(servers[at])}/session/ses_made`))
      expect(made).toEqual([at])
      await expect(box(page)).toHaveText(words)
      // Saved in the session's own box: a restart finds them, and the draft has left nothing behind.
      await page.reload()
      await expect(box(page)).toHaveText(words, { timeout: 30_000 })
    })
  }

  test(`${design}, while the Editor makes the session, Enter and a second click make no other one`, async ({
    page,
  }) => {
    const gate = Promise.withResolvers<void>()
    const made = await open(page, { selected: "here", at: "here", on, making: gate.promise })
    const sent: string[] = []
    page.on("request", (request) => {
      if (/\/session\/[^/]+\/(message|prompt_async)/.test(request.url()) && request.method() === "POST")
        sent.push(request.url())
    })
    await box(page).click()
    await page.keyboard.type("Explain the")
    await mode(page).getByRole("button", { name: "Editor" }).click()
    await expect.poll(() => made.length).toBe(1)
    await box(page).click()
    // Typed meanwhile, it goes along; sent meanwhile, it would run in a session of its own.
    await page.keyboard.type(" release script")
    await page.keyboard.press("Enter")
    await mode(page).getByRole("button", { name: "Agent" }).click()
    await mode(page).getByRole("button", { name: "Editor" }).click()
    gate.resolve()
    await expect(page).toHaveURL(/ses_made/)
    await expect(box(page)).toHaveText(words)
    await expect(page.getByText("Editor couldn't start")).toHaveCount(0)
    expect(made).toEqual(["here"])
    expect(sent).toEqual([])
  })

  test(`${design}, what is typed until the made session is on screen goes along`, async ({ page }) => {
    const gate = Promise.withResolvers<void>()
    const made = await open(page, { selected: "here", at: "here", on, reading: gate.promise })
    await box(page).click()
    await page.keyboard.type("Explain the")
    await mode(page).getByRole("button", { name: "Editor" }).click()
    await expect.poll(() => made.length).toBe(1)
    if (on) {
      // The session's page waits for its messages for a moment only: it comes up while the words are being typed.
      await box(page).click()
      await page.keyboard.type(" release script", { delay: 40 })
      await expect(page).toHaveURL(/ses_made/)
      await expect(box(page)).toHaveText(words)
      gate.resolve()
      await page.waitForTimeout(500)
      expect(made).toEqual(["here"])
      await expect(box(page)).toHaveText(words)
      await page.reload()
      await expect(box(page)).toHaveText(words, { timeout: 30_000 })
      return
    }
    await page.waitForTimeout(300)
    await box(page).click()
    await page.keyboard.type(" release script")
    // Still the draft's page. Editor again gets the same session.
    await expect(page).toHaveURL(/new-session/)
    await mode(page).getByRole("button", { name: "Agent" }).click()
    await mode(page).getByRole("button", { name: "Editor" }).click()
    await page.waitForTimeout(300)
    await expect(page).toHaveURL(/new-session/)
    gate.resolve()
    await expect(page).toHaveURL(/ses_made/)
    expect(made).toEqual(["here"])
    await expect(box(page)).toHaveText(words)
    await page.reload()
    await expect(box(page)).toHaveText(words, { timeout: 30_000 })
  })

  test(`${design}, a message on its way keeps the Editor from making a second session`, async ({ page }) => {
    const gate = Promise.withResolvers<void>()
    const made = await open(page, { selected: "here", at: "here", on, making: gate.promise })
    await box(page).click()
    await page.keyboard.type(words)
    await page.keyboard.press("Enter")
    await expect.poll(() => made.length).toBe(1)
    await mode(page).getByRole("button", { name: "Editor" }).click()
    await expect(page.getByText("Your message is still being sent.")).toBeVisible()
    gate.resolve()
    await expect(page).toHaveURL(/ses_made/)
    expect(made).toEqual(["here"])
    await expect(box(page)).toHaveText("")
  })

  test(`${design}, an agent launched from a draft keeps its words`, async ({ page }) => {
    const made = await open(page, { selected: "here", at: "here", on })
    await box(page).click()
    await page.keyboard.type(words)
    await launch(page, on)
    await expect.poll(() => launched(page)).toEqual(["ses_made"])
    expect(made).toEqual(["here"])
    await page.goto(`/server/${base64Encode(servers.here)}/session/ses_made`)
    await expect(box(page)).toHaveText(words, { timeout: 30_000 })
  })

  test(`${design}, an agent ${on ? "takes its name from its task, and the engine learns of its folder" : "is started as before"}`, async ({
    page,
  }) => {
    // The sidebar lists the folders the engine knows. Before, only opening the agent's chat told it.
    const told: string[] = []
    page.on("request", (request) => {
      const url = new URL(request.url())
      const folder = request.headers()["x-vector-directory"] ?? url.searchParams.get("directory")
      if (url.pathname.endsWith("/project/current") && folder) told.push(decodeURIComponent(folder))
    })
    await open(page, { selected: "here", at: "here", on })
    await launch(page, on)
    await expect.poll(() => launched(page)).toEqual(["ses_made"])
    const input = await page.evaluate(
      () =>
        (window as unknown as { workflowRuns: FakeRuns }).workflowRuns
          .calls()
          .find((call) => call.method === "workspace.create")!.input as { nameFromTask?: boolean; name?: string },
    )
    expect(input.name ?? "").toBe("")
    expect(input.nameFromTask).toBe(on ? true : undefined)
    if (on) await expect.poll(() => told.some((folder) => folder.includes("-agents/"))).toBe(true)
  })

  test(`${design}, an agent is not started for another server's draft, and the draft keeps its words`, async ({
    page,
  }) => {
    const made = await open(page, { selected: "here", at: "box", on })
    await box(page).click()
    await page.keyboard.type(words)
    const launcher = await launch(page, on)
    await expect(launcher).toContainText("this session is on build-box.test")
    await page.keyboard.press("Escape")
    await expect(launcher).toHaveCount(0)
    await expect(box(page)).toHaveText(words)
    expect(made).toEqual([])
    expect(await launched(page)).toEqual([])
  })

  test(`${design}, an agent starts and opens for this computer's session with another server selected`, async ({
    page,
  }) => {
    const made = await open(page, { selected: "box", at: "here", on, session: true })
    await launch(page, on)
    await expect.poll(() => launched(page)).toEqual(["ses_open"])
    expect(made).toEqual([])
    // Its session is on this computer, where the stand-in made it.
    await expect(page).toHaveURL(new RegExp(`/server/${base64Encode(servers.here)}/session/ses_swarm2`))
  })

  test(`${design}, settings of the repository that changed since they were trusted are asked about before an agent starts`, async ({
    page,
  }) => {
    await open(page, { selected: "here", at: "here", on, session: true })
    const repository = await trusted(page)
    const question = page.getByRole("dialog", { name: "Trust this repository's new settings?" })
    const line = "work without its rules"

    // Changed while the launcher stands open: Launch asks first, and the agent starts with what was answered.
    const launcher = await launching(page, on)
    await expect(launcher.getByLabel("Agent instructions")).toHaveValue("Fix the footer links")
    await expect(launcher).not.toContainText(line)
    repository.change()
    await launcher.getByRole("button", { name: /^Launch/ }).click()
    await expect(question).toBeVisible()
    expect(await launched(page)).toEqual([])
    await question.getByRole("button", { name: "Trust this repository" }).click()
    await expect.poll(() => launched(page)).toEqual(["ses_open"])
    expect(repository.approvals).toEqual(["changed"])
  })

  test(`${design}, the launcher says that agents go without a repository's settings nobody trusted, and starts them`, async ({
    page,
  }) => {
    await open(page, { selected: "here", at: "here", on, session: true })
    const repository = await trusted(page)
    repository.change()
    // Back from the window where they were changed, the open session asks.
    await look(page)
    const question = page.getByRole("dialog", { name: "Trust this repository's new settings?" })
    await question.getByRole("button", { name: "Not now" }).click()
    await expect(question).toHaveCount(0)

    const launcher = await launching(page, on)
    await expect(launcher).toContainText("work without its rules")
    await launcher.getByRole("button", { name: /^Launch/ }).click()
    await expect.poll(() => launched(page)).toEqual(["ses_open"])
    expect(repository.approvals).toEqual([])
  })

  test(`${design}, a message sent asks about settings of the repository that changed since they were trusted`, async ({
    page,
  }) => {
    await open(page, { selected: "here", at: "here", on, session: true })
    const repository = await trusted(page)
    repository.change()
    await box(page).click()
    await page.keyboard.type(words)
    await page.keyboard.press("Enter")
    await expect(page.getByRole("dialog", { name: "Trust this repository's new settings?" })).toBeVisible()
  })
}

test("in the new design, an agent launched from a new session opens once its own session is there", async ({
  page,
}) => {
  await open(page, { selected: "here", at: "here", on: true, slowStart: true })
  await launch(page, true)
  await expect.poll(() => launched(page)).toEqual(["ses_made"])
  await expect(page).toHaveURL(new RegExp(`/server/${base64Encode(servers.here)}/session/ses_swarm2`), {
    timeout: 15_000,
  })
  // Nothing was said in the session it was launched from: the list has the agent, and no empty chat beside it.
  await page.reload()
  const row = (id: string) => page.locator(`[data-vxs-key="${id}"]`)
  await expect(row("ses_plain").first()).toContainText("New session")
  await expect(row("ses_plain").first()).not.toContainText("2026")
  await expect(row("ses_made")).toHaveCount(0)
})

test("in the new design, the session that another installed agent was launched from stays in the list", async ({
  page,
}) => {
  await open(page, { selected: "here", at: "here", on: true, slowStart: true })
  const launcher = await launching(page, true)
  await launcher.getByRole("button", { name: "Change the installed runtime" }).click()
  await launcher.getByRole("radio", { name: `${READY_AGENT.name}, Ready · your installed command line` }).click()
  await launcher.getByRole("button", { name: "Launch agent" }).click()
  await expect.poll(() => launched(page)).toEqual(["ses_made"])
  // Such an agent has no session of its own, so nothing else in the list leads to it.
  await page.goto(`/server/${base64Encode(servers.here)}/session/ses_open`)
  await expect(page.locator('[data-vxs-key="ses_plain"]').first()).toContainText("New session", { timeout: 30_000 })
  await expect(page.locator('[data-vxs-key="ses_made"]')).toHaveCount(1)
})

for (const typed of [false, true]) {
  test(`in the new design, a session made ${typed ? "from written words" : "only"} to launch another installed agent ${typed ? "waits for a name of its own" : "has the agent's name"}`, async ({
    page,
  }) => {
    const named: unknown[] = []
    await open(page, { selected: "here", at: "here", on: true, slowStart: true })
    await page.route(`${servers.here}/session/ses_made{,?*}`, (route) => {
      if (route.request().method() !== "PATCH") return route.fallback()
      named.push(route.request().postDataJSON())
      return route.fallback()
    })
    if (typed) {
      await box(page).click()
      await page.keyboard.type(words)
    }
    const launcher = await launching(page, true)
    await launcher.getByPlaceholder("Workspace name").fill("Footer links")
    await launcher.getByRole("button", { name: "Change the installed runtime" }).click()
    await launcher.getByRole("radio", { name: `${READY_AGENT.name}, Ready · your installed command line` }).click()
    await launcher.getByRole("button", { name: /^Launch/ }).click()
    await expect(launcher).toBeHidden()
    await expect.poll(() => launched(page)).toEqual(["ses_made"])
    if (!typed)
      await expect
        .poll(() => named)
        .toEqual([
          // With its mark the engine gives it a name of its own at the first message.
          { title: "Footer links", metadata: { vector: { kind: "agent-launch", name: "Footer links" } } },
        ])
    await expect
      .poll(() =>
        page.evaluate(() =>
          (window as unknown as { workflowRuns: FakeRuns }).workflowRuns
            .calls()
            .some((call) => call.method === "workspace.run"),
        ),
      )
      .toBe(true)
    if (typed) expect(named).toEqual([])
  })
}

for (const next of ["another installed agent", "a coordinated run"])
  test(`in the new design, the hidden session of an earlier agent gets a row once ${next} is started from it`, async ({
    page,
  }) => {
    await open(page, { selected: "here", at: "here", on: true, slowStart: true })
    const named: unknown[] = []
    await page.route(`${servers.here}/session/ses_made{,?*}`, async (route) => {
      if (route.request().method() === "PATCH") {
        named.push(route.request().postDataJSON())
        return route.fallback()
      }
      // As the engine keeps it: no name yet, and the mark the first launch wrote.
      return route.fulfill({
        json: {
          id: "ses_made",
          slug: "ses_made",
          projectID: "proj_vector",
          directory,
          title: UNNAMED,
          version: "dev",
          metadata: { vector: { kind: "agent-launch" } },
          time: { created: Date.now(), updated: Date.now() },
        },
        headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
      })
    })
    await launch(page, true)
    await expect(page).toHaveURL(/\/session\/ses_swarm2/, { timeout: 15_000 })
    if (next === "a coordinated run") {
      await page.locator('[data-vxs-part="sidebar-verbs"] [aria-haspopup]').press("Enter")
      await page.getByRole("menuitem", { name: /^Coordinated runs/ }).click()
      await page.getByRole("button", { name: "New coordinated run" }).click()
    }
    const launcher =
      next === "a coordinated run"
        ? page.getByRole("dialog", { name: "Coordinate agents" })
        : await launching(page, true)
    await launcher.getByRole("textbox", { name: /^(Run|Workspace) name$/ }).fill("Footer links")
    if (next === "a coordinated run") await instructAgent(launcher, "Fix the footer links")
    if (next !== "a coordinated run") {
      await launcher.getByRole("button", { name: "Change the installed runtime" }).click()
      await launcher.getByRole("radio", { name: `${READY_AGENT.name}, Ready · your installed command line` }).click()
    }
    expect(named).toEqual([])
    await launcher.getByRole("button", { name: /^(Launch|Start coordinated run)/ }).click()
    await expect
      .poll(() => named)
      .toEqual([{ title: "Footer links", metadata: { vector: { kind: "agent-launch", name: "Footer links" } } }])
  })

for (const by of ["its first message", "hand"])
  test(`in the new design, a session named by ${by} after an agent was launched from it keeps that name when another is`, async ({
    page,
  }) => {
    const events = await installSseTransport<unknown>(page, {
      server: servers.here,
      path: "/global/event",
      connected: true,
    })
    await open(page, { selected: "here", at: "here", on: true, slowStart: true })
    const changed: unknown[] = []
    await page.route(`${servers.here}/session/ses_made{,?*}`, (route) => {
      if (route.request().method() === "PATCH") changed.push(route.request().postDataJSON())
      return route.fallback()
    })
    await launch(page, true)
    await expect(page).toHaveURL(/\/session\/ses_swarm2/, { timeout: 15_000 })
    const title = "Sign the nightly build"
    await events.send({
      directory,
      payload: {
        type: "session.updated",
        properties: {
          info: {
            id: "ses_made",
            slug: "ses_made",
            projectID: "proj_vector",
            directory,
            title,
            version: "dev",
            metadata: { vector: { kind: "agent-launch" } },
            ...(by === "hand"
              ? {}
              : { agent: "build", model: { providerID: "vector-plan", id: "vector/codium-auto" } }),
            time: { created: Date.now() - 60_000, updated: Date.now() },
          },
        },
      },
    })
    await expect(page.locator('[data-vxs-key="ses_made"]').first()).toContainText(title)
    const launcher = await launching(page, true)
    await launcher.getByPlaceholder("Workspace name").fill("Footer links")
    await launcher.getByRole("button", { name: "Change the installed runtime" }).click()
    await launcher.getByRole("radio", { name: `${READY_AGENT.name}, Ready · your installed command line` }).click()
    await launcher.getByRole("button", { name: /^Launch/ }).click()
    await expect.poll(() => launched(page)).toEqual(["ses_made", "ses_made"])
    // The name is written right after the agent was made, well before this one is started.
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as { workflowRuns: FakeRuns }).workflowRuns
              .calls()
              .filter((call) => call.method === "workspace.run").length,
        ),
      )
      .toBe(2)
    await page.waitForTimeout(500)
    expect(changed).toEqual([])
  })

test("in the new design, a draft left meanwhile does not become the chat that a page over another one acts for", async ({
  page,
}) => {
  const making = Promise.withResolvers<void>()
  await open(page, { selected: "here", at: "here", on: true, slowStart: true, making: making.promise })
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
  await page.route(`${servers.here}/session/ses_plain{,?*}`, (route) =>
    route.fulfill({
      json: {
        id: "ses_plain",
        slug: "ses_plain",
        projectID: "proj_vector",
        directory,
        title: "Sign the nightly build",
        version: "dev",
        time: { created: Date.now(), updated: Date.now() },
      },
      headers,
    }),
  )
  await page.route(`${servers.here}/session/ses_plain/message{,?*}`, (route) => route.fulfill({ json: [], headers }))
  await launch(page, true)
  await page.keyboard.press("Escape")
  await page.locator('[data-vxs-key="ses_plain"] [data-component="vxs-tree-row"]').first().click()
  await expect(page).toHaveURL(/\/session\/ses_plain/)
  await page.locator('[data-vxs-part="sidebar-verbs"] [aria-haspopup]').press("Enter")
  await page.getByRole("menuitem", { name: "Agent Dashboard" }).click()
  await expect(page.locator('[data-vxs-agents="root"]')).toBeVisible()
  making.resolve()
  await expect.poll(() => launched(page)).toEqual(["ses_made"])
  // What is started here belongs to the chat under the dashboard.
  await launch(page, true)
  await expect.poll(() => launched(page)).toEqual(["ses_made", "ses_plain"])
  await page.getByRole("button", { name: "Close Agent Dashboard" }).click()
  await expect(page).toHaveURL(/\/session\/ses_plain/)
})

test("in the new design, a workspace that cannot be made is said in the desktop's own words", async ({ page }) => {
  await open(page, { selected: "here", at: "here", on: true, slowStart: true })
  await page.evaluate(() => {
    const api = (window as unknown as { api: { parallelWorkspaces: { create: () => Promise<never> } } }).api
    api.parallelWorkspaces.create = () =>
      Promise.reject(new Error("Error invoking remote method 'parallel-workspaces-create': Error: The disk is full."))
  })
  await page.keyboard.press("ControlOrMeta+Shift+W")
  const launcher = page.getByRole("dialog", { name: "New isolated agent" })
  await instructAgent(launcher, "Fix the header links")
  await launcher.getByRole("button", { name: "Launch agent" }).click()
  await expect(launcher.getByText("The disk is full.", { exact: true })).toBeVisible()
  await expect(page.getByText("Error invoking remote method")).toHaveCount(0)
})

test("in the new design, a launched agent does not take the next one's launcher away", async ({ page }) => {
  await open(page, { selected: "here", at: "here", on: true, slowStart: true })
  await launch(page, true)
  await expect(page).toHaveURL(/ses_made/)
  await page.keyboard.press("ControlOrMeta+Shift+W")
  const launcher = page.getByRole("dialog", { name: "New isolated agent" })
  await instructAgent(launcher, "Fix the header links")
  // The first agent's own session comes 1.5 s after its start.
  await page.waitForTimeout(3_500)
  await expect(launcher.getByRole("textbox", { name: "Agent instructions" })).toHaveValue("Fix the header links")
  await expect(page).toHaveURL(/ses_made/)
})

/** The session of an agent that works in a plain copy, which the server lists under that folder only. */
async function openCopy(page: Page, agents: { discarded?: "first" | "last"; failed?: "alone" | "shared" } = {}) {
  const copy = { folder: "/Users/you/copies/agent-1/workspace", session: "ses_copy" }
  const answer = {
    id: copy.session,
    slug: copy.session,
    projectID: "global",
    directory: copy.folder,
    title: "Fix the footer links",
    version: "dev",
    time: { created: Date.now(), updated: Date.now() },
    metadata: { vector: { kind: "parallel-agent", sourcePath: directory } },
  }
  await page.route(`${servers.here}/session/${copy.session}{,?*}`, (route) => route.fulfill({ json: answer }))
  await open(page, { selected: "here", at: "here", on: true, copy, ...agents })
  const inCopy = (url: URL) => url.searchParams.get("directory") === copy.folder
  await page.route(
    (url) => url.pathname === "/session" && inCopy(url),
    (route) => (route.request().method() === "GET" ? route.fulfill({ json: [answer] }) : route.fallback()),
  )
  return { copy, inCopy }
}

test("in the new design, an agent in a plain copy has a row, and its trust question names the repository", async ({
  page,
}) => {
  const { copy, inCopy } = await openCopy(page)
  await page.route(
    (url) => url.pathname === "/config/trust" && inCopy(url),
    (route) =>
      route.fulfill({
        json: { workspace: copy.folder, trusted: false, ignored: true, settings: true, approvable: true },
      }),
  )
  await launch(page, true)
  const question = page.getByRole("dialog", { name: "Trust this workspace?" })
  await expect(question).toContainText("This workspace of vector is a folder of its own", { timeout: 15_000 })
  await question.getByRole("button", { name: "Not now" }).click()
  await expect(page.locator('[data-vxs-key="ses_copy"]').first()).toContainText("Fix the footer links")
})

for (const discarded of ["first", "last"] as const)
  test(`in the new design, a copy that agents share keeps its row when one is discarded (${discarded} in the list)`, async ({
    page,
  }) => {
    await openCopy(page, { discarded })
    // Read anew, now that the server lists the copy's session.
    await page.reload()
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    const row = page.locator('[data-vxs-key="ses_copy"]').first()
    await expect(row).toContainText("Fix the footer links", { timeout: 15_000 })
    // The discarded one's own page reads that one alone, says that it is closed, and goes.
    await page.evaluate(() => {
      history.pushState({}, "", "/place/agent-dashboard/ws_discarded")
      dispatchEvent(new PopStateEvent("popstate"))
    })
    await expect(page.getByText("Agent workspace is closed").first()).toBeVisible()
    await page.waitForTimeout(500)
    await expect(row).toContainText("Fix the footer links")
  })

for (const failed of ["alone", "shared"] as const)
  test(`in the new design, Remove takes the row of an agent's plain copy ${failed === "alone" ? "with it" : "only when no other agent works there"}`, async ({
    page,
  }) => {
    await openCopy(page, { failed })
    await page.reload()
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    const row = page.locator('[data-vxs-key="ses_copy"]')
    await expect(row.first()).toContainText("Fix the footer links", { timeout: 15_000 })
    await page.locator('[data-vxs-part="sidebar-verbs"] [aria-haspopup]').press("Enter")
    await page.getByRole("menuitem", { name: "Agent Dashboard" }).click()
    const card = page.locator('[data-vxs-agents="root"] [data-agent="ws_failed"]')
    await card.hover()
    await page.locator('[data-agent-menu="ws_failed"]').click()
    await page.getByRole("menuitem", { name: "Remove…" }).click()
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click()
    await expect(card).toHaveCount(0)
    if (failed === "alone") return expect(row).toHaveCount(0)
    await page.waitForTimeout(500)
    await expect(row.first()).toContainText("Fix the footer links")
  })

test("in the new design, the Agent Dashboard over a new session shows the repository's agents", async ({ page }) => {
  await open(page, { selected: "here", at: "here", on: true, agents: true })
  await page.locator('[data-vxs-part="sidebar-verbs"] [aria-haspopup]').press("Enter")
  await page.getByRole("menuitem", { name: "Agent Dashboard" }).click()
  const dashboard = page.locator('[data-vxs-agents="root"]')
  await expect(dashboard).toBeVisible()
  await expect(dashboard.getByText("Swarm worker 2").first()).toBeVisible()
  await expect(dashboard.getByText("No agents yet")).toHaveCount(0)
})

for (const on of [true, false])
  test(`${on ? "in the new design" : "with the switch off"}, a terminal command in a draft is not a message in the session the Editor makes, and the history has it`, async ({
    page,
  }) => {
    await open(page, { selected: "here", at: "here", on })
    await box(page).click()
    await page.keyboard.type("!")
    await page.keyboard.type("rm -rf dist")
    await mode(page).getByRole("button", { name: "Editor" }).click()
    await expect(page).toHaveURL(/ses_made/)
    await expect(box(page)).toHaveText("")
    await box(page).focus()
    await page.keyboard.type("!")
    await page.keyboard.press("ArrowUp")
    await expect(box(page)).toHaveText("rm -rf dist")
  })

// Terminal mode counts as it is when the session arrives, not as it was when Editor was pressed.
for (const back of [false, true])
  test(`a message typed after terminal mode was left goes into the session the Editor makes, ${back ? "on the draft opened again" : "with its page left"}`, async ({
    page,
  }) => {
    const made = Promise.withResolvers<void>()
    const asked = await open(page, { selected: "here", at: "here", on: true, making: made.promise })
    const sidebar = page.locator("[data-vxs-sidebar]")
    await box(page).click()
    await page.keyboard.type("!")
    await mode(page).getByRole("button", { name: "Editor" }).click()
    await expect.poll(() => asked).toEqual(["here"])
    const leave = async () => {
      await sidebar.getByRole("button", { name: "Settings", exact: true }).click()
      await expect(page).toHaveURL(/\/place\/settings/)
    }
    if (back) {
      await leave()
      // Settings has the whole window, so the way back is its own.
      await page.locator('[data-vxs-settings="root"]').getByRole("button", { name: "Back to Vector" }).click()
      await expect(page).toHaveURL(/new-session/)
    }
    await box(page).focus()
    await page.keyboard.press("Escape")
    await page.keyboard.type(words)
    await expect(box(page)).toHaveText(words)
    if (!back) await leave()
    made.resolve()
    await expect(page).toHaveURL(/ses_made/)
    await expect(box(page)).toHaveText(words)
  })

test("a draft's model goes with it into the session the Editor makes", async ({ page }) => {
  // The repository's settings name a model, which a session without a choice of its own takes.
  await open(page, { selected: "here", at: "here", on: true, model: "vector-plan/claude-haiku-5-5" })
  const chip = page.locator('[data-chip="model"]').filter({ visible: true }).first()
  await expect(chip).toHaveText(/Haiku 5\.5/)
  await chip.click()
  const models = page.getByRole("dialog", { name: "Choose model" })
  await models.getByRole("textbox", { name: "Search models" }).fill("Sonnet 5.5")
  await models.getByRole("button", { name: /^Claude Sonnet 5\.5/ }).click()
  await expect(chip).toHaveText(/Sonnet 5\.5/)
  await mode(page).getByRole("button", { name: "Editor" }).click()
  await expect(page).toHaveURL(/ses_made/)
  // The box beside the Editor is narrow: its model shows as a mark, with the name in its accessible name.
  await expect(page.locator('[data-chip="model"]:visible').first()).toHaveAccessibleName(/Sonnet 5\.5/)
})

for (const kind of ["git", "plain"] as const) {
  const folder = `${directory}-worktrees/brave-otter`
  const start = async (page: Page) => {
    await open(page, { selected: "here", at: "here", on: true, worktree: "create" })
    const asked: string[] = []
    const json = (value: unknown) => ({ json: value, headers: { "access-control-allow-origin": "*" } })
    await page.route(/\/project\/current(?:\?|$)/, (route) =>
      route.fulfill(
        json(
          kind === "git"
            ? { id: "proj_vector", worktree: directory, vcs: "git", time: { created: 1 } }
            : { id: "global", worktree: "/", time: { created: 1 } },
        ),
      ),
    )
    await page.route(/\/experimental\/worktree(?:\?|$)/, (route) => {
      if (route.request().method() !== "POST") return route.fallback()
      asked.push("worktree")
      return route.fulfill(json({ name: "brave-otter", branch: "vector/brave-otter", directory: folder }))
    })
    page.on("request", (request) => {
      const url = new URL(request.url())
      if (request.method() !== "POST" || url.pathname !== "/session") return
      asked.push(url.searchParams.get("directory") ?? decodeURIComponent(request.headers()["x-vector-directory"] ?? ""))
    })
    // Again, now that the answers above are in place.
    await page.reload()
    await expect(box(page)).toBeVisible()
    return asked
  }
  const wanted = kind === "git" ? ["worktree", folder] : [directory]

  test(`a draft set to New worktree in a ${kind} folder: the Editor's session starts there`, async ({ page }) => {
    const asked = await start(page)
    await mode(page).getByRole("button", { name: "Editor" }).click()
    await expect(page).toHaveURL(/\/session\/ses_made/)
    expect(asked).toEqual(wanted)
  })

  test(`a draft set to New worktree in a ${kind} folder: an agent's launch starts its session there`, async ({
    page,
  }) => {
    const asked = await start(page)
    await launch(page, true)
    await expect.poll(() => launched(page)).toEqual(["ses_made"])
    expect(asked).toEqual(wanted)
  })
}

test("a session that could not be made after its worktree was: the next message starts in that worktree", async ({
  page,
}) => {
  const folder = `${directory}-worktrees/brave-otter`
  await open(page, { selected: "here", at: "here", on: true })
  const json = (value: unknown, status = 200) => ({
    status,
    json: value,
    headers: { "access-control-allow-origin": "*" },
  })
  const asked: string[] = []
  await page.route(/\/project\/current(?:\?|$)/, (route) =>
    route.fulfill(json({ id: "proj_vector", worktree: directory, vcs: "git", time: { created: 1 } })),
  )
  await page.route(/\/experimental\/worktree(?:\?|$)/, (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    asked.push("worktree")
    return route.fulfill(json({ name: "brave-otter", branch: "vector/brave-otter", directory: folder }))
  })
  await page.route(/\/session(?:\?|$)/, (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    asked.push("session")
    return route.fulfill(json({ name: "UnknownError", data: { message: "no" } }, 500))
  })
  await page.reload()
  await expect(box(page)).toBeVisible()
  // Chosen on the chip, so the page has a copy of the choice as well as the draft.
  await page.locator('[data-chip="branch"]').click()
  await page.getByRole("menuitemradio", { name: /New worktree/ }).click()
  await mode(page).getByRole("button", { name: "Editor" }).click()
  await expect.poll(() => asked).toEqual(["worktree", "session"])
  await box(page).click()
  await page.keyboard.type("Go on")
  await page.keyboard.press("Enter")
  await expect.poll(() => asked).toEqual(["worktree", "session", "session"])
})
