import { expect, test, type Page } from "../utils/test"
import { ZDR_STICKY_METADATA } from "@vectordevai/core/review/session-admission"
import { base64Encode } from "@vectordevai/core/util/encode"
import { ExternalAgent } from "@vectordevai/schema/external-agent"
import { instructAgent, openLauncher } from "../utils/app"
import { mockVectorServer } from "../utils/mock-server"
import { HOST_LOCALLY_ZDR } from "../../src/features/agents/host-locally-model"
import { LAUNCH_OFF_IN_ZDR } from "../../src/features/zdr/launch-off"

// Host locally: the launcher for coding agents installed on this computer. The desktop bridge is a fake that reports
// what is installed and records every call, and the engine's terminal is mocked, so no agent CLI, installer or
// account is ever touched.
const directory = "/tmp/vector-host-locally"
const sessionID = "ses_host_locally"
const ptyID = "pty_host_locally"
const shots = process.env.HOST_LOCALLY_SHOTS

type Recorded = { calls: { method: string; input?: unknown }[] }

type SetupOptions = {
  detectDelay?: number
  /** What GET /zdr answers from an engine that has zero data retention; without it the engine is an older one. */
  zdr?: () => { status: number; body: Record<string, unknown> }
  /** The conversation on screen has sent under zero data retention. */
  began?: boolean
  /** A provider with one model, so Vector's own agents can start. */
  connected?: boolean
}

const connected = {
  all: [
    {
      id: "openai",
      name: "OpenAI",
      models: {
        "gpt-5": { id: "gpt-5", name: "GPT-5", status: "active", cost: { input: 1, output: 1 }, limit: { context: 1 } },
      },
    },
  ],
  connected: ["openai"],
  default: { openai: "gpt-5" },
}

async function setup(page: Page, options: SetupOptions = {}) {
  const events: { directory: string; payload: Record<string, unknown> }[] = []
  const ptys: { method: string; body?: Record<string, unknown> }[] = []
  await mockVectorServer(page, {
    directory,
    project: { id: "project-host-locally", worktree: directory, vcs: "git", name: "Agent Fixture" },
    provider: options.connected ? connected : { all: [], connected: [], default: {} },
    sessions: [
      {
        id: sessionID,
        title: "Agent fixture",
        directory,
        projectID: "project-host-locally",
        ...(options.began ? { metadata: { [ZDR_STICKY_METADATA]: { since: 1 } } } : {}),
        time: { created: 1, updated: 1 },
      },
    ],
    pageMessages: () => ({ items: [] }),
    events: () => events.splice(0, 1),
    eventRetry: 50,
    ...(options.zdr ? { capabilities: { zeroDataRetention: true } } : {}),
  })
  if (options.zdr) {
    const answer = options.zdr
    await page.route(
      (url) => url.pathname === "/zdr",
      (route) => {
        const reply = answer()
        return route.fulfill({
          status: reply.status,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify(reply.body),
        })
      },
    )
  }
  await page.route(
    (url) => url.pathname === "/pty" || url.pathname.startsWith("/pty/"),
    async (route) => {
      const url = new URL(route.request().url())
      const method = route.request().method()
      const body = route.request().postData()
      ptys.push({ method: `${method} ${url.pathname}`, body: body ? JSON.parse(body) : undefined })
      const payload = url.pathname.endsWith("/connect-token")
        ? { ticket: "e2e-ticket" }
        : { id: ptyID, title: (body && JSON.parse(body).title) || "Terminal" }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify(url.pathname === "/pty" && method === "GET" ? [] : payload),
      })
    },
  )
  await page.routeWebSocket(
    (url) => url.pathname === `/pty/${ptyID}/connect`,
    (ws) => ws.send("Installing (fixture)\r\n"),
  )
  await page.addInitScript(
    ({ directory, detectDelay }) => {
      localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
      localStorage.setItem(
        "vector.global.dat:server",
        JSON.stringify({
          projects: { local: [{ worktree: directory, expanded: true }] },
          lastProject: { local: directory },
        }),
      )
      const recorded: Recorded = { calls: [] }
      const desktop: { refused?: string } = {}
      const installed = new Set(["claude-code", "cursor", "kimi"])
      const detect = async (options?: { refresh?: boolean }) => {
        recorded.calls.push({ method: "detect", input: options })
        if (detectDelay) await new Promise((resolve) => setTimeout(resolve, detectDelay))
        const row = (id: string, name: string, cli: string, tier: string, fields: Record<string, unknown>) => ({
          id,
          name,
          cli,
          tier,
          ...fields,
        })
        return [
          row("claude-code", "Claude Code", "claude", "chat", {
            state: "ready",
            installed: true,
            signedIn: true,
            version: "2.1.215",
          }),
          row("codex", "Codex", "codex", "chat", { state: "not-installed", installed: false }),
          row("cursor", "Cursor CLI", "agent", "chat", { state: "signed-out", installed: true, signedIn: false }),
          row(
            "gemini",
            "Gemini CLI",
            "gemini",
            "chat",
            installed.has("gemini")
              ? { state: "unknown", installed: true }
              : { state: "not-installed", installed: false },
          ),
          row("kilo", "Kilo CLI", "kilo", "terminal", { state: "not-installed", installed: false }),
          row("kimi", "Kimi Code", "kimi", "terminal", { state: "unknown", installed: true, version: "1.0.6" }),
        ]
      }
      const launch = (title: string, display: string) => ({
        title,
        display,
        command: "/bin/sh",
        args: ["-c", `${display}\nstatus=$?\nread -r _\nexit "$status"`],
        cwd: "/fixture/external-agent-setup",
        env: { PATH: "/usr/bin:/bin" },
      })
      const api = {
        parallelWorkspaces: {
          list: async () => [],
          create: async (input: unknown) => {
            recorded.calls.push({ method: "create", input })
            throw new Error("fixture stops before provisioning")
          },
        },
        externalAgents: {
          detect,
          commands: async (id: string) => {
            recorded.calls.push({ method: "commands", input: id })
            if (id === "gemini")
              return {
                id,
                platform: "darwin",
                docsUrl: "https://github.com/google-gemini/gemini-cli",
                install: [
                  {
                    id: "npm",
                    label: "npm",
                    platforms: ["darwin", "linux", "win32"],
                    command: "npm install -g @google/gemini-cli",
                    docsUrl: "https://github.com/google-gemini/gemini-cli",
                    launch: launch("Install Gemini CLI", "npm install -g @google/gemini-cli"),
                  },
                  {
                    id: "homebrew",
                    label: "Homebrew",
                    platforms: ["darwin", "linux"],
                    command: "brew install gemini-cli",
                    docsUrl: "https://github.com/google-gemini/gemini-cli",
                    launch: launch("Install Gemini CLI", "brew install gemini-cli"),
                  },
                ],
              }
            if (id === "cursor")
              return {
                id,
                platform: "darwin",
                docsUrl: "https://cursor.com/docs/cli/overview",
                install: [],
                signIn: {
                  display: "agent login",
                  interactive: false,
                  ...(desktop.refused
                    ? { refused: desktop.refused }
                    : { launch: launch("Sign in to Cursor CLI", "agent login") }),
                },
              }
            return { id, platform: "darwin", docsUrl: "https://example.invalid", install: [] }
          },
          models: async (id: string) => {
            recorded.calls.push({ method: "models", input: id })
            return { id, source: "catalog", models: [] }
          },
          launchTerminal: async (input: { id: string; projectPath: string; model?: string }) => {
            recorded.calls.push({ method: "launchTerminal", input })
            return {
              workspace: { path: `${input.projectPath}-isolated`, isolation: "git-worktree" },
              launch: {
                ...launch(input.id === "kimi" ? "Kimi Code" : "Claude Code", input.id === "kimi" ? "kimi" : "claude"),
                cwd: `${input.projectPath}-isolated`,
              },
            }
          },
        },
        recorded: () => recorded,
        install: (id: string) => installed.add(id),
        refuseSignIn: (reason?: string) => void (desktop.refused = reason),
      }
      Object.defineProperty(window, "api", { configurable: true, value: api })
    },
    { directory, detectDelay: options.detectDelay ?? 0 },
  )
  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  const launcher = await openLauncher(page)
  return { launcher, events, ptys }
}

const calls = (page: Page) =>
  page.evaluate(() => (window as unknown as { api: { recorded: () => Recorded } }).api.recorded().calls)

// The new launcher lists the agents itself; an agent's Options open this dialog, with its commands, notes and terminal.
async function openHost(page: Page) {
  await page.locator("[data-vector-host-locally-tile]").click()
  const host = page.getByRole("dialog", { name: "Coding agents", exact: true })
  const options = page.getByRole("button", { name: "Options for Claude Code", exact: true })
  await expect(host.or(options)).toBeVisible()
  if (await options.isVisible()) await options.click()
  await expect(host).toBeVisible()
  return host
}

test("Host locally lists every coding agent with its badge and its status on this computer", async ({ page }) => {
  const fixture = await setup(page)
  // The agent launcher has one tile for every coding agent, which counts the ones that can start.
  await expect(
    fixture.launcher
      .getByRole("button", { name: "Host locally: 2 of 15 ready to start", exact: true })
      .or(
        fixture.launcher
          .getByRole("radio", { name: /^Host locally/ })
          .and(fixture.launcher.getByTitle("2 of 15 ready to start", { exact: true })),
      ),
  ).toBeVisible()
  if (shots) await fixture.launcher.screenshot({ path: `${shots}/launcher-tiles.png` })
  const host = await openHost(page)
  const rows = host.locator('[data-slot="host-row"]')
  await expect(rows).toHaveCount(15)
  await expect(host.locator('[data-slot="host-section"]')).toContainText("Host locally")
  await expect(host.locator('[data-slot="host-row"][data-agent-id="antigravity"]')).toHaveCount(0)

  // Neutral letters for every agent: no vendor's logo or icon is drawn, Cursor's and Kilo's included.
  const row = (id: string) => host.locator(`[data-slot="host-row"][data-agent-id="${id}"]`)
  await expect(row("claude-code").locator('[data-component="agent-badge"]')).toHaveText("CC")
  await expect(row("codex").locator('[data-component="agent-badge"]')).toHaveText("CX")
  await expect(row("muse-code").locator('[data-component="agent-badge"]')).toHaveText("MC")
  await expect(row("cursor").locator('[data-component="agent-badge"]')).toHaveText("CU")
  await expect(row("kilo").locator('[data-component="agent-badge"]')).toHaveText("KI")
  expect(await host.locator('[data-component="agent-badge"] img, [data-component="agent-badge"] svg').count()).toBe(0)
  // Names as their vendors write them.
  await expect(row("cursor").locator('[data-slot="host-row-name"]')).toHaveText("Cursor CLI")
  await expect(row("kilo").locator('[data-slot="host-row-name"]')).toHaveText("Kilo CLI")
  await expect(row("junie").locator('[data-slot="host-row-name"]')).toHaveText("Junie")
  await expect(row("goose").locator('[data-slot="host-row-name"]')).toHaveText("goose")
  // The fine print: independent, not affiliated, and the names are their owners' trademarks.
  const footnote = host.locator('[data-slot="host-footnote"]')
  await expect(footnote).toContainText("Vector is independent and is not affiliated with, endorsed by or sponsored by")
  await expect(footnote).toContainText("Their names are trademarks of their owners.")
  await expect(footnote).not.toContainText("logos")

  const status = (id: string) => row(id).locator('[data-component="agent-status"]')
  await expect(status("claude-code")).toHaveText("Ready")
  await expect(status("cursor")).toHaveText("Signed out")
  await expect(status("codex")).toHaveText("Not installed")
  await expect(status("kimi")).toHaveText("Unknown")
  // Detected by no fake: never shown as missing.
  await expect(status("junie")).toHaveText("Unknown")
  await expect(row("gemini")).toContainText("Work or API accounts")
  await expect(row("kimi").locator('[data-slot="host-tag"]', { hasText: "Terminal" })).toBeVisible()
  if (shots) await host.screenshot({ path: `${shots}/launcher-list.png` })

  // Search filters by name, vendor and command.
  const search = host.getByRole("searchbox", { name: "Search coding agents" })
  await search.fill("google")
  await expect(rows).toHaveCount(1)
  await expect(rows.nth(0)).toContainText("Gemini CLI")
  await search.fill("agy")
  await expect(rows).toHaveCount(0)
  await search.fill("cursor-agent")
  await expect(rows).toHaveCount(1)
  await search.fill("no agent is called this")
  await expect(rows).toHaveCount(0)
  await expect(host).toContainText('No coding agents match "no agent is called this".')
  await expect(search).not.toHaveAttribute("aria-activedescendant")
  await search.fill("")
  await expect(rows).toHaveCount(15)

  // The keyboard stays in the field, which names the row that the arrow keys light and Enter opens.
  const lit = async () => {
    const id = (await search.getAttribute("aria-activedescendant")) ?? ""
    await expect(host.locator("[data-active]")).toHaveAttribute("id", id)
    return id
  }
  await search.press("ArrowDown")
  const first = await lit()
  await search.press("ArrowDown")
  await expect(search).not.toHaveAttribute("aria-activedescendant", first)
  await lit()

  // Refresh detects past desktop's cache.
  await host.getByRole("button", { name: "Check this computer again" }).click()
  await expect
    .poll(async () => (await calls(page)).filter((call) => call.method === "detect").at(-1)?.input)
    .toEqual({
      refresh: true,
    })
})

test("a row that is still being checked says so", async ({ page }) => {
  await setup(page, { detectDelay: 60_000 })
  const host = await openHost(page)
  await expect(
    host.locator('[data-slot="host-row"][data-agent-id="claude-code"] [data-component="agent-status"]'),
  ).toHaveText("Checking")
})

// The new launcher's own list, on its second page. What an agent needs (commands, notes, terminal) stays in the dialog
// the tests around this one open from it.
test.describe("the new launcher's list", () => {
  test.use({ design: "new" })

  test("it names every coding agent with its status on this computer", async ({ page }) => {
    const fixture = await setup(page)
    await fixture.launcher.locator("[data-vector-host-locally-tile]").click()
    const rows = fixture.launcher.locator("[data-vxs-host]")
    await expect(rows).toHaveCount(15)
    await expect(fixture.launcher.getByText("Coding agents on this computer", { exact: true })).toBeVisible()
    await expect(fixture.launcher.locator('[data-vxs-host="antigravity"]')).toHaveCount(0)

    // Names as their vendors write them, each with its status.
    const agent = (name: string) => fixture.launcher.getByRole("radio", { name, exact: true })
    await expect(agent("Claude Code, Ready · your installed command line")).toBeVisible()
    await expect(agent("Cursor CLI, Sign in needed · opens in Vector’s terminal")).toBeVisible()
    await expect(agent("Codex, Not installed")).toBeVisible()
    await expect(agent("Kilo CLI, Not installed")).toBeVisible()
    await expect(agent("Kimi Code, Installed · opens in Vector’s terminal")).toBeVisible()
    // Detected by no fake: never shown as missing.
    await expect(agent("Junie, Unknown")).toBeVisible()
    await expect(agent("goose, Unknown")).toBeVisible()
    // One neutral icon for every agent: no vendor's logo is drawn.
    const icons = await rows.evaluateAll((all) => all.map((row) => row.querySelector("svg")?.outerHTML))
    expect(new Set(icons).size).toBe(1)
    await expect(rows.locator("img")).toHaveCount(0)

    // Search filters by name, vendor and command.
    const search = fixture.launcher.getByRole("searchbox", { name: "Search coding agents" })
    await search.fill("google")
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText("Gemini CLI")
    await search.fill("agy")
    await expect(rows).toHaveCount(0)
    await search.fill("cursor-agent")
    await expect(rows).toHaveCount(1)
    await search.fill("no agent is called this")
    await expect(rows).toHaveCount(0)
    await expect(fixture.launcher.getByText("No coding agents match", { exact: true })).toBeVisible()
    await search.fill("")
    await expect(rows).toHaveCount(15)

    // Refresh detects past desktop's cache.
    await fixture.launcher.getByRole("button", { name: "Check this computer again" }).click()
    await expect
      .poll(async () => (await calls(page)).filter((call) => call.method === "detect").at(-1)?.input)
      .toEqual({ refresh: true })
  })

  test("a row that is still being checked says so there too", async ({ page }) => {
    const fixture = await setup(page, { detectDelay: 60_000 })
    await fixture.launcher.locator("[data-vector-host-locally-tile]").click()
    await expect(fixture.launcher.getByRole("radio", { name: "Claude Code, Checking…", exact: true })).toBeVisible()
  })
})

test("a missing agent shows its official install command and runs nothing until asked", async ({ page }) => {
  const fixture = await setup(page)
  const host = await openHost(page)
  await host.getByRole("button", { name: /^Gemini CLI,/ }).click()
  const install = host.getByRole("region", { name: "Install" })
  await expect(install.locator('[data-slot="host-command"]')).toHaveText("npm install -g @google/gemini-cli")
  await expect(install.getByRole("link", { name: "github.com/google-gemini/gemini-cli" })).toHaveAttribute(
    "href",
    "https://github.com/google-gemini/gemini-cli",
  )
  await expect(host.getByRole("list", { name: "Billing and terms" })).toContainText(
    "Gemini Code Assist Standard or Enterprise licence. Otherwise it needs a Gemini API key.",
  )
  await install.getByRole("button", { name: "Homebrew" }).click()
  await expect(install.locator('[data-slot="host-command"]')).toHaveText("brew install gemini-cli")
  await install.getByRole("button", { name: "npm" }).click()
  if (shots) await host.screenshot({ path: `${shots}/launcher-install.png` })

  // Showing the command started nothing.
  await page.waitForTimeout(300)
  expect(fixture.ptys.filter((call) => call.method === "POST /pty")).toEqual([])

  await host.getByRole("button", { name: "Run in terminal", exact: true }).click()
  await expect.poll(() => fixture.ptys.filter((call) => call.method === "POST /pty").length).toBe(1)
  const created = fixture.ptys.find((call) => call.method === "POST /pty")!.body!
  expect(created).toMatchObject({
    title: "Install Gemini CLI",
    command: "/bin/sh",
    cwd: "/fixture/external-agent-setup",
  })
  expect(String((created.args as string[])[1])).toContain("npm install -g @google/gemini-cli")
  await expect(host.getByRole("region", { name: "Install Gemini CLI terminal" })).toBeVisible()
  await expect(host.locator('[data-component="terminal"]')).toBeVisible()

  // The installer finishes; Vector detects again past its cache and finds the agent.
  const before = (await calls(page)).filter((call) => call.method === "detect").length
  await page.evaluate(() => (window as unknown as { api: { install: (id: string) => void } }).api.install("gemini"))
  fixture.events.push({ directory, payload: { type: "pty.exited", properties: { id: ptyID, exitCode: 0 } } })
  await expect.poll(async () => (await calls(page)).filter((call) => call.method === "detect").length).toBe(before + 1)
  expect((await calls(page)).filter((call) => call.method === "detect").at(-1)?.input).toEqual({ refresh: true })
  await expect(host.locator('[data-slot="host-detail"] [data-component="agent-status"]')).toHaveText("Unknown")
  await expect(host.getByRole("button", { name: "Use Gemini CLI", exact: true })).toBeVisible()
})

test("a ready agent starts with the model chosen in Host locally", async ({ page }) => {
  const fixture = await setup(page)
  const host = await openHost(page)
  await host.getByRole("button", { name: /^Claude Code,/ }).click()
  await expect(host.getByRole("region", { name: "Start" })).toBeVisible()
  await expect(host).toContainText(
    "Runs your installed Claude Code in Vector's chat, in an isolated copy of the repository.",
  )
  const control = host.getByRole("button", { name: "Claude Code model: Agent default", exact: true })
  await control.click()
  // The catalog's models open in place, inside the dialog, with the agent's own default checked.
  const models = host.getByRole("radiogroup", { name: "Claude Code models" })
  await expect(models.getByRole("radio", { name: "Agent default" })).toBeChecked()
  const claude = ExternalAgent.find("claude-code")!
  await expect(models.getByRole("radio")).toHaveCount(
    1 + (claude.models.kind === "fixed" ? claude.models.models.length : 0),
  )
  if (shots) await host.screenshot({ path: `${shots}/launcher-ready.png` })
  await models.getByRole("radio", { name: /^Sonnet \(latest\)/ }).click()
  await expect(models).toHaveCount(0)
  await expect(host.getByRole("button", { name: "Claude Code model: Sonnet (latest)", exact: true })).toBeVisible()
  await expect(host.getByRole("textbox", { name: "Custom model ID" })).toBeVisible()

  // A custom id that could read as a flag is refused before anything runs.
  await host.getByRole("textbox", { name: "Custom model ID" }).fill("--yolo")
  await expect(host.getByRole("button", { name: "Use Claude Code", exact: true })).toBeDisabled()
  await host.getByRole("textbox", { name: "Custom model ID" }).fill("")

  await host.getByRole("button", { name: "Use Claude Code", exact: true }).click()
  await expect(host).toHaveCount(0)
  await expect(
    fixture.launcher
      .getByRole("button", { name: /^Host locally: Claude Code/ })
      .or(fixture.launcher.getByRole("radio", { name: /^Claude Code, Ready/, checked: true })),
  ).toBeVisible()
  await expect(
    fixture.launcher.getByRole("button", { name: "Claude Code model: Sonnet (latest)", exact: true }),
  ).toBeVisible()
  if (shots) await fixture.launcher.screenshot({ path: `${shots}/launcher-tile.png` })
  await instructAgent(fixture.launcher, "Tidy the search module.")
  await fixture.launcher.getByRole("button", { name: "Launch agent", exact: true }).click()
  await expect
    .poll(async () =>
      (await calls(page))
        .filter((call) => call.method === "create")
        .map((call) => {
          const input = call.input as { runtime?: string; runtimeModel?: string }
          return [input.runtime, input.runtimeModel]
        }),
    )
    .toEqual([["claude-code", "sonnet"]])
})

test("a signed-out agent signs in with its own command in Vector's terminal", async ({ page }) => {
  const fixture = await setup(page)
  const host = await openHost(page)
  await host.getByRole("button", { name: /^Cursor CLI,/ }).click()
  const signIn = host.getByRole("region", { name: "Sign in" })
  await expect(signIn.locator('[data-slot="host-command"]')).toHaveText("agent login")
  expect(fixture.ptys.filter((call) => call.method === "POST /pty")).toEqual([])
  await host.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect.poll(() => fixture.ptys.filter((call) => call.method === "POST /pty").length).toBe(1)
  expect(fixture.ptys.find((call) => call.method === "POST /pty")!.body).toMatchObject({
    title: "Sign in to Cursor CLI",
  })
  // Before the first run: what --force and --trust allow, and where.
  await expect(host.getByRole("list", { name: "Billing and terms" })).toContainText(
    "In Vector's chat, Cursor CLI runs with --force and --trust, which let it change files and run commands without asking.",
  )
})

test("desktop answers for each sign-in at the press, and one it refuses opens nothing", async ({ page }) => {
  const fixture = await setup(page)
  const refuse = (reason?: string) =>
    page.evaluate(
      (reason) => (window as unknown as { api: { refuseSignIn: (reason?: string) => void } }).api.refuseSignIn(reason),
      reason,
    )
  const host = await openHost(page)
  await host.getByRole("button", { name: /^Cursor CLI,/ }).click()
  const signIn = host.getByRole("button", { name: "Sign in", exact: true })
  await expect(signIn).toBeEnabled()
  // Zero data retention was turned on after this view read the command, and the window has not heard of it.
  const reason = "Cursor CLI does not start while zero data retention is on."
  await refuse(reason)
  await signIn.click()
  await expect(host.locator('[data-slot="host-hint"][data-tone="error"]')).toHaveText(reason)
  expect(fixture.ptys.filter((call) => call.method === "POST /pty")).toEqual([])

  await refuse()
  await signIn.click()
  await expect.poll(() => fixture.ptys.filter((call) => call.method === "POST /pty").length).toBe(1)
  await expect(host.locator('[data-slot="host-hint"][data-tone="error"]')).toHaveCount(0)
})

test("an agent's notes carry its vendor's trademark notice and the terms the user needs before the first run", async ({
  page,
}) => {
  await setup(page)
  const host = await openHost(page)
  const notes = host.getByRole("list", { name: "Billing and terms" })

  await host.getByRole("button", { name: /^Junie,/ }).click()
  await expect(notes).toContainText("Junie is a trademark of JetBrains s.r.o.")
  await expect(notes.getByRole("link", { name: "www.jetbrains.com" })).toHaveAttribute(
    "href",
    "https://www.jetbrains.com/",
  )
  if (shots) await host.screenshot({ path: `${shots}/launcher-trademark.png` })
  await host.getByRole("button", { name: "Back to coding agents" }).click()

  await host.getByRole("button", { name: /^goose,/ }).click()
  await expect(notes).toContainText("goose is a trademark of LF Projects, LLC.")
  await host.getByRole("button", { name: "Back to coding agents" }).click()

  await host.getByRole("button", { name: /^Muse Code,/ }).click()
  await expect(notes).toContainText("turn Contributor mode off before the first run")
  await host.getByRole("button", { name: "Back to coding agents" }).click()

  await host.getByRole("button", { name: /^pi,/ }).click()
  await expect(notes).toContainText("Anthropic's terms restrict Claude Pro/Max sign-in in third-party tools")
  await host.getByRole("button", { name: "Back to coding agents" }).click()

  await host.getByRole("button", { name: /^Qwen Code,/ }).click()
  await expect(notes).toContainText("Qwen Code isn't free")
  await expect(notes).toContainText("Alibaba limits Coding Plan and Token Plan keys to interactive use.")
  if (shots) await host.screenshot({ path: `${shots}/launcher-notes.png` })
})

test("a chat agent can start in the terminal instead, with the model chosen for it", async ({ page }) => {
  const fixture = await setup(page)
  const host = await openHost(page)
  await host.getByRole("button", { name: /^Claude Code,/ }).click()
  await expect(host.getByRole("list", { name: "Billing and terms" })).toContainText(
    "an ANTHROPIC_API_KEY set in your environment is used before your subscription",
  )
  if (shots) await host.screenshot({ path: `${shots}/launcher-detail.png` })
  await host.getByRole("button", { name: "Claude Code model: Agent default", exact: true }).click()
  await host
    .getByRole("radiogroup", { name: "Claude Code models" })
    .getByRole("radio", { name: /^Sonnet \(latest\)/ })
    .click()
  await host.getByRole("button", { name: "Start in terminal", exact: true }).click()
  await expect
    .poll(async () => (await calls(page)).filter((call) => call.method === "launchTerminal").map((call) => call.input))
    .toEqual([{ id: "claude-code", projectPath: directory, model: "sonnet" }])
  await expect.poll(() => fixture.ptys.filter((call) => call.method === "POST /pty").length).toBe(1)
  expect(fixture.ptys.find((call) => call.method === "POST /pty")!.body).toMatchObject({ title: "Claude Code" })
  await expect(host).toHaveCount(0)
  // Nothing was set to run in Vector's chat.
  expect((await calls(page)).filter((call) => call.method === "create")).toEqual([])
})

test("a terminal agent starts in the session's terminal, in its isolated copy", async ({ page }) => {
  const fixture = await setup(page)
  const host = await openHost(page)
  await host.getByRole("button", { name: /^Kimi Code,/ }).click()
  await expect(host).toContainText("Runs your installed Kimi Code in Vector's terminal")
  await expect(host).toContainText("Choose the model inside Kimi Code.")
  // A terminal agent has one way to start.
  await expect(host.getByRole("button", { name: "Start in terminal", exact: true })).toHaveCount(0)
  await host.getByRole("button", { name: "Start Kimi Code", exact: true }).click()
  await expect
    .poll(async () => (await calls(page)).filter((call) => call.method === "launchTerminal").map((call) => call.input))
    .toEqual([{ id: "kimi", projectPath: directory, model: undefined }])
  await expect.poll(() => fixture.ptys.filter((call) => call.method === "POST /pty").length).toBe(1)
  expect(fixture.ptys.find((call) => call.method === "POST /pty")!.body).toMatchObject({
    title: "Kimi Code",
    cwd: `${directory}-isolated`,
  })
  await expect(host).toHaveCount(0)
  await expect(page.locator("#terminal-panel")).toHaveAttribute("aria-hidden", "false")
})

const zdrStatus = (enabled: boolean) => ({
  status: 200,
  body: {
    enabled,
    web: false,
    attested: [],
    forced: false,
    locked: false,
    held: [],
    problems: [],
    unreadable: [],
    legacy: [],
    review: { privacy: "standard", attested: [] },
    models: [],
  },
})

test("zero data retention shows the user's own agents as off, with why, and starts none of them", async ({ page }) => {
  const fixture = await setup(page, { zdr: () => zdrStatus(true) })
  const off = fixture.launcher.locator('[data-component="zdr-off"]')
  await expect(off).toContainText("Off with zero data retention")
  await off.getByRole("button", { name: "Why" }).click()
  await expect(off).toContainText("They would send your prompt and files to their own providers")

  const refusal = "Coding agents from Host locally do not start while zero data retention is on."
  const host = await openHost(page)
  await expect(host.locator('[data-slot="host-notice"]')).toContainText(refusal)
  // A chat agent, and one that opens in the terminal.
  await host.getByRole("button", { name: /^Claude Code,/ }).click()
  await expect(host.locator("[data-host-refusal]")).toContainText(refusal)
  await expect(host.getByRole("button", { name: "Use Claude Code", exact: true })).toBeDisabled()
  await expect(host.getByRole("button", { name: "Start in terminal", exact: true })).toBeDisabled()
  await host.getByRole("button", { name: "Back to coding agents" }).click()
  await host.getByRole("button", { name: /^Kimi Code,/ }).click()
  await expect(host.locator("[data-host-refusal]")).toContainText(refusal)
  await expect(host.getByRole("button", { name: "Start Kimi Code", exact: true })).toBeDisabled()
  expect((await calls(page)).filter((call) => ["create", "launchTerminal"].includes(call.method))).toEqual([])
  expect(fixture.ptys.filter((call) => call.method === "POST /pty")).toEqual([])
})

for (const [name, enabled, reason] of [
  ["a conversation that began under zero data retention", false, LAUNCH_OFF_IN_ZDR.started],
  ["any conversation while zero data retention is on", true, LAUNCH_OFF_IN_ZDR.on],
] as const)
  test(`the launcher of ${name} says before a start that nothing starts there`, async ({ page }) => {
    const { launcher } = await setup(page, { zdr: () => zdrStatus(enabled), began: !enabled, connected: true })
    const box = page.getByRole("dialog", { name: /^(New isolated agent|Coordinate agents)$/ })
    await instructAgent(launcher, "Fix the focus order.")
    await expect(box.getByText(reason)).toBeInViewport({ ratio: 1 })
    await expect(box.getByRole("button", { name: "Launch agent" })).toBeDisabled()
    await box.getByText("Coordinated run", { exact: true }).click()
    await expect(box.getByText(reason)).toBeInViewport({ ratio: 1 })
    await expect(box.getByRole("button", { name: "Start coordinated run" })).toBeDisabled()
    expect((await calls(page)).filter((call) => call.method === "create")).toEqual([])
  })

test("the user's own agents are off in a conversation that began under zero data retention", async ({ page }) => {
  await setup(page, { zdr: () => zdrStatus(false), began: true })
  const host = await openHost(page)
  await expect(host.locator('[data-slot="host-notice"]')).toContainText(HOST_LOCALLY_ZDR.started)
  await host.getByRole("button", { name: /^Claude Code,/ }).click()
  await expect(host.getByRole("button", { name: "Use Claude Code", exact: true })).toBeDisabled()
  await expect(host.getByRole("button", { name: "Start in terminal", exact: true })).toBeDisabled()
})

test("agents stay off while zero data retention cannot be read, and come back once it reads as off", async ({
  page,
}) => {
  const engine: { reply: ReturnType<NonNullable<SetupOptions["zdr"]>> } = {
    reply: { status: 500, body: { name: "UnknownError", data: { message: "fixture" } } },
  }
  const fixture = await setup(page, { zdr: () => engine.reply })
  const off = fixture.launcher.locator('[data-component="zdr-off"]')
  await off.getByRole("button", { name: "Why" }).click()
  await expect(off).toContainText("until Vector can read whether zero data retention is on")

  // Opening the launcher again reads it again.
  engine.reply = zdrStatus(false)
  await page.keyboard.press("Escape")
  await expect(fixture.launcher).toHaveCount(0)
  await openLauncher(page)
  await expect(off).toHaveCount(0)
  const host = await openHost(page)
  await expect(host.locator('[data-slot="host-notice"]')).toHaveCount(0)
  await host.getByRole("button", { name: /^Claude Code,/ }).click()
  await expect(host.getByRole("button", { name: "Use Claude Code", exact: true })).toBeEnabled()
})
