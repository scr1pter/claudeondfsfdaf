// The first run's dialogs (U30A), on top of the new session's first run: providers to connect, folders to open, a
// repository that asks for trust, and the desktop app's own bridges (the Vector account and GitHub), which a web build
// does not have. Fakes only: no key, no account and no address here is real.

import type { Page, Route } from "@playwright/test"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { base64Encode } from "@vectordevai/core/util/encode"
import { NOW, projects, type Scenario } from "./base"
import newSession, { HOME, type NewSessionOptions } from "./new-session"

export type OnboardingOptions = NewSessionOptions & {
  /** The engine's catalogue has providers to connect. The first one has two ways in. */
  providers?: boolean
  /** Codium is connected. The account's name and plan come from the sample (signature/data/sample.ts). */
  codium?: boolean
  /** The repository `vector` is open; with "ask" its own settings still wait for trust. */
  repository?: boolean | "ask"
  /** Vector Local is on. */
  local?: boolean
  /** The engine's computer runs Windows. */
  windows?: boolean
  /** The desktop app: the account bridge, and GitHub signed in or not. */
  desktop?: { account?: "out" | "pending"; github?: "in" | "out" }
}

export const PROVIDERS = [
  { id: "google", name: "Provider V1" },
  { id: "openrouter", name: "Provider B" },
  { id: "vercel", name: "Provider C" },
  { id: "acme", name: "Acme" },
  { id: "zenith", name: "Zenith" },
]
export const SIGN_IN = { url: "https://example.com/device", code: "K7PQ-3XWM" }
export const REPOSITORY = { ...projects[0]!, directory: `${HOME}/code/vector` }

const FOLDERS: Record<string, string[]> = {
  "/": ["Users", "locked"],
  [HOME]: [".config", "code", "Documents"],
  [`${HOME}/code`]: ["vector", "vectordev.ai", "notes"],
  [`${HOME}/code/notes`]: [],
  [`${HOME}/code/vector`]: [],
  [`${HOME}/code/vectordev.ai`]: [],
  [`${HOME}/Documents`]: [],
  // A link: the engine leaves it out of the list it is in and reads it when it is asked for.
  [`${HOME}/linked`]: ["inside"],
  // Below "/locked", which cannot be read itself.
  "/locked/shared": [],
}
const BRANCHES = ["vector", "vectordev.ai"]

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })
const data = (route: Route) =>
  route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())
const query = (route: Route, key: string) => new URL(route.request().url()).searchParams.get(key) ?? ""

/** What the page asked the desktop's bridges for, in order: `[name, argument]`. */
export const bridgeCalls = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as { __bridge: [string, unknown?][] }).__bridge)

/** Tells the page about the account, as the desktop does once the browser has answered. */
export const setAccount = (page: Page, status: { authenticated: boolean; pending: boolean; name?: string }) =>
  page.evaluate((next) => (globalThis as unknown as { __account: (value: unknown) => void }).__account(next), status)

/**
 * Runs in the page before the app. The account bridge belongs to the platform object the desktop's renderer builds, so
 * `setup` hands it to the web entry; GitHub's is on `window.api`, where the app looks for it.
 */
function bridges(input: NonNullable<OnboardingOptions["desktop"]>) {
  const calls: [string, unknown?][] = []
  const listeners = new Set<(value: unknown) => void>()
  const state = {
    account: { authenticated: false, pending: input.account === "pending" } as unknown,
    github: input.github === "in",
    progress: undefined as ((event: unknown) => void) | undefined,
    finish: undefined as ((result: unknown) => void) | undefined,
  }
  const account = (value: unknown) => {
    state.account = value
    listeners.forEach((listener) => listener(value))
    return value
  }
  const call = (name: string, argument?: unknown) => void calls.push(argument === undefined ? [name] : [name, argument])
  const repo = (name: string, hidden = false) => ({
    owner: "you",
    name,
    fullName: `you/${name}`,
    private: hidden,
    htmlUrl: `https://github.com/you/${name}`,
  })
  Object.assign(globalThis, {
    __bridge: calls,
    __account: account,
    __clone: (event: { progress?: unknown; result?: unknown }) => {
      if (event.progress) state.progress?.(event.progress)
      if (event.result) state.finish?.(event.result)
    },
    __github: () => state.finish?.({ ok: true, login: "you" }),
    __platform: {
      platform: "desktop",
      os: "macos",
      openDirectoryPickerDialog: async () => {
        call("folder")
        return null
      },
      ...(input.account
        ? {
            vectorAccount: {
              status: async () => state.account,
              start: async () => {
                call("sign-in")
                return account({ authenticated: false, pending: true })
              },
              cancel: async () => {
                call("cancel")
                return account({ authenticated: false, pending: false })
              },
              logout: async () => account({ authenticated: false, pending: false }),
              onChange: (listener: (value: unknown) => void) => {
                listeners.add(listener)
                return () => listeners.delete(listener)
              },
            },
          }
        : {}),
    },
    api: {
      github: {
        detect: async () => ({ ghInstalled: false, authenticated: false, detail: "" }),
        publish: async () => ({ ok: false, log: "" }),
        auth: {
          status: async () => ({
            configured: true,
            authenticated: state.github,
            login: state.github ? "you" : undefined,
          }),
          start: async () => {
            call("github-start")
            return { userCode: "WDJB-MJHT", verificationUri: "https://github.com/login/device", expiresIn: 900 }
          },
          openVerification: async () => call("github-open"),
          complete: () => new Promise((resolve) => (state.finish = resolve)),
          cancel: async () => call("github-cancel"),
          logout: async () => undefined,
        },
        repos: { list: async () => [repo("vector"), repo("vectordev.ai"), repo("vector-hands", true)] },
        clone: {
          parent: async () => ({ path: "/Users/you/code", isDefault: true }),
          pickParent: async () => {
            call("clone-parent")
            return { path: "/Users/you/work", isDefault: false }
          },
          parse: async (text: string) => {
            const [, owner, name] = text.match(/^(?:https:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+)$/) ?? []
            return owner && name ? { ok: true, repo: { owner, name } } : { ok: false, error: "Paste a GitHub link." }
          },
          start: (request: unknown) => {
            call("clone", request)
            return new Promise((resolve) => (state.finish = resolve))
          },
          cancel: async (runId: string) => {
            call("clone-cancel", runId)
            state.finish?.({ ok: false, kind: "canceled", error: "Canceled. Nothing was left behind." })
          },
          subscribe: (listener: (event: unknown) => void) => {
            state.progress = listener
            return () => (state.progress = undefined)
          },
        },
      },
    },
  })
}

export default function scenario(options: OnboardingOptions = {}): Scenario {
  const inner = newSession({ ...options, first: true })
  const known = newSession({})
  const on = (path: string) => (options.windows ? `C:${path.replaceAll("/", "\\")}` : path)
  const directory = on(options.repository ? REPOSITORY.directory : HOME)
  const trust = { trusted: false }
  return {
    ...inner,
    directory,
    mock: {
      ...inner.mock,
      directory,
      ...(options.codium ? { provider: known.mock.provider } : {}),
      ...(options.providers
        ? {
            provider: {
              all: PROVIDERS.map((item) => ({ ...item, source: "custom", env: [], options: {}, models: {} })),
              connected: [],
              default: {},
            },
          }
        : {}),
    },
    storage: {
      ...inner.storage,
      ...(options.codium
        ? {
            "vector.global.dat:model": known.storage!["vector.global.dat:model"]!,
            // The whole month is left: the ring beside the model.
            "vector.signature.fake.codium.v1": `1 ${Date.parse("2027-12-01T12:00:00.000Z")}`,
          }
        : {}),
      ...(options.repository
        ? {
            "vector.global.dat:server": JSON.stringify({
              projects: { local: [{ worktree: directory, expanded: true }] },
              lastProject: { local: directory },
            }),
          }
        : {}),
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      if (options.local)
        await page.route(/\/local(?:\?|$)/, (route) =>
          data(route)
            ? json(route, { policy: { ...LocalPolicy.OFF, enabled: true }, locked: [], agent: false, sources: [] })
            : route.fallback(),
        )
      if (options.repository)
        await page.route(/\/project(?:\?|$)/, (route) =>
          data(route)
            ? json(route, [
                {
                  id: REPOSITORY.id,
                  worktree: directory,
                  vcs: "git",
                  name: REPOSITORY.name,
                  time: { created: NOW, updated: NOW },
                  sandboxes: [],
                },
              ])
            : route.fallback(),
        )
      // The engine's word for a folder that is no repository, as the home folder it starts in, is "/".
      const worktree = options.repository ? directory : "/"
      if (options.windows || !options.repository)
        await page.route(/\/path(?:\?|$)/, (route) =>
          data(route)
            ? json(route, { state: directory, config: directory, worktree, directory, home: on(HOME) })
            : route.fallback(),
        )
      if (options.repository === "ask")
        await page.route(
          (url) => url.pathname === "/config/trust",
          (route) => {
            if (!["fetch", "xhr"].includes(route.request().resourceType())) return route.fallback()
            if (route.request().method() === "POST") trust.trusted = true
            return json(route, {
              workspace: directory,
              trusted: trust.trusted,
              ignored: !trust.trusted,
              settings: true,
              approvable: true,
            })
          },
        )
      if (options.providers)
        await page.route(/\/provider\/auth(?:\?|$)/, (route) =>
          data(route)
            ? json(route, {
                google: [
                  { type: "api", label: "API key" },
                  { type: "oauth", label: "Browser" },
                ],
              })
            : route.fallback(),
        )
      await page.route(/\/provider\/[^/]+\/oauth\/authorize(?:\?|$)/, (route) =>
        json(route, { url: SIGN_IN.url, method: "auto", instructions: `Enter code: ${SIGN_IN.code}` }),
      )
      // The engine keeps waiting for the browser.
      await page.route(/\/provider\/[^/]+\/oauth\/callback(?:\?|$)/, () => undefined)
      await page.route(/\/file(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const asked = query(route, "directory")
        const at = options.windows ? asked.replace(/^C:/, "").replaceAll("\\", "/") : asked
        // The engine fails for a folder that is not there or that it may not read.
        if (!FOLDERS[at])
          return route.fulfill({
            status: 500,
            contentType: "application/json",
            headers: { "access-control-allow-origin": "*" },
            body: "{}",
          })
        return json(
          route,
          FOLDERS[at].map((name) => ({
            name,
            path: name,
            absolute: `${at === "/" ? "" : at}/${name}`,
            type: "directory",
            ignored: false,
          })),
        )
      })
      await page.route(/\/file\/content(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const name = query(route, "path").replace("/.git/HEAD", "")
        return json(route, { type: "text", content: BRANCHES.includes(name) ? "ref: refs/heads/main\n" : "" })
      })
      if (!options.desktop) return
      await page.addInitScript(bridges, options.desktop)
      await page.route(/\/src\/entry\.tsx(?:\?|$)/, async (route) => {
        // The dev server closes a connection it did not use for five seconds. One used again in that moment breaks: ask again.
        const response = await route.fetch({ maxRetries: 3 })
        const source = await response.text()
        if (!source.includes("void bootstrap()")) throw new Error("src/entry.tsx no longer ends in bootstrap()")
        await route.fulfill({
          response,
          body: source.replace("void bootstrap()", "Object.assign(platform, globalThis.__platform);\nvoid bootstrap()"),
        })
      })
    },
    paths: { ...inner.paths, "new-session": options.repository ? `/${base64Encode(directory)}/session` : "/" },
  }
}
