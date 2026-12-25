// Data for Settings › Environment & servers, Repository trust and Spend limits (U40B): the saved servers and their
// health, the engine's trust answers, and a stand-in for the desktop's spend ledger, keychain and WSL servers. Fakes
// only: `build-box.local` and `spare-box.local` are answered here and never reached, and nothing is paid or installed.
//
// What the fakes are asked is written down on `window.settingsFake.calls` as [name, ...arguments]. The ledger, the
// keychain and the default server outlive a reload, as the desktop's do.

import type { Page, Route } from "@playwright/test"
import { minutes, projects, type Scenario } from "./base"
import settingsScenario from "./settings"

export type ServersState =
  /** This computer (default) and build-box, offline, with a saved password. */
  | "board"
  /** The same at an https address. */
  | "offline"
  /** build-box answers, to its saved password only. */
  | "online"
  /** build-box answers whatever the password. */
  | "lenient"
  /** build-box has a username and no password. */
  | "open"
  /** build-box waits for its first health check. */
  | "checking"
  /** This computer alone: no search field. */
  | "single"

export type TrustState =
  /** Not trusted, with settings of its own (the board). */
  | "untrusted"
  /** Not trusted, with nothing of its own: the person's language servers and formatters are off in it. */
  | "tools"
  | "trusted"
  /** Trusted, and taking that back fails. */
  | "revoke-fails"
  /** Trusted by the owner, for somebody else, who may not take it back. */
  | "trusted-guest"
  /** Trusted while work runs in it, so nothing is loaded yet. */
  | "trusted-later"
  /** Trust was withdrawn while work runs in it. */
  | "withdrawn"
  /** Nothing to trust. */
  | "none"
  /** The engine runs with its own switch that leaves repository settings off. */
  | "pure"
  /** Not the owner: only the owner may trust it. */
  | "guest"
  | "loading"
  /** The engine cannot say. */
  | "error"
  /** Trusting it fails: the approval is not saved. */
  | "approve-fails"
  /** Trusting it is refused: its settings changed after they were read. */
  | "approve-refused"
  /** The open session runs in an agent's own folder, which is trusted apart from its repository. */
  | "two-folders"
  /** No repository was ever opened. Start this one on `paths.home`. */
  | "no-repository"

export type SpendState =
  | "board"
  /** No caps, nothing spent, no runs. */
  | "empty"
  /** Three runs reported no usage. */
  | "unmeasured"
  | "loading"
  /** The ledger cannot be read. */
  | "read-fails"
  /** The first save takes longer than the ones after it. */
  | "slow"
  /** Saving is refused by the ledger. */
  | "save-fails"
  /** No ledger, as in a web build. */
  | "web"

export type SettingsServersOptions = {
  servers?: ServersState
  /** Saved passwords live in the desktop's keychain, not in the app's list. It can refuse to read, or never answer. */
  keychain?: boolean | "fails" | "waits"
  /** Windows: two WSL servers, one stopped and one with an old Vector. */
  wsl?: boolean
  trust?: TrustState
  spend?: SpendState
}

type Options = Parameters<typeof settingsScenario>[0] & SettingsServersOptions

/** What build-box was saved with. No test may ever find the password on the page. */
export const SAVED = { username: "vector", password: "saved-Pa55-build-box" }
/** As the board writes it. The app's content policy lets it reach plain HTTP on this computer only, so it is offline. */
export const BUILD_BOX = "http://build-box.local:4096"
/** Where build-box is saved in the states it answers in. */
export const BUILD_BOX_ONLINE = "https://build-box.local:4096"
/** Answers without a password: an address to add, or to move build-box to. */
export const SPARE_BOX = "https://spare-box.local:4096"
export const THIS_COMPUTER = `http://127.0.0.1:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`

const SERVER_KEY = "vector.global.dat:server"
const open = projects[0]!
/** The boards write the repository's folder as ~/code/vector; the sample's own is ~/vector. */
export const TRUST_WORKSPACE = "/Users/you/code/vector"
export const AGENT_WORKSPACE =
  "/Users/you/.vector/parallel-workspace-runs/6f1c2a40-0b7e-4c55-9a31-2d8f4e7b9c10/workspace"

const buildBox = (options: SettingsServersOptions) =>
  ["online", "lenient", "offline"].includes(options.servers ?? "") ? BUILD_BOX_ONLINE : BUILD_BOX

// `*` does not stand for the Authorization header, which a server with a password is asked with.
const reply = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, *" },
    body: JSON.stringify(body),
  })

const trustStatus = (state: TrustState, workspace = TRUST_WORKSPACE) => {
  const base = { workspace, trusted: false, ignored: true, settings: true, approvable: true }
  if (state === "tools") return { ...base, settings: false }
  if (state === "trusted" || state === "revoke-fails") return { ...base, trusted: true, ignored: false }
  if (state === "trusted-guest") return { ...base, trusted: true, ignored: false, approvable: false }
  if (state === "trusted-later") return { ...base, trusted: true }
  if (state === "withdrawn") return { ...base, revoked: true }
  if (state === "none") return { ...base, ignored: false, settings: false }
  if (state === "pure") return { ...base, ignored: false }
  if (state === "guest") return { ...base, approvable: false }
  return base
}

async function routeTrust(page: Page, state: TrustState) {
  // Kept here, outside the page, so an answer is still there after a reload.
  const approved = new Set<string>()
  const revoked = new Set<string>()
  await page.route(/\/config\/trust(?:\/revoke)?(?:\?|$)/, async (route) => {
    const request = route.request()
    const directory =
      new URL(request.url()).searchParams.get("directory") ??
      decodeURIComponent(request.headers()["x-vector-directory"] ?? open.directory)
    const workspace = directory === open.directory ? TRUST_WORKSPACE : directory
    if (request.method() === "OPTIONS") return reply(route, {})
    if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/revoke")) {
      if (state === "revoke-fails") return reply(route, { error: "The approval could not be withdrawn." }, 500)
      approved.delete(workspace)
      revoked.add(workspace)
      return reply(route, trustStatus("untrusted", workspace))
    }
    if (request.method() === "POST") {
      if (state === "approve-fails") return reply(route, { error: "The approval could not be saved." }, 500)
      if (state !== "approve-refused") approved.add(workspace)
      revoked.delete(workspace)
    }
    if (state === "loading") return
    if (state === "error") return reply(route, { error: "Unavailable" }, 500)
    if (revoked.has(workspace)) return reply(route, trustStatus("untrusted", workspace))
    if (approved.has(workspace)) return reply(route, trustStatus("trusted", workspace))
    // Only the open repository holds anything back, and with two folders only the agent's own.
    if (state === "two-folders")
      return reply(route, trustStatus(workspace === AGENT_WORKSPACE ? "tools" : "trusted", workspace))
    return reply(route, directory === open.directory ? trustStatus(state) : trustStatus("none", workspace))
  })
}

async function routeServers(page: Page, state: ServersState) {
  // Any other call to a made-up host is answered here too, so it never leaves this machine.
  await page.route(/^https?:\/\/(?:build|spare)-box\.local(?::\d+)?\//, (route) => {
    const request = route.request()
    if (request.method() === "OPTIONS") return reply(route, {})
    if (!/\/global\/health(?:\?|$)/.test(request.url())) return reply(route, { error: "Offline" }, 503)
    if (new URL(request.url()).hostname === "spare-box.local") return reply(route, { healthy: true, version: "2.0.0" })
    if (state === "checking") return
    if (state !== "online" && state !== "lenient") return reply(route, { error: "Offline" }, 503)
    const expected = `Basic ${Buffer.from(`${SAVED.username}:${SAVED.password}`).toString("base64")}`
    if (state === "online" && request.headers().authorization !== expected)
      return reply(route, { error: "Unauthorized" }, 401)
    return reply(route, { healthy: true, version: "2.0.0" })
  })
  await page.route(new RegExp(`^${THIS_COMPUTER.replaceAll(".", "\\.")}/global/health(?:\\?|$)`), (route) =>
    reply(route, { healthy: true, version: "2.0.0" }),
  )
}

const limits = {
  interactive: { perRun: { usd: 2, warnAt: 0.8 }, perDay: { usd: 10, warnAt: 0.8 } },
  unattended: { perRun: { usd: 1, warnAt: 0.8 }, perDay: { usd: 5, warnAt: 0.8 }, perMonth: { usd: 40, warnAt: 0.8 } },
}

/** Plain data and flags for the page's side; see `installFakes`. */
const pageData = (options: Options) => ({
  keychain: options.keychain ? { [buildBox(options)]: SAVED } : undefined,
  keychainState: options.keychain,
  wsl: options.wsl === true,
  startedAt: minutes(30),
  spend: options.spend ?? "board",
  policy: options.spend === "empty" ? { interactive: {}, unattended: {} } : limits,
})

/** Runs in the page before the app. */
function installFakes(input: ReturnType<typeof pageData>) {
  const calls: unknown[][] = []
  Object.assign(window, { settingsFake: { calls } })
  const kept = <T>(name: string, first: T) => {
    const key = `vector.e2e.settings.${name}`
    return {
      get: () => JSON.parse(localStorage.getItem(key) ?? JSON.stringify(first)) as T,
      set: (value: T) => localStorage.setItem(key, JSON.stringify(value)),
    }
  }
  // The app builds its own platform object, so what only a desktop has is offered on the prototype, to it alone.
  const offer = (key: string, value: unknown) =>
    Object.defineProperty(Object.prototype, key, {
      configurable: true,
      get() {
        return this && this.platform === "web" && typeof this.openLink === "function" ? value : undefined
      },
      set(next) {
        Object.defineProperty(this, key, { configurable: true, enumerable: true, writable: true, value: next })
      },
    })

  if (input.keychain) {
    const vault = kept<Record<string, unknown>>("keychain", input.keychain)
    offer("serverCredentials", {
      get: async (url: string) => {
        if (input.keychainState === "fails") throw new Error("The saved password could not be read.")
        if (input.keychainState === "waits") await new Promise(() => {})
        return vault.get()[url] ?? null
      },
      set: async (url: string, credential: unknown) => {
        calls.push(["keychain.set", url, credential])
        vault.set({ ...vault.get(), [url]: credential })
        return true
      },
      delete: async (url: string) => {
        calls.push(["keychain.delete", url])
        vault.set(Object.fromEntries(Object.entries(vault.get()).filter((entry) => entry[0] !== url)))
      },
    })
  }

  if (input.wsl) {
    const listeners = new Set<(event: unknown) => void>()
    const check = (distro: string, version: string, matches: boolean) => ({
      distro,
      resolvedPath: "/usr/local/bin/vector",
      version,
      expectedVersion: "2.0.0",
      matchesRequired: matches,
      error: null,
    })
    const wsl = {
      state: {
        runtime: { available: true, version: "2.4.0", error: null },
        installed: [
          { name: "Ubuntu", version: 2, isDefault: true },
          { name: "Debian", version: 2, isDefault: false },
        ],
        online: [],
        distroProbes: {},
        vectorChecks: { Ubuntu: check("Ubuntu", "2.0.0", true), Debian: check("Debian", "1.99.100", false) },
        pendingRestart: false,
        servers: [
          { config: { id: "wsl:Ubuntu", distro: "Ubuntu" }, runtime: { kind: "stopped" } },
          { config: { id: "wsl:Debian", distro: "Debian" }, runtime: { kind: "starting" } },
        ],
        job: null as unknown,
      },
    }
    const change = (next: Partial<typeof wsl.state>) => {
      wsl.state = { ...wsl.state, ...next }
      listeners.forEach((listener) => listener({ type: "state", state: wsl.state }))
    }
    const note = (name: string) => async (argument?: unknown) => {
      calls.push([`wsl.${name}`, ...(argument === undefined ? [] : [argument])])
    }
    offer("wslServers", {
      getState: async () => wsl.state,
      subscribe: (listener: (event: unknown) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      ...Object.fromEntries(
        [
          "probeRuntime",
          "refreshDistros",
          "installWsl",
          "installDistro",
          "probeAddable",
          "openTerminal",
          "addServer",
        ].map((name) => [name, note(name)]),
      ),
      startServer: note("startServer"),
      installVector: async (distro: string) => {
        calls.push(["wsl.installVector", distro])
        change({ job: { kind: "install-vector", distro, startedAt: input.startedAt } })
      },
      removeServer: async (id: string) => {
        calls.push(["wsl.removeServer", id])
        change({ servers: wsl.state.servers.filter((item) => item.config.id !== id) })
      },
    })
  }

  if (input.spend === "web") return
  const policy = kept("spend", input.policy)
  const waits = () =>
    input.spend === "read-fails"
      ? Promise.reject(new Error("The spend ledger could not be read."))
      : new Promise<never>(() => {})
  const unread = input.spend === "loading" || input.spend === "read-fails"
  const total = (costUsd: number, runs: number, codium: boolean, unmeasuredRuns: number) => ({
    costUsd,
    tokens: 0,
    runs,
    unmeasuredRuns,
    ...(codium ? { billing: "codium" } : {}),
  })
  const empty = input.spend === "empty"
  const unmeasured = input.spend === "unmeasured" ? 3 : 0
  // Local time, so a row reads the same in every time zone.
  const run = (id: string, model: string, source: string, at: Date, rest: Record<string, unknown>) => ({
    id,
    runId: id,
    projectPath: "/Users/you/vector",
    provider: "company",
    model,
    source,
    at: at.toISOString(),
    ...rest,
  })
  const codium = { provider: "vector-plan", billing: "codium" }
  const runs = [
    run("1", "Codium Auto", "session", new Date(2026, 10, 20, 14, 14), codium),
    run("2", "coder-large", "session", new Date(2026, 10, 20, 11, 2), { costUsd: 0.21, tokens: 4200 }),
    run("3", "coder-medium", "scheduled", new Date(2026, 10, 20, 2, 0), { costUsd: 0, tokens: 900 }),
    run("4", "Codium Auto", "parallel", new Date(2026, 10, 19, 16, 40), codium),
    ...(unmeasured ? [run("5", "coder-small", "session", new Date(2026, 10, 19, 9, 5), {})] : []),
  ]
  const spendLimits = {
    limits: async () => (unread ? waits() : policy.get()),
    status: async () =>
      unread
        ? waits()
        : {
            at: new Date().toISOString(),
            day: "2026-11-20",
            month: "2026-11",
            all: {
              day: empty ? total(0, 0, false, 0) : total(0.38, 2, true, 0),
              month: empty ? total(0, 0, false, 0) : total(4.12, 18, true, unmeasured),
            },
            policy: policy.get(),
          },
    recent: async (limit?: number) => {
      calls.push(["spend.recent", limit])
      if (unread) return waits()
      return empty ? [] : runs
    },
    setLimits: async (next: Record<string, unknown>) => {
      calls.push(["spend.setLimits", next])
      if (input.spend === "save-fails") throw new Error("Vector could not write the limits.")
      const first = calls.filter((call) => call[0] === "spend.setLimits").length === 1
      if (input.spend === "slow") await new Promise((done) => setTimeout(done, first ? 900 : 100))
      policy.set({ ...policy.get(), ...next })
      return policy.get()
    },
  }
  Object.assign(window, { api: { ...(window as { api?: object }).api, spendLimits } })
}

const savedServers = (options: Options) => {
  const computer = { type: "http", displayName: "This Mac", http: { url: THIS_COMPUTER, username: "vector" } }
  if (options.servers === "single") return [computer]
  const password = options.servers === "open" || options.keychain ? {} : { password: SAVED.password }
  return [
    computer,
    { type: "http", displayName: "build-box", http: { url: buildBox(options), username: SAVED.username, ...password } },
  ]
}

export default function scenario(options: Options = {}): Scenario {
  const inner = settingsScenario(options)
  const trust = options.trust ?? "untrusted"
  const none = trust === "no-repository"
  const agent = trust === "two-folders"
  const saved = JSON.parse(inner.storage[SERVER_KEY] ?? "{}") as Record<string, unknown>
  const sessions = none
    ? []
    : inner.mock.sessions.map((row) =>
        agent && row.id === inner.sessionID ? { ...row, directory: AGENT_WORKSPACE } : row,
      )
  return {
    ...inner,
    mock: { ...inner.mock, sessions },
    storage: {
      ...inner.storage,
      [SERVER_KEY]: JSON.stringify({
        ...saved,
        ...(none ? { projects: {}, lastProject: {} } : {}),
        list: savedServers(options),
      }),
      "vector.settings.dat:defaultServerUrl": THIS_COMPUTER,
      // Asked about once and left as it is, so the question does not open over the page.
      "vector.global.dat:project-trust": JSON.stringify({
        answers: Object.fromEntries(
          [open.directory, TRUST_WORKSPACE, AGENT_WORKSPACE].map((path) => [`local\u0000${path}`, "dismissed"]),
        ),
      }),
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      // sidebar.ts answers the list from its own rows, so changed ones are answered here.
      if (none || agent)
        await page.route(/\/session(?:\?|$)/, (route) => {
          if (route.request().method() !== "GET" || !["fetch", "xhr"].includes(route.request().resourceType()))
            return route.fallback()
          const directory = new URL(route.request().url()).searchParams.get("directory")
          return reply(
            route,
            sessions.filter((row) => !directory || (row as { directory?: string }).directory === directory),
          )
        })
      // The engine lists an agent's folder among its repository's worktrees, which is how the app knows the repository.
      if (agent)
        await page.route(/\/project(?:\?|$)/, async (route) => {
          if (!["fetch", "xhr"].includes(route.request().resourceType())) return route.fallback()
          return reply(
            route,
            projects.map((project, index) => ({
              id: project.id,
              worktree: project.directory,
              vcs: "git",
              name: project.name,
              time: { created: 1, updated: 1 },
              sandboxes: index === 0 ? [AGENT_WORKSPACE] : [],
            })),
          )
        })
      if (none)
        await page.route(/\/project(?:\?|$)/, (route) =>
          ["fetch", "xhr"].includes(route.request().resourceType()) ? reply(route, []) : route.fallback(),
        )
      // The app opens a new session in the engine's own folder, so that one is no repository either.
      if (none)
        await page.route(/\/path(?:\?|$)/, (route) =>
          ["fetch", "xhr"].includes(route.request().resourceType())
            ? reply(route, { state: "", config: "", worktree: "", directory: "", home: "/Users/you" })
            : route.fallback(),
        )
      await routeServers(page, options.servers ?? "board")
      await routeTrust(page, trust)
      await page.addInitScript(installFakes, pageData(options))
    },
  }
}
