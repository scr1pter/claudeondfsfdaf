import { spawn, type ChildProcess } from "node:child_process"
import { createWriteStream } from "node:fs"
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises"
import http from "node:http"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, type FullConfig } from "@playwright/test"
import { createProject, type EngineChange, type Harness } from "./harness"

const appDir = fileURLToPath(new URL("../../", import.meta.url))
const engineDir = path.join(appDir, "../engine")

// Every process the setup started, until it exits. Module state: setup, restarts and teardown share this one process.
const children = new Set<ChildProcess>()

/**
 * Starts the scripted model server, a real engine and the real app (Vite dev server) on free loopback ports, with a
 * fresh temporary HOME, XDG folders and git project, and returns the teardown that stops them. Specs reach all of it
 * through `harness()`; the engine restarts with other config through the control server this starts.
 */
export default async function globalSetup(config: FullConfig) {
  // Playwright can exit without a teardown: a setup error, or an interrupted run.
  process.once("exit", () => children.forEach((child) => signal(child, "SIGKILL")))
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "vector-acceptance-")))
  const cleanup = async () => {
    await Promise.all([...children].map(stop))
    if (process.env.VECTOR_ACCEPTANCE_KEEP === "1") return console.log(`acceptance: kept ${root}`)
    await rm(root, { recursive: true, force: true })
  }
  const started = await start(config, root).catch(async (error) => {
    await cleanup()
    throw error
  })
  process.env.VECTOR_ACCEPTANCE = JSON.stringify(started.harness)

  return async () => {
    started.control.close()
    await cleanup()
  }
}

async function start(config: FullConfig, root: string) {
  const logs = path.join(config.projects[0]?.outputDir ?? root, "harness")
  const base = await isolatedEnv(root)
  await mkdir(logs, { recursive: true })
  const project = await createProject(root, "acceptance")
  const launch = (name: string, command: string[], cwd: string, env: Record<string, string>) => {
    const log = path.join(logs, `${name}.log`)
    const stream = createWriteStream(log, { flags: "a" })
    // Its own process group, so stopping it also stops whatever it started.
    const child = spawn(command[0], command.slice(1), { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] })
    child.stdout?.pipe(stream)
    child.stderr?.pipe(stream)
    children.add(child)
    child.once("exit", () => children.delete(child))
    return { child, log }
  }

  const ports = { model: await freePort(), engine: await freePort(), app: await freePort(), control: await freePort() }
  const urls = {
    model: `http://127.0.0.1:${ports.model}`,
    engine: `http://127.0.0.1:${ports.engine}`,
    app: `http://127.0.0.1:${ports.app}`,
    control: `http://127.0.0.1:${ports.control}`,
  }

  const model = launch("model", ["bun", "e2e/acceptance/model-server.ts", String(ports.model)], appDir, base)
  await ready(`${urls.model}/control/state`, model, 30_000)

  const startEngine = async (change: EngineChange = {}) => {
    const engine = launch(
      "engine",
      [
        "bun",
        "run",
        "--conditions=browser",
        "./src/index.ts",
        "serve",
        "--port",
        String(ports.engine),
        "--hostname",
        "127.0.0.1",
      ],
      engineDir,
      {
        ...base,
        VECTOR_CONFIG_CONTENT: JSON.stringify(merge(engineConfig(urls.model), change.config ?? {})),
        // Hermetic: the engine's test catalog stands in for the model catalog download, and nothing checks for
        // updates or downloads a language server or the local search model.
        VECTOR_DISABLE_MODELS_FETCH: "true",
        VECTOR_MODELS_PATH: path.join(engineDir, "test/tool/fixtures/models-api.json"),
        VECTOR_DISABLE_AUTOUPDATE: "true",
        VECTOR_DISABLE_LSP_DOWNLOAD: "true",
        VECTOR_BRAIN_EMBED: "off",
        ...change.env,
      },
    )
    await ready(`${urls.engine}/global/health`, engine, 120_000)
    return engine.child
  }
  let engine = await startEngine()
  const restart = async (change: EngineChange) => {
    await stop(engine)
    engine = await startEngine(change)
  }

  const app = launch(
    "app",
    [
      "bunx",
      "vite",
      "--config",
      "e2e/acceptance/vite.config.ts",
      "--host",
      "127.0.0.1",
      "--port",
      String(ports.app),
      "--strictPort",
    ],
    appDir,
    {
      ...base,
      VITE_VECTOR_SERVER_HOST: "127.0.0.1",
      VITE_VECTOR_SERVER_PORT: String(ports.engine),
    },
  )
  await ready(urls.app, app, 180_000)

  // Restarts run here, in the process that owns the engine, so a worker never leaves an engine behind.
  const control = http.createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on("data", (chunk: Buffer) => chunks.push(chunk))
    request.on("end", () => {
      if (request.method !== "POST" || request.url !== "/engine/restart") {
        response.writeHead(404).end()
        return
      }
      void restart(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}).then(
        () => response.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}'),
        (error: Error) => response.writeHead(500, { "content-type": "text/plain" }).end(error.message),
      )
    })
  })
  await new Promise<void>((resolve) => control.listen(ports.control, "127.0.0.1", resolve))
  await warm(urls.app, config)
  return { harness: { ...urls, root, project, logs } satisfies Harness, control }
}

/** The engine's config: one OpenAI-compatible provider whose only model is the scripted server. */
function engineConfig(modelURL: string) {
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
        options: { apiKey: "acceptance", baseURL: `${modelURL}/v1` },
      },
    },
  }
}

// Only what the processes need, so no key or token from the shell running the suite reaches the engine.
async function isolatedEnv(root: string) {
  const dirs = {
    HOME: path.join(root, "home"),
    XDG_CONFIG_HOME: path.join(root, "xdg/config"),
    XDG_DATA_HOME: path.join(root, "xdg/data"),
    XDG_STATE_HOME: path.join(root, "xdg/state"),
    XDG_CACHE_HOME: path.join(root, "xdg/cache"),
    TMPDIR: path.join(root, "tmp"),
  }
  await Promise.all(Object.values(dirs).map((dir) => mkdir(dir, { recursive: true })))
  return { PATH: process.env.PATH ?? "", LANG: "C.UTF-8", NO_COLOR: "1", ...dirs }
}

async function freePort() {
  const server = net.createServer()
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  await new Promise((resolve) => server.close(resolve))
  if (!address || typeof address === "string") throw new Error("No free port")
  return address.port
}

async function ready(url: string, launched: { child: ChildProcess; log: string }, timeout: number) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (launched.child.exitCode !== null || launched.child.signalCode !== null)
      throw new Error(
        `Exited (${launched.child.exitCode ?? launched.child.signalCode}) before ${url} answered; see ${launched.log}`,
      )
    // A request that reaches a server still starting can go unanswered; each try gives up after two seconds.
    const answered = await fetch(url, { signal: AbortSignal.timeout(2_000) }).then(
      (response) => response.ok,
      () => false,
    )
    if (answered) return
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`${url} did not answer within ${timeout} ms; see ${launched.log}`)
}

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise((resolve) => child.once("exit", resolve))
  signal(child, "SIGTERM")
  const timer = new Promise((resolve) => setTimeout(() => resolve("timeout"), 5_000))
  if ((await Promise.race([exited, timer])) === "timeout") signal(child, "SIGKILL")
  await exited
}

function signal(child: ChildProcess, name: NodeJS.Signals) {
  // The whole group: bunx and the engine start processes of their own. The group can already be gone.
  try {
    process.kill(-child.pid!, name)
  } catch {}
}

// Vite optimizes dependencies on the first page load and reloads the page when it finds new ones; one load here keeps
// that out of the first spec.
async function warm(url: string, config: FullConfig) {
  const browser = await chromium.launch(config.projects[0]?.use.launchOptions)
  const page = await browser.newPage()
  await page.goto(url)
  // A cold optimizer cache crawls every source file first, which takes minutes on a slow computer.
  await page.locator("[data-vector-home]").first().waitFor({ timeout: 300_000 })
  await browser.close()
}

function merge(base: Record<string, unknown>, change: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    [...new Set([...Object.keys(base), ...Object.keys(change)])].map((key) => {
      const before = base[key]
      const after = change[key]
      if (after === undefined) return [key, before]
      if (isObject(before) && isObject(after)) return [key, merge(before, after)]
      return [key, after]
    }),
  )
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}
