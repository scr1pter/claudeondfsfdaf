import { spawn } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { Locator, Page } from "@playwright/test"
import { modelPicker, signature } from "../../utils/app"
import { expect, harness, messagesOf, restartEngine, test, textOf, type Hit } from "../helpers"

// Group support for the agents-b specs (features 33 to 39): reads of the engine's HTTP API and of the requests the
// scripted model received, and the desktop stand-in (desktop/sidecar.ts) the desktop-only features run against.

/** A JSON route of the engine, as the app reads it. */
export async function engineJSON<T>(route: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${harness().engine}${route}`, init)
  if (!response.ok) throw new Error(`${init?.method ?? "GET"} ${route}: ${response.status} ${await response.text()}`)
  return (await response.json()) as T
}

/**
 * Restarts the engine so the scripted model answers several requests at once, with `config` merged in. The model server
 * listens on 127.0.0.1, which the engine treats as a model server on this computer and sends one request at a time; a
 * workflow's or a race's agents run side by side. Call it before the page opens and restore the engine in afterAll.
 */
export function concurrentEngine(config: Record<string, unknown> = {}, env: Record<string, string> = {}) {
  return restartEngine({ config: { provider: { scripted: { options: { concurrency: 8 } } }, ...config }, env })
}

export async function openSessionID(page: Page) {
  await expect(page).toHaveURL(/\/session\/ses_[^/?#]+/)
  return new URL(page.url()).pathname.match(/\/session\/(ses_[^/?#]+)/)![1]
}

export type EngineMessage = {
  info: { id: string; role: string; agent?: string; sessionID: string }
  parts: { type: string; tool?: string; text?: string; state?: { status?: string; output?: string; error?: string } }[]
}

export function sessionMessages(id: string) {
  return engineJSON<EngineMessage[]>(`/session/${id}/message`)
}

/** The names of the tools a request offered. */
export function toolNames(hit: Hit) {
  const tools = Array.isArray(hit.body.tools) ? hit.body.tools : []
  return tools.flatMap((tool: { function?: { name?: unknown } }) =>
    typeof tool?.function?.name === "string" ? [tool.function.name] : [],
  )
}

/** Every message text of a request joined, the system prompt and tool results included. */
export function allText(hit: Hit) {
  return messagesOf(hit.body)
    .map((message) => textOf(message))
    .join("\n")
}

/** The global config file the engine writes when Settings saves, parsed, or {} when there is none yet. */
export function globalConfig(): Record<string, unknown> {
  const folder = path.join(harness().root, "xdg/config/vector")
  const file = ["vector.jsonc", "vector.json", "config.json"]
    .map((name) => path.join(folder, name))
    .find((candidate) => existsSync(candidate))
  if (!file) return {}
  return JSON.parse(readFileSync(file, "utf8").replace(/^\s*\/\/.*$/gm, ""))
}

/**
 * Puts the run's scripted provider in the engine's global config file too, as a user's own config file holds their
 * providers. The harness gives the engine its provider in VECTOR_CONFIG_CONTENT, which only the classic session engine
 * reads; the V2 session engine, which runs Automations, reads config files only. Call it before the page or the
 * stand-in opens the test's project. The harness gives the next spec file an engine with the run's own config again.
 */
export function shareScriptedProvider() {
  const file = path.join(harness().root, "xdg/config/vector/vector.json")
  const current = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}
  const provider = {
    scripted: {
      name: "Scripted",
      id: "scripted",
      env: [],
      npm: "@ai-sdk/openai-compatible",
      models: {
        "test-model": {
          id: "test-model",
          name: "Test Model",
          attachment: false,
          reasoning: false,
          temperature: false,
          tool_call: true,
          release_date: "2025-01-01",
          limit: { context: 100_000, output: 10_000 },
          cost: { input: 0, output: 0 },
          options: {},
        },
      },
      options: { apiKey: "acceptance", baseURL: `${harness().model}/v1` },
    },
  }
  writeFileSync(file, JSON.stringify({ ...current, provider }, null, 2))
}

/** Opens the Background tasks pane from the session header's Tasks button, when it is not open yet. */
export async function openTasks(page: Page) {
  const panel = page.getByRole("complementary", { name: "Background tasks", exact: true })
  if (!(await panel.isVisible())) await page.locator("[data-vector-bg-tasks-launch]").first().click()
  await expect(panel).toBeVisible()
  return panel
}

/** A card in the Background tasks pane, by its title. */
export function card(panel: Locator, title: string | RegExp) {
  return panel.getByRole("article", { name: title })
}

/** A unique word for this test run, so a prompt's text matches only the replies queued for it. */
export function token(name: string) {
  return `${name}-${Date.now().toString(36)}`
}

const DESKTOP = fileURLToPath(new URL("./desktop", import.meta.url))

export type Desktop = Awaited<ReturnType<typeof startDesktop>>

/**
 * Starts the desktop stand-in: the desktop app's real scheduler, tray and coding-agent detection, outside Electron,
 * talking to the run's engine. Its state (the scheduler's store, the spend ledger, the fake coding-agent CLIs' log)
 * lives in `state`, inside the run's temporary folder, so a stand-in started again on the same folder is the desktop
 * app reopened. Only the fake `claude` and `codex` from desktop/bin, and the system's own tools, are on its PATH.
 */
export async function startDesktop(state: string) {
  mkdirSync(state, { recursive: true })
  const root = harness().root
  const dead = "http://127.0.0.1:9"
  const child = spawn(
    bun(),
    ["--no-install", `--preload=${path.join(DESKTOP, "electron.ts")}`, path.join(DESKTOP, "sidecar.ts"), harness().engine],
    {
      cwd: path.join(root, "home"),
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        HOME: path.join(root, "home"),
        XDG_CONFIG_HOME: path.join(root, "xdg/config"),
        XDG_DATA_HOME: path.join(root, "xdg/data"),
        XDG_STATE_HOME: path.join(root, "xdg/state"),
        XDG_CACHE_HOME: path.join(root, "xdg/cache"),
        TMPDIR: path.join(root, "tmp"),
        PATH: `${path.join(DESKTOP, "bin")}:/usr/bin:/bin`,
        // The login-shell probe finds nothing, so no PATH from this computer's profile can put a real coding agent
        // ahead of the fakes.
        SHELL: "/bin/false",
        LANG: "C.UTF-8",
        NO_COLOR: "1",
        HTTP_PROXY: dead,
        HTTPS_PROXY: dead,
        ALL_PROXY: dead,
        http_proxy: dead,
        https_proxy: dead,
        all_proxy: dead,
        NO_PROXY: "127.0.0.1,localhost",
        no_proxy: "127.0.0.1,localhost",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CEILING_DIRECTORIES: root,
        AGENTS_B_DESKTOP_STATE: state,
        // The published app: a dev build and Vector Beta say their own names in the tray.
        VECTOR_CHANNEL: "prod",
        // The scheduler reads wall-clock times in the same zone as the spec that computes them.
        ...(process.env.TZ ? { TZ: process.env.TZ } : {}),
      },
    },
  )
  const output = { text: "" }
  child.stdout.on("data", (chunk: Buffer) => (output.text += chunk.toString()))
  child.stderr.on("data", (chunk: Buffer) => (output.text += chunk.toString()))
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()))
  await expect
    .poll(() => /\{"port":\d+\}/.test(output.text) || child.exitCode !== null, {
      message: "the desktop stand-in did not start",
      timeout: 60_000,
    })
    .toBe(true)
  const port = output.text.match(/\{"port":(\d+)\}/)?.[1]
  if (!port) throw new Error(`The desktop stand-in exited:\n${output.text}`)
  const url = `http://127.0.0.1:${port}`
  const call = async <T = unknown>(route: string, body: Record<string, unknown> = {}): Promise<T> => {
    const response = await fetch(`${url}${route}`, { method: "POST", body: JSON.stringify(body) })
    const answer = (await response.json()) as { value?: T; error?: string }
    if (!response.ok) throw new Error(`desktop ${route}: ${answer.error}`)
    return answer.value as T
  }
  return {
    url,
    state,
    call,
    output: () => output.text,
    /** The fake coding-agent CLIs' calls, oldest first: who was called, in which folder, with which arguments. */
    cliCalls: () =>
      existsSync(path.join(state, "cli.log"))
        ? readFileSync(path.join(state, "cli.log"), "utf8")
            .split("--- ")
            .filter(Boolean)
            .map((entry) => {
              const lines = entry.trimEnd().split("\n")
              const head = lines[0].match(/^(\S+) cwd=(.*)$/)
              return {
                cli: head?.[1] ?? "",
                cwd: head?.[2] ?? "",
                // An argument that spans lines, such as a prompt, goes on until the next "arg: ".
                args: lines
                  .slice(1)
                  .reduce<string[]>(
                    (args, line) =>
                      line.startsWith("arg: ")
                        ? [...args, line.slice(5)]
                        : [...args.slice(0, -1), `${args.at(-1) ?? ""}\n${line}`],
                    [],
                  ),
              }
            })
        : [],
    /** Stops it as quitting the desktop app does, with everything it started; a second stop does nothing. */
    stop: async () => {
      // Its process group, which also holds the coding-agent CLIs it ran. A stand-in that already exited, or a group
      // already gone, has nothing left to stop.
      if (child.exitCode === null && child.signalCode === null && child.pid)
        await Promise.resolve(-child.pid)
          .then((group) => process.kill(group, "SIGTERM"))
          .catch(() => undefined)
      await exited
    },
  }
}

// Bun from the PATH this run was started with: the stand-in's own PATH holds only the fakes and the system's tools.
function bun() {
  const found = (process.env.PATH ?? "")
    .split(":")
    .map((directory) => path.join(directory, "bun"))
    .find((file) => existsSync(file))
  if (!found) throw new Error("bun is not on PATH")
  return found
}

/** What the page's bridge to the stand-in keeps: whether the desktop is quitting, and how many calls are unanswered. */
type Bridge = { quitting: boolean; open: number }

/**
 * Gives the page the desktop preload's window.api for the parts the stand-in serves (`scheduledAgents`,
 * `externalAgents`, `parallelWorkspaces`), forwarded to it. Only the app modules named in
 * `modules` see it: anywhere else window.api stays absent, as in the browser build, so the many desktop-only paths this
 * stand-in does not serve (dictation, the store, cloud) keep their browser behaviour instead of calling methods that
 * are not there. A module is matched by its source path in the stack of the code reading window.api.
 */
export async function bridgeDesktop(page: Page, desktop: Pick<Desktop, "url">, modules: string[]) {
  await page.addInitScript(
    (input: { url: string; modules: string[] }) => {
      const bridge: Bridge = { quitting: false, open: 0 }
      Object.defineProperty(window, "agentsBDesktop", { configurable: true, value: bridge })
      const call = async (route: string, args: unknown[]) => {
        // A call made while the desktop quits is never answered, as an IPC call to a quitting app is not.
        if (bridge.quitting) return new Promise(() => undefined)
        // Electron's IPC keeps an omitted argument undefined, where JSON would send null: trailing ones are left out.
        const sent = args.slice(0, args.findLastIndex((arg) => arg !== undefined) + 1)
        bridge.open += 1
        const response = await fetch(`${input.url}${route}`, { method: "POST", body: JSON.stringify({ args: sent }) })
          .finally(() => (bridge.open -= 1))
        const answer = await response.json()
        if (!response.ok) throw new Error(answer.error)
        return answer.value
      }
      const forward = (prefix: string, names: string[]) =>
        Object.fromEntries(names.map((name) => [name, (...args: unknown[]) => call(`${prefix}/${name}`, args)]))
      const api = {
        scheduledAgents: forward("/scheduled", ["list", "create", "cancel", "setPaused", "remove"]),
        externalAgents: forward("/external", ["detect", "models", "commands"]),
        parallelWorkspaces: forward("/parallel", [
          "list",
          "create",
          "refresh",
          "run",
          "followUp",
          "setRuntimeModel",
          "stop",
          "discard",
          "remove",
          "mainDiff",
        ]),
      }
      Object.defineProperty(window, "api", {
        configurable: true,
        get() {
          const stack = new Error().stack ?? ""
          return input.modules.some((module) => stack.includes(module)) ? api : undefined
        },
      })
    },
    { url: desktop.url, modules },
  )
}

/**
 * The harness's test, with the desktop stand-in at hand: `desktop.start()` starts it (again, after a stop, on the same
 * state, as reopening the desktop app does), and every stand-in a test started is stopped when the test ends.
 */
export const desktopTest = test.extend<{ desktop: { state: string; start: () => Promise<Desktop> } }>({
  // Takes `page` to be torn down before it. The page still polls the stand-in when the test ends, and the stand-in
  // going away under it is not an error of the app's: the page's calls are first left unanswered, as a quitting desktop
  // app leaves its IPC calls, and the stand-in stops once the calls already sent have their answers.
  desktop: async ({ page }, use, testInfo) => {
    // One folder per test, repeat and retry: a stand-in started again within a test reopens the same desktop app.
    const state = path.join(harness().root, "agents-b-desktop", `${testInfo.testId}-${testInfo.repeatEachIndex}-${testInfo.retry}`)
    const started: Desktop[] = []
    await use({
      state,
      start: async () => {
        const desktop = await startDesktop(state)
        started.push(desktop)
        return desktop
      },
    })
    if (started.length) {
      await page.evaluate(() => {
        const bridge = (window as unknown as { agentsBDesktop?: Bridge }).agentsBDesktop
        if (bridge) bridge.quitting = true
      })
      await page.waitForFunction(() => !(window as unknown as { agentsBDesktop?: Bridge }).agentsBDesktop?.open)
    }
    await Promise.all(started.map((desktop) => desktop.stop()))
    // What the stand-in printed, and every call the fake coding-agent CLIs got, kept with the test's results.
    started.forEach((desktop, index) => writeFileSync(testInfo.outputPath(`desktop-${index}.log`), desktop.output()))
    if (existsSync(path.join(state, "cli.log"))) copyFileSync(path.join(state, "cli.log"), testInfo.outputPath("cli.log"))
  },
})

/** Picks a model in the composer's model picker, which is what makes it the model unattended runs use. */
export async function chooseModel(page: Page, name = "Test Model") {
  await page.locator('[data-action="prompt-model"]').filter({ visible: true }).first().click()
  const picker = modelPicker(page)
  await expect(picker).toBeVisible()
  await picker.locator("[data-option-key]", { hasText: name }).first().click()
  await expect(picker).toBeHidden()
}

/** Automations: a dialog opened from Home in the old design, a screen opened from the sidebar in the new one. */
export async function openAutomations(page: Page) {
  const home = page.locator('[data-action="home-open-automations"]')
  await expect(home.or(automationsRow(page))).toBeVisible()
  const screen = (await signature(page))
    ? page.locator('[data-vxs-auto="root"]')
    : page.getByRole("dialog", { name: "Automations" })
  await home.or(automationsRow(page)).click()
  await expect(screen).toBeVisible()
  return screen
}

/** The new design's Automations row in the sidebar, which also says when the next one runs. */
export function automationsRow(page: Page) {
  return page.locator('[data-vxs-part="sidebar-verbs"]').getByRole("button", { name: /^Automations/ })
}

/**
 * The app's module that reads window.api.scheduledAgents, for `bridgeDesktop`: Home, the new design's screen and the
 * list both share go through it.
 */
export const SCHEDULER = ["/src/features/scheduled/automations-api.ts"]

/** The app's modules that read the desktop's workspaces and coding agents, in either design, for `bridgeDesktop`. */
export const LAUNCHER = [
  "/src/pages/layout-new.tsx",
  "/src/features/agents/",
  "/src/signature/screens/workflows/runs/",
]

/** The launcher's Host locally tile once it found the fake Claude Code and Codex, the only two installed and signed in. */
export function hostTile(launcher: Locator) {
  return launcher
    .getByRole("button", { name: /^Host locally: 2 of \d+ ready to start$/ })
    .or(
      launcher.getByRole("radio", { name: /^Host locally/ }).and(launcher.getByTitle(/^2 of \d+ ready to start$/)),
    )
}

/** The next time the clock reads `hour`:00 here, after `from`. */
export function nextAt(hour: number, from = new Date()) {
  const next = new Date(from)
  next.setHours(hour, 0, 0, 0)
  if (next <= from) next.setDate(next.getDate() + 1)
  return next
}
