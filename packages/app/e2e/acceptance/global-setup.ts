import { execFileSync, spawn, type ChildProcess } from "node:child_process"
import { createWriteStream, writeFileSync } from "node:fs"
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import http from "node:http"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, type FullConfig } from "@playwright/test"
import { createProject, type EngineChange, type Harness } from "./harness"

const appDir = fileURLToPath(new URL("../../", import.meta.url))
const engineDir = path.join(appDir, "../engine")
// Outside Playwright's output folder, which it empties before the setup runs: the record of a run's processes has to
// last until the next run reads it.
const logs = path.join(appDir, "e2e/test-results/acceptance-harness")
const record = path.join(logs, "processes.json")

// Every process the setup started, until it exits, with the command that started it. Module state: setup, restarts and
// teardown share this one process.
const children = new Map<ChildProcess, string>()

/**
 * Starts the scripted model server, a real engine and the real app (Vite dev server) on free loopback ports, with a
 * fresh temporary HOME, XDG folders and git project, and returns the teardown that stops them. Specs reach all of it
 * through `harness()`; the engine restarts with other config through the control server this starts.
 */
export default async function globalSetup(config: FullConfig) {
  await reapStale()
  await rm(logs, { recursive: true, force: true })
  await mkdir(logs, { recursive: true })
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "vector-acceptance-")))
  // Playwright can exit without a teardown: a setup error, or an interrupted run. What this leaves, the record names
  // for the next run.
  process.once("exit", () => children.forEach((_, child) => signal(child, "SIGKILL")))
  const cleanup = once(async () => {
    await Promise.all([...children.keys()].map(stop))
    await rm(record, { force: true })
    if (process.env.VECTOR_ACCEPTANCE_KEEP === "1") return console.log(`acceptance: kept ${root}`)
    await rm(root, { recursive: true, force: true })
  })
  // The children are detached, outside the runner's process group, so a signal that ends the runner never reaches them.
  const interrupted = (name: NodeJS.Signals) =>
    void cleanup().finally(() => process.exit(128 + os.constants.signals[name]))
  process.once("SIGTERM", interrupted)
  process.once("SIGHUP", interrupted)
  const started = await start(config, root).catch(async (error) => {
    await cleanup()
    throw error
  })
  process.env.VECTOR_ACCEPTANCE = JSON.stringify(started.harness)

  return async () => {
    started.control.close()
    await cleanup()
    process.off("SIGTERM", interrupted)
    process.off("SIGHUP", interrupted)
    const engineLog = path.join(logs, "engine.log")
    const outside = outsideRoot(await readFile(engineLog, "utf8"), root)
    if (outside.length)
      throw new Error(
        `The engine used folders outside the run's temporary folder ${root}:\n${outside.join("\n")}\nSee ${engineLog}`,
      )
  }
}

async function start(config: FullConfig, root: string) {
  const base = await isolatedEnv(root)
  const project = await createProject(root, "acceptance")
  // Every child works in the run's own HOME: a request that names no directory resolves to the engine's working
  // directory, and nothing it runs may reach the checkout, or its shared git folder, by walking up from there.
  const home = base.HOME
  const launch = (name: string, command: string[], env: Record<string, string>) => {
    const log = path.join(logs, `${name}.log`)
    const stream = createWriteStream(log, { flags: "a" })
    // Its own process group, so stopping it also stops whatever it started.
    const child = spawn(command[0], command.slice(1), {
      cwd: home,
      env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    })
    child.stdout?.pipe(stream)
    child.stderr?.pipe(stream)
    children.set(child, command.join(" "))
    remember(root)
    child.once("exit", () => {
      children.delete(child)
      remember(root)
    })
    return { child, log }
  }

  const ports = { model: await freePort(), engine: await freePort(), app: await freePort(), control: await freePort() }
  const urls = {
    model: `http://127.0.0.1:${ports.model}`,
    engine: `http://127.0.0.1:${ports.engine}`,
    app: `http://127.0.0.1:${ports.app}`,
    control: `http://127.0.0.1:${ports.control}`,
  }

  const model = launch(
    "model",
    ["bun", "--no-install", path.join(appDir, "e2e/acceptance/model-server.ts"), String(ports.model)],
    base,
  )
  await ready(`${urls.model}/control/state`, model, 30_000)

  const preloads = enginePreloads(home, base)
  const catalog = path.join(root, "models-api.json")
  await copyFile(path.join(engineDir, "test/tool/fixtures/models-api.json"), catalog)
  const startEngine = async (change: EngineChange = {}) => {
    const engine = launch(
      "engine",
      [
        "bun",
        // Nothing is fetched: a module the engine cannot resolve from its own folder is an error.
        "--no-install",
        ...preloads.map((file) => `--preload=${file}`),
        "run",
        "--conditions=browser",
        path.join(engineDir, "src/index.ts"),
        "serve",
        // The engine's log reaches engine.log as well; its own copy under XDG_DATA_HOME goes with the temporary folder.
        "--print-logs",
        "--port",
        String(ports.engine),
        "--hostname",
        "127.0.0.1",
      ],
      {
        ...base,
        VECTOR_CONFIG_CONTENT: JSON.stringify(merge(engineConfig(urls.model), change.config ?? {})),
        // Hermetic: the engine's test catalog stands in for the model catalog download, and nothing checks for
        // updates or downloads a language server or the local search model.
        VECTOR_DISABLE_MODELS_FETCH: "true",
        VECTOR_MODELS_PATH: catalog,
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

  // Vite's own script by path, run by its shebang as bunx ran it: bunx outside the app would download a Vite instead.
  // The config makes the app Vite's root.
  const app = launch(
    "app",
    [
      path.join(appDir, "node_modules/.bin/vite"),
      "--config",
      path.join(appDir, "e2e/acceptance/vite.config.ts"),
      "--host",
      "127.0.0.1",
      "--port",
      String(ports.app),
      "--strictPort",
    ],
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

// The engine's bunfig.toml names its preload by package, and Bun resolves a preload from the working directory. From
// the temporary HOME that finds nothing, or with auto-install some other version from Bun's global cache or the
// registry, so Bun resolves each preload from the engine's folder here and the engine gets them by absolute path. Any
// other setting in that file would be dropped the same way, so one stops the run until the harness passes it too.
function enginePreloads(cwd: string, env: Record<string, string>) {
  const script = `
    const dir = process.argv.at(-1)
    const config = Bun.TOML.parse(await Bun.file(dir + "/bunfig.toml").text())
    const other = Object.keys(config).filter((key) => key !== "preload" && key !== "test")
    if (other.length)
      throw new Error(dir + "/bunfig.toml sets " + other.join(", ") + ", which the acceptance harness does not pass on")
    console.log([config.preload ?? []].flat().map((name) => Bun.resolveSync(name, dir)).join("\\n"))
  `
  return execFileSync("bun", ["--no-install", "-e", script, engineDir], { cwd, env, encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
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

// Every folder outside the run's temporary folder that the engine's log names as a directory (one it resolved a
// project for, made an instance for or watched), with the line that names it.
function outsideRoot(log: string, root: string) {
  const found = log.split("\n").flatMap((line) =>
    [...line.matchAll(/(?:^|\s)[\w.]*directory=("(?:[^"\\]|\\.)*"|\S+)/gi)]
      .map((match) => (match[1].startsWith('"') ? String(JSON.parse(match[1])) : match[1]))
      .filter((directory) => path.isAbsolute(directory) && !inside(root, directory))
      .map((directory) => `${directory}  (${line.slice(0, 300)})`),
  )
  return [...new Set(found)]
}

function inside(parent: string, child: string) {
  const relative = path.relative(parent, child)
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))
}

// What a run that never reached its teardown (SIGKILL, a crash) left behind, from its record: each process group that
// still runs the command recorded for it, and the run's temporary folder.
async function reapStale() {
  const stale = await readFile(record, "utf8").then(
    (text): { root: string; children: { pgid: number; command: string }[] } => JSON.parse(text),
    () => undefined,
  )
  if (!stale) return
  const running = execFileSync("ps", ["-A", "-ww", "-o", "pgid=", "-o", "args="], { encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(.*)$/))
    .filter((match) => match !== null)
  stale.children
    .filter((child) => running.some((match) => Number(match[1]) === child.pgid && sameCommand(match[2], child.command)))
    .forEach((child) => {
      console.log(`acceptance: stopping process group ${child.pgid}, left by an earlier run: ${child.command}`)
      try {
        process.kill(-child.pgid, "SIGKILL")
      } catch {}
    })
  // Only a folder this harness makes: the record is a file on disk, and this deletes what it names.
  if (
    path.dirname(stale.root) === (await realpath(os.tmpdir())) &&
    path.basename(stale.root).startsWith("vector-acceptance-")
  )
    await rm(stale.root, { recursive: true, force: true })
}

// ps shows `bun`, or a script run by its shebang, under the interpreter's own path, so the program may differ; the
// arguments, with their absolute paths and port, identify the process.
function sameCommand(running: string, recorded: string) {
  return running === recorded || running.endsWith(` ${recorded.split(" ").slice(1).join(" ")}`)
}

function remember(root: string) {
  const entries = [...children].flatMap(([child, command]) => (child.pid ? [{ pgid: child.pid, command }] : []))
  writeFileSync(record, JSON.stringify({ root, children: entries }, null, 2))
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
  // The whole group: the engine and Vite start processes of their own. The group can already be gone.
  try {
    process.kill(-child.pid!, name)
  } catch {}
}

// The teardown, a signal and a failed setup can each start the cleanup; it runs once.
function once(run: () => Promise<void>) {
  const state: { running?: Promise<void> } = {}
  return () => (state.running ??= run())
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
