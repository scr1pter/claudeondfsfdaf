import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

// The desktop's main process sets the folders its engine keeps everything in (preferAppEnv), and reads Vector Local from
// them (desktopLocalFolders). Each run is a process of its own, started with folders set for the whole session, as a
// Windows user variable or a Linux session sets them.

const script = `// Outside Electron its API does not exist; loading the main process's modules needs only the names they import.
Bun.plugin({
  name: "electron",
  setup: (build) =>
    build.module("electron", () => ({
      loader: "object",
      exports: {
        default: {},
        app: { isPackaged: false, isReady: () => false, getPath: () => process.env.USER_DATA, getAppPath: () => "", on() {}, once() {} },
        crashReporter: {},
        netLog: {},
        shell: {},
        utilityProcess: {},
      },
    })),
})
// As index.ts does: its log first, then the environment.
const { initLogging } = await import(${JSON.stringify(path.join(import.meta.dir, "logging.ts"))})
initLogging()
const { preferAppEnv } = await import(${JSON.stringify(path.join(import.meta.dir, "server.ts"))})
const { desktopLocalFolders } = await import(${JSON.stringify(path.join(import.meta.dir, "local-policy.ts"))})
preferAppEnv(process.env.USER_DATA)
const { XDG_DATA_HOME, XDG_CACHE_HOME, XDG_STATE_HOME, XDG_CONFIG_HOME } = process.env
console.log(JSON.stringify({
  data: XDG_DATA_HOME,
  cache: XDG_CACHE_HOME,
  state: XDG_STATE_HOME,
  config: XDG_CONFIG_HOME,
  local: desktopLocalFolders(process.env.USER_DATA),
}))
`

let root = ""
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "vector-engine-homes-"))
  await writeFile(path.join(root, "main.ts"), script)
})
afterAll(() => rm(root, { recursive: true, force: true }))

const start = async (channel: string, session: Record<string, string>) => {
  const child = Bun.spawn([process.execPath, path.join(root, "main.ts")], {
    env: {
      PATH: process.env.PATH ?? "",
      HOME: path.join(root, "home"),
      SHELL: "/bin/sh",
      USER_DATA: path.join(root, channel),
      VECTOR_CHANNEL: channel,
      ...session,
    },
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
  const line = stdout.trim().split("\n").at(-1) ?? ""
  if (!line.startsWith("{")) throw new Error(`The desktop main script printed no result:\n${stdout}\n${stderr}`)
  return JSON.parse(line) as Record<string, unknown>
}

test("Vector Beta keeps its engine's folders to itself, whatever the session sets for every app", async () => {
  const session = {
    XDG_DATA_HOME: path.join(root, "session/data"),
    XDG_CACHE_HOME: path.join(root, "session/cache"),
    XDG_STATE_HOME: path.join(root, "session/state"),
    XDG_CONFIG_HOME: path.join(root, "session/config"),
  }
  const own = path.join(root, "beta")
  expect(await start("beta", session)).toEqual({
    data: path.join(own, "xdg-data"),
    cache: path.join(own, "xdg-cache"),
    state: path.join(own, "xdg-state"),
    // Electron and the next launch read this one as the session set it (preferAppEnv).
    config: session.XDG_CONFIG_HOME,
    local: {
      config: path.join(own, "xdg-config", "vector"),
      state: path.join(own, "xdg-state", "vector"),
      data: path.join(own, "xdg-data", "vector"),
    },
  })
})

test("the published app goes on using the folders the session sets", async () => {
  const session = {
    XDG_DATA_HOME: path.join(root, "session/data"),
    XDG_CONFIG_HOME: path.join(root, "session/config"),
  }
  const own = path.join(root, "prod")
  expect(await start("prod", session)).toEqual({
    data: session.XDG_DATA_HOME,
    cache: path.join(own, "xdg-cache"),
    state: path.join(own, "xdg-state"),
    config: session.XDG_CONFIG_HOME,
    local: {
      config: path.join(session.XDG_CONFIG_HOME, "vector"),
      state: path.join(own, "xdg-state", "vector"),
      data: path.join(session.XDG_DATA_HOME, "vector"),
    },
  })
})
