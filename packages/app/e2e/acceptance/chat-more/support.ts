import { spawn, spawnSync } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { crc32, deflateSync } from "node:zlib"
import type { Locator, Page } from "@playwright/test"
import { signature } from "../../utils/app"
import { composer, expect, harness } from "../helpers"

// Steps the chat-more specs share: the open session's ID, the engine's own HTTP API, the trust dialog, and the vector
// CLI run against the run's temporary HOME, as a user's terminal would run it next to the app.

const engineDir = fileURLToPath(new URL("../../../../engine", import.meta.url))

/** The session the page shows, from its route: /<directory>/session/<id>. */
export async function openSessionID(page: Page) {
  await expect(page).toHaveURL(/\/session\/ses_[A-Za-z0-9]+/)
  return new URL(page.url()).pathname.match(/\/session\/(ses_[A-Za-z0-9]+)/)![1]
}

/** GETs an engine route and returns its JSON. A route of one folder names it with `directory`. */
export async function engineJSON<T = unknown>(route: string, directory?: string): Promise<T> {
  const url = new URL(route, harness().engine)
  if (directory) url.searchParams.set("directory", directory)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`engine GET ${route}: ${response.status} ${await response.text()}`)
  return response.json() as Promise<T>
}

export type EnginePart = {
  id: string
  type: string
  text?: string
  synthetic?: boolean
  tool?: string
  mime?: string
  filename?: string
  url?: string
  metadata?: Record<string, unknown>
  state?: { status: string; input?: Record<string, unknown>; output?: string; error?: string }
}
export type EngineMessage = { info: { id: string; role: string; agent?: string }; parts: EnginePart[] }

export function sessionMessages(sessionID: string) {
  return engineJSON<EngineMessage[]>(`/session/${sessionID}/message`)
}

/**
 * Answers the repository trust dialog whenever the app shows it, as it does over the session view of a project with
 * settings of its own: it covers the page, so the next step that needs the page answers it first. `answered()` waits
 * until it was shown and answered, once.
 */
export async function answerTrustWhenAsked(page: Page, answer: "trust" | "not now") {
  const dialog = page.getByRole("dialog", { name: "Trust this repository?" })
  const seen = { count: 0 }
  await page.addLocatorHandler(dialog, async () => {
    await dialog
      .getByRole("button", { name: answer === "trust" ? "Trust this repository" : "Not now", exact: true })
      .click()
    seen.count += 1
  })
  return {
    async answered() {
      await expect.poll(async () => seen.count > 0 || (await dialog.isVisible())).toBe(true)
      await expect(composer(page)).toBeVisible()
      expect(seen.count).toBe(1)
    },
  }
}

/** Writes files into a project, creating their folders. */
export async function writeFiles(project: string, files: Record<string, string | Buffer>) {
  await Promise.all(
    Object.entries(files).map(async ([name, content]) => {
      const file = path.join(project, name)
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, content)
    }),
  )
}

// The engine's config as the harness gives it (global-setup.ts engineConfig), so the CLI sees the same provider.
function cliConfig() {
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

// The run's own isolated environment, as global-setup.ts gives the engine: no key or token from the shell, the
// temporary HOME and XDG folders, and a dead proxy for anything not on loopback. The mark lets the harness stop it.
function cliEnv() {
  const root = harness().root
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
    TMPDIR: path.join(root, "tmp"),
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
    VECTOR_CONFIG_CONTENT: JSON.stringify(cliConfig()),
    VECTOR_DISABLE_MODELS_FETCH: "true",
    VECTOR_MODELS_PATH: path.join(root, "models-api.json"),
    VECTOR_DISABLE_AUTOUPDATE: "true",
    VECTOR_DISABLE_LSP_DOWNLOAD: "true",
    VECTOR_BRAIN_EMBED: "off",
    VECTOR_ACCEPTANCE_PROCESS: `${root}#cli`,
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

/**
 * Runs `vector <args>` (the engine's CLI, from packages/engine/src/index.ts) in `cwd` with the run's isolated HOME and
 * data folder, so it reads and writes the same sessions the app's engine serves. Bun directly: the run already holds
 * the agents' serial lock.
 */
export async function vectorCli(args: string[], cwd: string, timeout = 90_000) {
  const env = cliEnv()
  const child = spawn(
    "bun",
    [
      "--no-install",
      ...preloads(env).map((file) => `--preload=${file}`),
      "run",
      "--conditions=browser",
      path.join(engineDir, "src/index.ts"),
      ...args,
    ],
    { cwd, env, stdio: ["ignore", "pipe", "pipe"] },
  )
  const out = { stdout: "", stderr: "" }
  child.stdout.on("data", (chunk: Buffer) => (out.stdout += chunk.toString()))
  child.stderr.on("data", (chunk: Buffer) => (out.stderr += chunk.toString()))
  const timer = setTimeout(() => child.kill("SIGKILL"), timeout)
  const code = await new Promise<number | null>((resolve) => child.once("close", resolve)).finally(() =>
    clearTimeout(timer),
  )
  return { code, ...out }
}

/** A small valid PNG of one colour, encoded here so no binary fixture is checked in. */
export function png(width: number, height: number, rgb: [number, number, number]) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data])
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  // Each row: filter byte 0, then the pixels.
  const rows = Buffer.concat(
    Array.from({ length: height }, () => Buffer.from([0, ...Array.from({ length: width }, () => rgb).flat()])),
  )
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

export function shareDialog(page: Page) {
  return page.locator('[data-component="share-session-dialog"], [data-vxs-session-dialog="share"]')
}

/** Opens the transcript to read: a fold in today's dialog, the step before publishing in the new design's. */
export async function reviewTranscript(dialog: Locator) {
  const fold = dialog.getByText(/^Review included transcript \(\d+ messages\)$/)
  if (!(await signature(dialog.page()))) return fold.click()
  await expect(dialog.getByText(/^All \d+ messages, with reasoning and tool output\.$/)).toBeVisible()
  await dialog.getByRole("button", { name: "Create public copy", exact: true }).click()
  await expect(dialog.getByText(/^Included transcript, \d+ messages$/)).toBeVisible()
}
