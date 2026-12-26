import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process"
import { createWriteStream, readdirSync, readFileSync, readlinkSync, writeFileSync } from "node:fs"
import { copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises"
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
// Every process the setup starts carries this variable, set to `<temporary folder>#<name>` (`#engine`, `#app`,
// `#model`). The engine passes its environment on to every command it runs and runs each in a process group of its
// own, so stopping the engine's group misses them; a stop finds them by this variable instead.
const MARK = "VECTOR_ACCEPTANCE_PROCESS"
// Where the children's HTTP clients (Bun's fetch, npm and bun install, git, curl) send anything not on loopback: a
// closed port, so a spec that reaches for the internet fails at once instead of passing only where it is reachable.
const DEAD_PROXY = "http://127.0.0.1:9"
// Where each run's temporary folder is made. On Linux not in /tmp: the shell sandbox gives a command an empty /tmp of
// its own, so a HOME in it is not the read-only one a user's command sees.
const temporary = process.platform === "linux" ? "/var/tmp" : os.tmpdir()

// Every process the setup started, until it exits, with the command that started it. Module state: setup, restarts and
// teardown share this one process.
const children = new Map<ChildProcess, string>()

type Run = { root: string; runner: { pid: number; started: string } }
type Launched = { child: ChildProcess; log: string; tail: { text: string }; closed: Promise<unknown> }

/**
 * Starts the scripted model server, a real engine and the real app (Vite dev server) on free loopback ports, with a
 * fresh temporary HOME, XDG folders and git project, and returns the teardown that stops them. Specs reach all of it
 * through `harness()`; the engine restarts with other config through the control server this starts.
 */
export default async function globalSetup(config: FullConfig) {
  await reapStale()
  await rm(logs, { recursive: true, force: true })
  await mkdir(logs, { recursive: true })
  const root = await realpath(await mkdtemp(path.join(temporary, "vector-acceptance-")))
  const run = { root, runner: { pid: process.pid, started: startedAt(process.pid) } }
  remember(run)
  const base = await isolatedEnv(root)
  // The browsers (warm()'s here, the tests' in the workers Playwright starts after this) write their profiles and
  // scratch files to TMPDIR; inside the temporary folder, a run that dies leaves none of them in the system's.
  const tmpdir = process.env.TMPDIR
  process.env.TMPDIR = base.TMPDIR
  // Playwright can exit without a teardown: a setup error, or an interrupted run. What this leaves, the record names
  // for the next run.
  process.once("exit", () => {
    children.forEach((_, child) => signal(child, "SIGKILL"))
    leftovers(root).forEach((leftover) => kill(leftover.pid))
  })
  const cleanup = once(async () => {
    await Promise.all([...children.keys()].map(stop))
    const survivors = await sweep(root)
    if (tmpdir === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = tmpdir
    await rm(record, { force: true })
    if (process.env.VECTOR_ACCEPTANCE_KEEP === "1") console.log(`acceptance: kept ${root}`)
    else await rm(root, { recursive: true, force: true })
    return survivors
  })
  // The children are detached, outside the runner's process group, so a signal that ends the runner never reaches them.
  const interrupted = (name: NodeJS.Signals) =>
    void cleanup().finally(() => process.exit(128 + os.constants.signals[name]))
  process.once("SIGTERM", interrupted)
  process.once("SIGHUP", interrupted)
  const started = await start(config, run, base).catch(async (error) => {
    await cleanup()
    throw error
  })
  process.env.VECTOR_ACCEPTANCE = JSON.stringify(started.harness)

  return async () => {
    started.control.close()
    const survivors = await cleanup()
    process.off("SIGTERM", interrupted)
    process.off("SIGHUP", interrupted)
    if (survivors.length)
      throw new Error(`Processes the run started outlived SIGKILL:\n${survivors.map(describe).join("\n")}`)
    const engineLog = path.join(logs, "engine.log")
    const outside = outsideRoot(await readFile(engineLog, "utf8"), root)
    if (outside.length)
      throw new Error(
        `The engine used folders outside the run's temporary folder ${root}:\n${outside.join("\n")}\nSee ${engineLog}`,
      )
  }
}

async function start(config: FullConfig, run: Run, base: Record<string, string>) {
  const project = await createProject(run.root, "acceptance")
  // Every child works in the run's own HOME: a request that names no directory resolves to the engine's working
  // directory, and nothing it runs may reach the checkout, or its shared git folder, by walking up from there.
  const home = base.HOME
  const launch = (name: string, command: string[], env: Record<string, string>): Launched => {
    const log = path.join(logs, `${name}.log`)
    const stream = createWriteStream(log, { flags: "a" })
    // Its own process group, so stopping it also stops whatever it started in that group.
    const child = spawn(command[0], command.slice(1), {
      cwd: home,
      env: { ...env, [MARK]: `${run.root}#${name}` },
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    })
    // The end of what it printed, for a port it announces or the reason it exited.
    const tail = { text: "" }
    const keep = (chunk: Buffer) => {
      tail.text = (tail.text + chunk.toString()).slice(-16_384)
    }
    child.stdout?.on("data", keep)
    child.stderr?.on("data", keep)
    // Two sources share the log, so neither may end it; it ends once both are closed.
    child.stdout?.pipe(stream, { end: false })
    child.stderr?.pipe(stream, { end: false })
    const closed = new Promise((resolve) => child.once("close", resolve)).then(() => stream.end())
    children.set(child, command.join(" "))
    remember(run)
    child.once("exit", () => {
      children.delete(child)
      remember(run)
    })
    return { child, log, tail, closed }
  }

  // The model server listens on a port the system picks, and prints it.
  const model = launch("model", ["bun", "--no-install", path.join(appDir, "e2e/acceptance/model-server.ts"), "0"], base)
  const modelURL = `http://127.0.0.1:${(await announced(model, /\{"port":(\d+)\}/, 30_000))[1]}`
  await ready(`${modelURL}/control/state`, model, 30_000)

  const preloads = enginePreloads(home, base)
  const catalog = path.join(run.root, "models-api.json")
  await copyFile(path.join(engineDir, "test/tool/fixtures/models-api.json"), catalog)
  const launchEngine = (port: number, change: EngineChange) =>
    launch(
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
        String(port),
        "--hostname",
        "127.0.0.1",
      ],
      {
        ...base,
        VECTOR_CONFIG_CONTENT: JSON.stringify(merge(engineConfig(modelURL), change.config ?? {})),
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
  const engine = await onFreePort(
    (port) => launchEngine(port, {}),
    (port) => `http://127.0.0.1:${port}/global/health`,
    120_000,
  )
  const engineURL = `http://127.0.0.1:${engine.port}`
  const current = { engine: engine.launched.child }

  // Vite's own script by path, run by its shebang as bunx ran it: bunx outside the app would download a Vite instead.
  // The config makes the app Vite's root.
  const app = await onFreePort(
    (port) =>
      launch(
        "app",
        [
          path.join(appDir, "node_modules/.bin/vite"),
          "--config",
          path.join(appDir, "e2e/acceptance/vite.config.ts"),
          "--host",
          "127.0.0.1",
          "--port",
          String(port),
          "--strictPort",
        ],
        {
          ...base,
          VITE_VECTOR_SERVER_HOST: "127.0.0.1",
          VITE_VECTOR_SERVER_PORT: String(engine.port),
        },
      ),
    (port) => `http://127.0.0.1:${port}`,
    180_000,
  )
  const appURL = `http://127.0.0.1:${app.port}`
  await warm(appURL, config)

  // The engine's global config as a fresh install has it, once the first engine and the first page load wrote it. A
  // spec that changes a setting writes this folder; every engine start, and each spec file that finds it changed,
  // begins from this copy again.
  const configs = base.XDG_CONFIG_HOME
  const snapshot = await readFolder(configs)
  // The app was built against the engine's port, so a restart reuses it.
  const restart = async (change: EngineChange) => {
    await stop(current.engine)
    const survivors = await sweep(run.root, "engine")
    if (survivors.length)
      throw new Error(`Processes the engine started outlived SIGKILL:\n${survivors.map(describe).join("\n")}`)
    await restoreFolder(configs, snapshot)
    // An engine killed in the middle of a write leaves the lock it held, and the next one waits a minute for that lock
    // to turn stale. Nobody holds one now: the engine and all it started are gone.
    await clearLocks(path.join(run.root, "xdg"))
    const restarted = launchEngine(engine.port, change)
    current.engine = restarted.child
    await ready(`${engineURL}/global/health`, restarted, 120_000)
  }
  // Each test names its spec file before its page opens. The first test of a file after one that changed the engine's
  // global config gets the default engine back.
  const files: { last?: string } = {}
  const begin = async (file: string) => {
    const previous = files.last
    files.last = file
    if (previous === undefined || previous === file || (await sameFolder(configs, snapshot)))
      return { restarted: false }
    console.log(
      `acceptance: restarting the engine for ${path.relative(appDir, file)}: ${path.relative(appDir, previous)} ` +
        "changed its global config",
    )
    await restart({})
    return { restarted: true }
  }

  // Restarts run here, in the process that owns the engine, so a worker never leaves an engine behind.
  const routes: Record<string, (body: Record<string, unknown>) => Promise<unknown>> = {
    "/engine/restart": (body) => restart(body),
    "/test": (body) => begin(String(body.file)),
  }
  const control = http.createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on("data", (chunk: Buffer) => chunks.push(chunk))
    request.on("end", () => {
      const route = request.method === "POST" ? routes[request.url ?? ""] : undefined
      if (!route) return void response.writeHead(404).end()
      void route(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}).then(
        (value) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value ?? {})),
        (error: Error) => response.writeHead(500, { "content-type": "text/plain" }).end(error.message),
      )
    })
  })
  await new Promise<void>((resolve) => control.listen(0, "127.0.0.1", resolve))
  const controlURL = `http://127.0.0.1:${(control.address() as net.AddressInfo).port}`
  return {
    harness: {
      model: modelURL,
      engine: engineURL,
      app: appURL,
      control: controlURL,
      root: run.root,
      project,
      logs,
    } satisfies Harness,
    control,
  }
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
  const proxy = Object.fromEntries(
    ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"].flatMap((name) => [
      [name, DEAD_PROXY],
      [name.toLowerCase(), DEAD_PROXY],
    ]),
  )
  return {
    PATH: process.env.PATH ?? "",
    LANG: "C.UTF-8",
    NO_COLOR: "1",
    ...dirs,
    ...proxy,
    NO_PROXY: "127.0.0.1,localhost",
    no_proxy: "127.0.0.1,localhost",
    // No git config from the computer running the suite (hooks, credential helpers, URL rewrites, an fsmonitor that
    // starts a daemon per repository), and no repository above the temporary folder.
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CEILING_DIRECTORIES: root,
  }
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
// still runs the command recorded for it, every process that carries the run's mark or works in its temporary folder,
// and the folder itself.
async function reapStale() {
  const stale = await readFile(record, "utf8").then(
    (text): Run & { children: { pgid: number; command: string }[] } => JSON.parse(text),
    () => undefined,
  )
  if (!stale) return
  // A run still going owns the record. Reaping it would stop its processes and delete its folder and logs mid-test.
  if (stale.runner?.started && startedAt(stale.runner.pid) === stale.runner.started)
    throw new Error(
      `Another acceptance run (process ${stale.runner.pid}, started ${stale.runner.started}) is still running in this ` +
        "checkout, and only one may run at a time. Wait for it to end, or stop it, then start this run again.",
    )
  const running = execFileSync("ps", ["-A", "-ww", "-o", "pgid=", "-o", "args="], { encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(.*)$/))
    .filter((match) => match !== null)
  stale.children
    .filter((child) => running.some((match) => Number(match[1]) === child.pgid && sameCommand(match[2], child.command)))
    .forEach((child) => {
      console.log(`acceptance: stopping process group ${child.pgid}, left by an earlier run: ${child.command}`)
      kill(-child.pgid)
    })
  // Only a folder this harness makes: the record is a file on disk, and this stops what works in the folder it names
  // and deletes it.
  if (
    path.dirname(stale.root) !== (await realpath(temporary)) ||
    !path.basename(stale.root).startsWith("vector-acceptance-")
  )
    return
  const survivors = await sweep(stale.root)
  if (survivors.length)
    throw new Error(`Processes an earlier run left outlived SIGKILL:\n${survivors.map(describe).join("\n")}`)
  await rm(stale.root, { recursive: true, force: true })
}

// ps shows `bun`, or a script run by its shebang, under the interpreter's own path, so the program may differ; the
// arguments, with their absolute paths and port, identify the process.
function sameCommand(running: string, recorded: string) {
  return running === recorded || running.endsWith(` ${recorded.split(" ").slice(1).join(" ")}`)
}

function remember(run: Run) {
  const entries = [...children].flatMap(([child, command]) => (child.pid ? [{ pgid: child.pid, command }] : []))
  writeFileSync(record, JSON.stringify({ ...run, children: entries }, null, 2))
}

// When a process started, as ps tells it, or empty when there is none: with its pid, it names one process. The C locale
// and UTC, so two runs read it the same whatever their environment.
function startedAt(pid: number) {
  return (
    spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8",
      env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
    }).stdout?.trim() ?? ""
  )
}

type Process = { pid: number; command: string; mark?: string; cwd?: string }

// The processes of the run in `root` that are still running: every one that carries its mark (only `name`'s, when
// given) and, for the whole run, every one whose working folder is inside it.
function leftovers(root: string, name?: string) {
  return processes().filter((found) => {
    if (found.pid === process.pid) return false
    if (name) return found.mark === `${root}#${name}`
    if (found.mark?.startsWith(`${root}#`)) return true
    return found.cwd !== undefined && inside(root, found.cwd.replace(/ \(deleted\)$/, ""))
  })
}

// Stops the run's leftovers (see leftovers()) with SIGKILL and returns any still running two seconds later.
async function sweep(root: string, name?: string) {
  const found = leftovers(root, name)
  found.forEach((leftover) => {
    console.log(`acceptance: stopping ${describe(leftover)}, left by ${name ? `the ${name}` : "the run"}`)
    kill(leftover.pid)
  })
  if (!found.length) return []
  const deadline = Date.now() + 2_000
  while (Date.now() < deadline) {
    if (!leftovers(root, name).length) return []
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return leftovers(root, name)
}

// Linux reads /proc. macOS asks ps, whose -E adds each process's environment after its command, and has no working
// folder to give.
function processes(): Process[] {
  if (process.platform === "linux")
    return readdirSync("/proc")
      .filter((name) => /^\d+$/.test(name))
      .flatMap((name) => linuxProcess(Number(name)))
  const list = (...args: string[]) =>
    execFileSync("ps", ["-A", "-ww", ...args, "-o", "pid=", "-o", "command="], {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    })
      .split("\n")
      .map((line) => line.trim().match(/^(\d+)\s+(.*)$/))
      .filter((match) => match !== null)
  const commands = new Map(list().map((match) => [Number(match[1]), match[2]]))
  return list("-E").map((match) => ({
    pid: Number(match[1]),
    command: commands.get(Number(match[1])) ?? "",
    mark: match[2].match(new RegExp(`(?:^|\\s)${MARK}=(\\S+)`))?.[1],
  }))
}

function linuxProcess(pid: number): Process[] {
  const environment = readable(() => readFileSync(`/proc/${pid}/environ`, "utf8"))
  if (environment === undefined) return []
  return [
    {
      pid,
      command: (readable(() => readFileSync(`/proc/${pid}/cmdline`, "utf8")) ?? "").split("\0").join(" ").trim(),
      mark: environment
        .split("\0")
        .find((entry) => entry.startsWith(`${MARK}=`))
        ?.slice(MARK.length + 1),
      cwd: readable(() => readlinkSync(`/proc/${pid}/cwd`)),
    },
  ]
}

// A process can end between the listing and the read, and another user's is not readable.
function readable<T>(read: () => T) {
  try {
    return read()
  } catch {
    return undefined
  }
}

function describe(found: Process) {
  return `process ${found.pid} (${found.command.slice(0, 200)})`
}

// Every file under `folder`, by its path inside it.
async function readFolder(folder: string) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true })
  return new Map(
    await Promise.all(
      entries
        .filter((entry) => entry.isFile())
        .map(async (entry) => {
          const file = path.join(entry.parentPath, entry.name)
          return [path.relative(folder, file), await readFile(file)] as const
        }),
    ),
  )
}

async function sameFolder(folder: string, snapshot: Map<string, Buffer>) {
  const now = await readFolder(folder)
  return now.size === snapshot.size && [...now].every(([file, content]) => snapshot.get(file)?.equals(content))
}

async function restoreFolder(folder: string, snapshot: Map<string, Buffer>) {
  if (await sameFolder(folder, snapshot)) return
  await rm(folder, { recursive: true, force: true })
  await mkdir(folder, { recursive: true })
  await Promise.all(
    [...snapshot].map(async ([file, content]) => {
      await mkdir(path.dirname(path.join(folder, file)), { recursive: true })
      await writeFile(path.join(folder, file), content)
    }),
  )
}

// Every lock under `folder`: a folder named by the hash of its key (core/src/util/flock.ts), with a `.breaker` beside it
// while one engine clears another's stale lock. They are in no single place: the sign-ins' is beside their file in the
// data folder, the teams' in a `locks` folder there, and most of the others in one in the state folder.
async function clearLocks(folder: string) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true })
  await Promise.all(
    entries
      .filter((entry) => entry.isDirectory() && /^[0-9a-f]{40}\.lock(\.breaker)?$/.test(entry.name))
      .map((entry) => rm(path.join(entry.parentPath, entry.name), { recursive: true, force: true })),
  )
}

async function freePort() {
  const server = net.createServer()
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  await new Promise((resolve) => server.close(resolve))
  if (!address || typeof address === "string") throw new Error("No free port")
  return address.port
}

// A port found free can be taken before the child binds it, which can take the engine many seconds. A child that exits
// because its port is in use starts again on another, twice at most.
async function onFreePort(
  launchAt: (port: number) => Launched,
  url: (port: number) => string,
  timeout: number,
  attempt = 1,
): Promise<{ port: number; launched: Launched }> {
  const port = await freePort()
  const launched = launchAt(port)
  const failed = await ready(url(port), launched, timeout).then(
    () => undefined,
    (error: Error) => error,
  )
  if (!failed) return { port, launched }
  if (attempt < 3 && launched.child.exitCode !== null) {
    await launched.closed
    if (/EADDRINUSE|already in use/i.test(launched.tail.text)) {
      console.log(`acceptance: port ${port} was taken before ${launched.log} could bind it; trying another`)
      return onFreePort(launchAt, url, timeout, attempt + 1)
    }
  }
  throw failed
}

// The first match of `pattern` in what the child prints.
async function announced(launched: Launched, pattern: RegExp, timeout: number) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const match = launched.tail.text.match(pattern)
    if (match) return match
    if (launched.child.exitCode !== null || launched.child.signalCode !== null)
      throw new Error(`Exited (${launched.child.exitCode ?? launched.child.signalCode}); see ${launched.log}`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`Printed nothing matching ${pattern} within ${timeout} ms; see ${launched.log}`)
}

async function ready(url: string, launched: Launched, timeout: number) {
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
  // Whatever of its group outlived it.
  signal(child, "SIGKILL")
}

function signal(child: ChildProcess, name: NodeJS.Signals) {
  // The whole group: the engine and Vite start processes of their own.
  kill(-child.pid!, name)
}

// A process, or a process group by its negative id, that can already be gone.
function kill(pid: number, name: NodeJS.Signals = "SIGKILL") {
  try {
    process.kill(pid, name)
  } catch {}
}

// The teardown, a signal and a failed setup can each start the cleanup; it runs once.
function once<T>(run: () => Promise<T>) {
  const state: { running?: Promise<T> } = {}
  return () => (state.running ??= run())
}

// Vite optimizes dependencies on the first page load and reloads the page when it finds new ones; one load here keeps
// that out of the first spec.
async function warm(url: string, config: FullConfig) {
  const browser = await chromium.launch(config.projects[0]?.use.launchOptions)
  const page = await browser.newPage()
  // A cold optimizer cache crawls every source file first, which takes minutes on a slow computer, and Vite holds the
  // page's module requests until it is done, so the page loads within the same five minutes rather than the default 30
  // seconds.
  const deadline = Date.now() + 300_000
  await page.goto(url, { waitUntil: "commit", timeout: 300_000 })
  await page
    // Home is today's design; the new one shows its frame.
    .locator("[data-vector-home], [data-vxs-shell]")
    .first()
    .waitFor({ timeout: Math.max(deadline - Date.now(), 1) })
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
