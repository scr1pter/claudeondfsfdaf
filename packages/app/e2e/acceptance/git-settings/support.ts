import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process"
import { mkdir } from "node:fs/promises"
import net from "node:net"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { Locator, Page, Request } from "@playwright/test"
import { expect, harness } from "../helpers"

// Steps the git-settings specs share: Settings rows by title, the engine's own HTTP API, git in a test project, the
// prompt bodies the composer sends, and a second `vector serve` of the specs' own for Environment & servers.

export const engineDir = fileURLToPath(new URL("../../../../engine", import.meta.url))

/** A Settings row by its exact title. */
export function settingsRow(scope: Locator, title: string) {
  return scope
    .locator(".settings-v2-row-modern")
    .filter({ has: scope.page().locator(".settings-v2-row-title", { hasText: new RegExp(`^${escape(title)}$`) }) })
}

/** A Settings switch row's switch, by the row's title. */
export function settingsSwitch(scope: Locator, title: string) {
  return settingsRow(scope, title).getByRole("switch")
}

/** Turns a Settings switch row on or off the way a user clicks its switch, and checks it moved. */
export async function setSwitch(scope: Locator, title: string, on: boolean) {
  const row = settingsRow(scope, title)
  await expect(row).toBeVisible()
  const input = row.getByRole("switch")
  if ((await input.isChecked()) !== on) await row.locator('[data-slot="switch-control"]').click()
  if (on) await expect(input).toBeChecked()
  else await expect(input).not.toBeChecked()
}

/** Picks an option in a Settings select row: opens its list, clicks the option, checks the row shows it. */
export async function pickOption(scope: Locator, title: string, option: string) {
  const row = settingsRow(scope, title)
  await row.getByRole("button").click()
  const item = scope.page().getByRole("option", { name: option, exact: true })
  await expect(item, `the "${title}" list shows "${option}"`).toBeVisible()
  await item.click()
  await expect(row.getByRole("button")).toContainText(option)
}

/** The value a Settings select row shows. */
export function selectValue(scope: Locator, title: string) {
  return settingsRow(scope, title).locator('[data-slot="select-v2-value"]')
}

/** GETs an engine route and returns its JSON. A route of one folder names it with `directory`. */
export async function engineJSON<T = unknown>(route: string, directory?: string, base = harness().engine): Promise<T> {
  const url = new URL(route, base)
  if (directory) url.searchParams.set("directory", directory)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`engine GET ${route}: ${response.status} ${await response.text()}`)
  return response.json() as Promise<T>
}

/** Sends a request to an engine route with a JSON body and returns its JSON. */
export async function engineSend<T = unknown>(method: string, route: string, body: unknown, directory?: string) {
  const url = new URL(route, harness().engine)
  if (directory) url.searchParams.set("directory", directory)
  const response = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`engine ${method} ${route}: ${response.status} ${await response.text()}`)
  return response.json() as Promise<T>
}

/** Runs git in a test project with the run's own HOME, so no git config from the computer applies. */
export function git(project: string, ...args: string[]) {
  const env = { PATH: process.env.PATH ?? "", HOME: path.join(harness().root, "home"), GIT_CONFIG_NOSYSTEM: "1" }
  return execFileSync("git", ["-c", "user.name=Acceptance", "-c", "user.email=acceptance@example.invalid", ...args], {
    cwd: project,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim()
}

/** The session the page shows, from its route. */
export async function openSessionID(page: Page) {
  await expect(page).toHaveURL(/\/session\/ses_[A-Za-z0-9]+/)
  return new URL(page.url()).pathname.match(/\/session\/(ses_[A-Za-z0-9]+)/)![1]
}

/** Follows the composer's prompt requests to the engine, for the fields it sends with each prompt. */
export function promptBodies(page: Page) {
  const bodies: Record<string, unknown>[] = []
  page.on("request", (request: Request) => {
    if (request.method() !== "POST" || !request.url().startsWith(harness().engine)) return
    if (!/\/session\/[^/]+\/prompt_async/.test(request.url())) return
    bodies.push(request.postDataJSON())
  })
  return bodies
}

/** A notice the app shows, by its title (the app renders either toast style). */
export function toast(page: Page, title: string | RegExp) {
  return page.locator('[data-component="toast"], [data-component="toast-v2"]').filter({ hasText: title }).first()
}

/** The page's localStorage entry for the app's settings (context/settings.tsx persists them as settings.v3). */
export async function savedSettings(page: Page) {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find((name) => name.endsWith("settings.v3"))
    return key ? JSON.parse(localStorage.getItem(key) ?? "null") : null
  })
}

/** A free loopback port. */
export async function freePort() {
  const server = net.createServer()
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const port = (server.address() as net.AddressInfo).port
  await new Promise((resolve) => server.close(resolve))
  return port
}

// The engine's config as the harness gives it (global-setup.ts engineConfig), so a second engine sees the same model.
function engineConfig() {
  return {
    model: "scripted/test-model",
    small_model: "scripted/test-model",
    provider: {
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
    },
  }
}

/**
 * The run's isolated environment for a process of the specs' own, as global-setup.ts gives the engine: no key or token
 * from the shell, its own HOME and XDG folders under `root`, a dead proxy for anything not on loopback, and the mark that
 * lets the harness stop it.
 */
export function isolatedEnv(root: string, name: string): Record<string, string> {
  const dead = "http://127.0.0.1:9"
  return {
    PATH: process.env.PATH ?? "",
    LANG: "C.UTF-8",
    NO_COLOR: "1",
    HOME: path.join(root, "home"),
    XDG_CONFIG_HOME: path.join(root, "xdg/config"),
    XDG_DATA_HOME: path.join(root, "xdg/data"),
    XDG_STATE_HOME: path.join(root, "xdg/state"),
    XDG_CACHE_HOME: path.join(root, "xdg/cache"),
    TMPDIR: path.join(harness().root, "tmp"),
    HTTP_PROXY: dead,
    HTTPS_PROXY: dead,
    ALL_PROXY: dead,
    http_proxy: dead,
    https_proxy: dead,
    all_proxy: dead,
    NO_PROXY: "127.0.0.1,localhost",
    no_proxy: "127.0.0.1,localhost",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CEILING_DIRECTORIES: harness().root,
    VECTOR_CONFIG_CONTENT: JSON.stringify(engineConfig()),
    VECTOR_DISABLE_MODELS_FETCH: "true",
    VECTOR_MODELS_PATH: path.join(harness().root, "models-api.json"),
    VECTOR_DISABLE_AUTOUPDATE: "true",
    VECTOR_DISABLE_LSP_DOWNLOAD: "true",
    VECTOR_BRAIN_EMBED: "off",
    VECTOR_ACCEPTANCE_PROCESS: `${harness().root}#${name}`,
  }
}

// The engine's bunfig.toml preloads, resolved from its folder, as global-setup.ts passes them to the engine.
function preloads(env: Record<string, string>) {
  const script = `
    const dir = process.argv.at(-1)
    const config = Bun.TOML.parse(await Bun.file(dir + "/bunfig.toml").text())
    console.log([config.preload ?? []].flat().map((name) => Bun.resolveSync(name, dir)).join("\\n"))
  `
  const result = spawnSync("bun", ["--no-install", "-e", script, engineDir], {
    cwd: env.HOME,
    env,
    encoding: "utf8",
  })
  if (result.status !== 0) throw new Error(`Could not resolve the engine's preloads: ${result.stderr}`)
  return result.stdout.split("\n").filter(Boolean)
}

export type SecondEngine = { url: string; root: string; home: string; child: ChildProcess; log: () => string }

/**
 * A second `vector serve` with a HOME and data folder of its own under the run's temporary folder, on a free loopback
 * port, as a person would run one on another computer. Bun directly: the run already holds the agents' serial lock.
 */
export async function startSecondEngine(name: string): Promise<SecondEngine> {
  const root = path.join(harness().root, name)
  const env = isolatedEnv(root, name)
  await Promise.all(
    [env.HOME, env.XDG_CONFIG_HOME, env.XDG_DATA_HOME, env.XDG_STATE_HOME, env.XDG_CACHE_HOME].map((dir) =>
      mkdir(dir, { recursive: true }),
    ),
  )
  const port = await freePort()
  const child = spawn(
    "bun",
    [
      "--no-install",
      ...preloads(env).map((file) => `--preload=${file}`),
      "run",
      "--conditions=browser",
      path.join(engineDir, "src/index.ts"),
      "serve",
      "--port",
      String(port),
      "--hostname",
      "127.0.0.1",
    ],
    { cwd: env.HOME, env, stdio: ["ignore", "pipe", "pipe"], detached: true },
  )
  const out = { text: "" }
  const keep = (chunk: Buffer) => {
    out.text = (out.text + chunk.toString()).slice(-20_000)
  }
  child.stdout?.on("data", keep)
  child.stderr?.on("data", keep)
  const url = `http://127.0.0.1:${port}`
  await expect
    .poll(
      async () => {
        if (child.exitCode !== null) throw new Error(`The second engine exited: ${out.text}`)
        // A request that reaches a server still starting can go unanswered; each try gives up after two seconds.
        return fetch(`${url}/global/health`, { signal: AbortSignal.timeout(2_000) })
          .then((response) => response.ok)
          .catch(() => false)
      },
      { timeout: 90_000, intervals: [250] },
    )
    .toBe(true)
  return { url, root, home: env.HOME, child, log: () => out.text }
}

/** Stops a second engine and whatever it started in its process group. */
export async function stopSecondEngine(engine: SecondEngine | undefined) {
  if (!engine || engine.child.exitCode !== null || engine.child.pid === undefined) return
  const closed = new Promise((resolve) => engine.child.once("close", resolve))
  try {
    process.kill(-engine.child.pid, "SIGTERM")
  } catch {
    return
  }
  const timer = setTimeout(() => {
    try {
      process.kill(-engine.child.pid!, "SIGKILL")
    } catch {}
  }, 5_000)
  await closed
  clearTimeout(timer)
}

function escape(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
