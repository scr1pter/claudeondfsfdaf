import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { mkdir, mkdtemp, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { stripVTControlCharacters } from "node:util"
import { harness } from "../harness"

// Steps shared by repository-trust.spec.ts and guests.spec.ts: an engine of a spec's own, started from the command line
// as a person starts it, and requests to it with the credentials it prints.

const engineDir = fileURLToPath(new URL("../../../../engine/", import.meta.url))

/** A HOME of a spec's own inside the run's temporary folder, with the XDG folders the engine keeps its data in. */
export type Computer = { home: string; config: string; data: string; state: string; cache: string; tmp: string }

/** An empty computer: nothing trusted, nothing remembered, no provider key. The run's teardown removes it. */
export async function newComputer(name: string): Promise<Computer> {
  await mkdir(path.join(harness().root, "computers"), { recursive: true })
  const root = await mkdtemp(path.join(harness().root, "computers", `${name}-`))
  const computer = {
    home: path.join(root, "home"),
    config: path.join(root, "xdg/config"),
    data: path.join(root, "xdg/data"),
    state: path.join(root, "xdg/state"),
    cache: path.join(root, "xdg/cache"),
    tmp: path.join(root, "tmp"),
  }
  await Promise.all(Object.values(computer).map((dir) => mkdir(dir, { recursive: true })))
  return computer
}

/** Writes files into a folder, creating the folders they need. */
export async function writeFiles(folder: string, files: Record<string, string>) {
  await Promise.all(
    Object.entries(files).map(async ([name, content]) => {
      const file = path.join(folder, name)
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, content)
    }),
  )
}

/** A git repository on a computer of a spec's own, at `~/projects/<name>`, with `files` in its one commit. */
export async function newRepository(computer: Computer, name: string, files: Record<string, string> = {}) {
  const dir = path.join(computer.home, "projects", name)
  await mkdir(dir, { recursive: true })
  await writeFiles(dir, { "README.md": `# ${name}\n`, ...files })
  git(computer, dir, "init", "-q", "-b", "main")
  git(computer, dir, "add", ".")
  git(computer, dir, "-c", "user.name=Owner", "-c", "user.email=owner@example.invalid", "commit", "-qm", "First commit")
  return dir
}

export function git(computer: Computer, cwd: string, ...args: string[]) {
  const result = spawnSync("git", args, { cwd, env: environment(computer), encoding: "utf8" })
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`)
  return result.stdout
}

// What global-setup.ts gives its engine: no key or token of the shell that runs the suite, the computer's own HOME and
// XDG folders, a dead proxy for anything not on loopback, and the mark by which the harness stops what a test left.
function environment(computer: Computer) {
  const dead = "http://127.0.0.1:9"
  return {
    PATH: process.env.PATH ?? "",
    LANG: "C.UTF-8",
    NO_COLOR: "1",
    HOME: computer.home,
    XDG_CONFIG_HOME: computer.config,
    XDG_DATA_HOME: computer.data,
    XDG_STATE_HOME: computer.state,
    XDG_CACHE_HOME: computer.cache,
    TMPDIR: computer.tmp,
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
    VECTOR_ACCEPTANCE_PROCESS: `${harness().root}#cli`,
  }
}

/** The scripted model as the only provider, as the harness configures its engine. */
export function scriptedConfig() {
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

const resolved: { preloads?: string[] } = {}

// The engine's bunfig.toml preloads, resolved from its folder, as global-setup.ts passes them to its engine.
function preloads(env: Record<string, string>) {
  if (resolved.preloads) return resolved.preloads
  const script = `
    const dir = process.argv.at(-1)
    const config = Bun.TOML.parse(await Bun.file(dir + "/bunfig.toml").text())
    console.log([config.preload ?? []].flat().map((name) => Bun.resolveSync(name, dir)).join("\\n"))
  `
  const result = spawnSync("bun", ["--no-install", "-e", script, engineDir], { cwd: env.HOME, env, encoding: "utf8" })
  if (result.status !== 0) throw new Error(`Could not resolve the engine's preloads: ${result.stderr}`)
  return (resolved.preloads = result.stdout.split("\n").filter(Boolean))
}

export type Started = { child: ChildProcess; output: () => string }

/** Runs `vector <args>` (packages/engine/src/index.ts) in `cwd` on `computer`; its output is what a terminal shows. */
export function startVector(
  computer: Computer,
  cwd: string,
  args: string[],
  change: { config?: Record<string, unknown>; env?: Record<string, string> } = {},
): Started {
  const env = environment(computer)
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
    {
      cwd,
      env: {
        ...env,
        VECTOR_CONFIG_CONTENT: JSON.stringify({ ...scriptedConfig(), ...change.config }),
        VECTOR_DISABLE_MODELS_FETCH: "true",
        VECTOR_MODELS_PATH: path.join(harness().root, "models-api.json"),
        VECTOR_DISABLE_AUTOUPDATE: "true",
        VECTOR_DISABLE_LSP_DOWNLOAD: "true",
        VECTOR_BRAIN_EMBED: "off",
        ...change.env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  )
  const output = { text: "" }
  const keep = (chunk: Buffer) => {
    output.text += stripVTControlCharacters(chunk.toString())
  }
  child.stdout?.on("data", keep)
  child.stderr?.on("data", keep)
  return { child, output: () => output.text }
}

/** `vector serve` in `directory` on a free port, once it says where it listens. */
export async function serve(computer: Computer, directory: string) {
  const started = startVector(computer, directory, ["serve", "--port", "0"])
  const url = await printed(started, /listening on (http:\/\/\S+)/)
  return { ...started, url: url[1] }
}

/** What a started command printed that matches, or an error with all of it when it ends or stays quiet instead. */
async function printed(started: Started, pattern: RegExp, deadline = Date.now() + 90_000): Promise<RegExpMatchArray> {
  const found = started.output().match(pattern)
  if (found) return found
  if (started.child.exitCode !== null || Date.now() > deadline)
    throw new Error(`Nothing matched ${pattern} in:\n${started.output()}`)
  await new Promise((resolve) => setTimeout(resolve, 50))
  return printed(started, pattern, deadline)
}

/** Runs `vector <args>` to its end. */
export async function runVector(...input: Parameters<typeof startVector>) {
  const started = startVector(...input)
  const timer = setTimeout(() => started.child.kill("SIGKILL"), 90_000)
  const code = await new Promise<number | null>((resolve) => started.child.once("close", resolve)).finally(() =>
    clearTimeout(timer),
  )
  return { code, output: started.output() }
}

export async function stopVector(child: ChildProcess, signal: NodeJS.Signals = "SIGINT") {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise((resolve) => child.once("exit", resolve))
  child.kill(signal)
  const timer = setTimeout(() => child.kill("SIGKILL"), 10_000)
  await exited
  clearTimeout(timer)
}

export type Login = { username: string; password: string }

/** An engine and who asks it: `password` left out sends no credentials at all. */
export type Connection = { url: string; login?: Login; directory?: string }

export type Invite = {
  child: ChildProcess
  output: () => string
  /** The engine's address, the same for the owner and the guest. */
  url: string
  /** The links `vector invite` prints. */
  links: { owner: string; guest: string }
  owner: Connection
  guest: Connection
}

/** `vector invite` in `directory`, once it has printed its two links. */
export async function startInvite(
  computer: Computer,
  directory: string,
  change: { config?: Record<string, unknown>; env?: Record<string, string>; args?: string[] } = {},
): Promise<Invite> {
  const started = startVector(computer, directory, ["invite", "--no-open", ...(change.args ?? [])], change)
  const owner = await printed(started, /Your workspace:\s+(\S+)/)
  const guest = await printed(started, /Invite teammates:\s+(\S+)/)
  const found = { owner: owner[1], guest: guest[1] }
  const url = new URL(found.guest).origin
  return {
    ...started,
    url,
    links: found,
    owner: { url, login: loginOf(found.owner), directory },
    guest: { url, login: loginOf(found.guest), directory },
  }
}

/** The user name and password a link carries, as the app reads them. */
export function loginOf(link: string): Login {
  const token = new URLSearchParams(new URL(link).hash.slice(1)).get("auth_token") ?? ""
  const [username, ...password] = Buffer.from(token, "base64").toString().split(":")
  return { username, password: password.join(":") }
}

export type Answer = { status: number; text: string; json: <T>() => T }

function headersOf(connection: Connection) {
  return {
    ...(connection.login
      ? {
          authorization: `Basic ${Buffer.from(`${connection.login.username}:${connection.login.password}`).toString("base64")}`,
        }
      : {}),
    ...(connection.directory ? { "x-vector-directory": encodeURIComponent(connection.directory) } : {}),
  }
}

/** One request with a connection's credentials, outside the app: what somebody with the link could send themselves. */
export async function ask(
  connection: Connection,
  method: string,
  route: string,
  input: { body?: unknown; headers?: Record<string, string>; timeout?: number } = {},
): Promise<Answer> {
  const response = await fetch(`${connection.url}${route}`, {
    method,
    headers: {
      ...headersOf(connection),
      ...(input.body === undefined ? {} : { "content-type": "application/json" }),
      ...input.headers,
    },
    body: input.body === undefined ? undefined : JSON.stringify(input.body),
    signal: AbortSignal.timeout(input.timeout ?? 20_000),
  })
  const text = await response.text()
  return { status: response.status, text, json: () => JSON.parse(text) }
}

export type Listening = {
  status: number
  /** Everything the stream has sent. */
  text: () => string
  /** Resolves when the engine ends the stream. */
  closed: Promise<void>
  stop: () => void
}

/** Opens an event stream and keeps what it sends. */
export async function listen(connection: Connection, route: string): Promise<Listening> {
  const abort = new AbortController()
  const response = await fetch(`${connection.url}${route}`, { headers: headersOf(connection), signal: abort.signal })
  const received = { text: "" }
  const closed = (async () => {
    const decoder = new TextDecoder()
    for await (const chunk of response.body ?? []) received.text += decoder.decode(chunk, { stream: true })
  })().catch(() => {})
  return { status: response.status, text: () => received.text, closed, stop: () => abort.abort() }
}
