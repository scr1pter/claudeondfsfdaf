import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { ServerConnection as Connection } from "@/context/server"
import type { ZdrReader } from "@/features/zdr/use-zdr"

// What a conversation reads of zero data retention, on the app's own server contexts: two engines, one of them the
// selected server and the other the conversation's (app.tsx mounts its route's contexts this way). Only the network is
// a stand-in, so what the reader makes of a refused, broken or missing answer is what the app makes of it.
const compiler = createRequire(createRequire(import.meta.url).resolve("vite-plugin-solid"))
const babel = compiler("@babel/core") as {
  transformSync(source: string, options: object): { code?: string | null } | null
}
Bun.plugin({
  name: "app Solid DOM fixture",
  setup(build) {
    build.onLoad({ filter: /packages[\\/](app|ui)[\\/]src[\\/].*\.tsx$/ }, async (args) => ({
      contents:
        babel.transformSync(await Bun.file(args.path).text(), {
          filename: args.path,
          babelrc: false,
          configFile: false,
          parserOpts: { plugins: ["typescript", "jsx"] },
          presets: [[compiler.resolve("babel-preset-solid"), { generate: "dom", hydratable: false }]],
        })?.code ?? "",
      loader: "ts",
    }))
  },
})

type Answer = () => Response | Promise<Response>
const json =
  (body: unknown, status = 200): Answer =>
  () =>
    Response.json(body, { status })
const html = () => new Response("<!doctype html><title>Vector</title>", { headers: { "content-type": "text/html" } })
const refusedConnection = () => Promise.reject(new TypeError("fetch failed"))
const policy = (enabled: boolean): Answer =>
  json({
    enabled,
    web: false,
    attested: [],
    forced: false,
    locked: false,
    held: [],
    problems: [],
    unreadable: [],
    legacy: [],
    review: { privacy: "zdr", attested: [] },
    models: [],
  })
const flags: Answer = json({ backgroundSubagents: true, zeroDataRetention: true })

const here = "127.0.0.1:4001"
const there = "127.0.0.1:4002"
const connection = (host: string): Connection.Any => ({ type: "http", http: { url: `http://${host}` } })
/** What each engine answers; anything else it is asked gets an empty answer. */
const engines: Record<string, { zdr: Answer; capabilities: Answer; health: Answer }> = {}
const asked: string[] = []
/** The prompts each engine took. */
const prompts: string[] = []
/** What went to vectordev.ai's own services, which the web app reaches at its own origin. */
const services: string[] = []
/** The page's route: a conversation's names its server. */
const route: { serverKey?: string } = {}
const SESSION = {
  id: "ses_1",
  title: "Report",
  directory: "/repo",
  projectID: "prj_1",
  time: { created: 1, updated: 1 },
}
/** What a conversation's folder loads; everything else is an empty object. */
const folder: Record<string, unknown> = {
  "/project": [],
  "/project/current": { id: "prj_1", worktree: "/repo", sandboxes: [] },
  "/path": { directory: "/repo", worktree: "/repo", home: "/home/me", state: "/state", config: "/config" },
  "/provider": { all: [], default: {}, connected: [] },
  "/agent": [{ name: "build", mode: "primary", permission: [], options: {} }],
  "/command": [],
  "/permission": [],
  "/question": [],
  "/experimental/reference": [],
  "/session": [SESSION],
  "/session/ses_1": SESSION,
  "/session/ses_1/message": [],
}
const network = async (input: Request | string | URL) => {
  const url = new URL(input instanceof Request ? input.url : input, "http://app.test")
  if (url.host === "app.test") {
    services.push(url.pathname)
    return Response.json({ reply: "Open Settings.", delivered: true })
  }
  const engine = engines[url.host]!
  if (url.pathname.endsWith("/prompt_async")) {
    prompts.push(url.host)
    return new Response(null, { status: 204 })
  }
  if (url.pathname === "/zdr" || url.pathname === "/experimental/capabilities") asked.push(`${url.host}${url.pathname}`)
  if (url.pathname === "/zdr") return engine.zdr()
  if (url.pathname === "/experimental/capabilities") return engine.capabilities()
  if (url.pathname === "/global/health") return engine.health()
  if (url.pathname.endsWith("/event")) return new Promise<Response>(() => {})
  return Response.json(folder[url.pathname] ?? {})
}

const cleanups: (() => void)[] = []
let modules: Awaited<ReturnType<typeof load>>

async function load() {
  return {
    solid: await import("solid-js"),
    web: await import("solid-js/web"),
    query: await import("@tanstack/solid-query"),
    server: await import("@/context/server"),
    global: await import("@/context/global"),
    settings: await import("@/context/settings"),
    sdk: await import("@/context/server-sdk"),
    sync: await import("@/context/server-sync"),
    zdr: await import("@/features/zdr/use-zdr"),
    dialog: await import("@vectordevai/ui/context/dialog"),
    queue: await import("@/features/followup/followup-queue"),
    store: await import("@/features/followup/followup-store"),
    screen: await import("@/features/zdr/on-screen"),
    hold: await import("@/features/zdr/zdr-hold"),
    help: await import("@/features/help/help-panel"),
    report: await import("@/components/dialog-report-bug"),
  }
}

const fetch = globalThis.fetch

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  // The event stream uses the page's own fetch; no test here may reach a real server.
  Object.defineProperty(globalThis, "fetch", { value: network, configurable: true, writable: true })
  mock.module("@/context/platform", () => ({ usePlatform: () => ({ platform: "web", fetch: network }) }))
  mock.module("@solidjs/router", () => ({
    useNavigate: () => () => undefined,
    useParams: () => route,
    useLocation: () => ({ pathname: route.serverKey ? "/session" : "/" }),
    useSearchParams: () => [{}, () => undefined],
  }))
  mock.module("@/context/tabs", () => ({ useTabs: () => ({ store: [] }) }))
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  modules = await load()
}
beforeEach(() => {
  for (const host of [here, there])
    engines[host] = { zdr: policy(false), capabilities: flags, health: json({ healthy: true, version: "9.9.9" }) }
  asked.length = 0
  prompts.length = 0
  services.length = 0
  delete route.serverKey
})
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  localStorage.clear()
})
afterAll(() => {
  Object.defineProperty(globalThis, "fetch", { value: fetch, configurable: true, writable: true })
  Bun.plugin.clearAll()
  mock.restore()
})

/**
 * A conversation on the second server, while the first one is selected. `selected` is what is mounted outside any
 * conversation instead, as Settings and the help panel are: app.tsx gives it no server of its own.
 */
function open(options: { selected?: boolean } = {}) {
  const component = modules.solid.createComponent
  const [chosen, setServer] = modules.solid.createSignal(connection(there))
  const server = options.selected ? undefined : chosen
  const page: { reader?: ZdrReader } = {}
  cleanups.push(
    modules.web.render(
      () =>
        component(modules.query.QueryClientProvider, {
          client: new modules.query.QueryClient(),
          get children() {
            return component(modules.server.ServerProvider, {
              defaultServer: modules.server.ServerConnection.key(connection(here)),
              servers: [connection(here), connection(there)],
              get children() {
                return component(modules.global.GlobalProvider, {
                  get children() {
                    return component(modules.sdk.ServerSDKProvider, {
                      server,
                      get children() {
                        return component(modules.sync.ServerSyncProvider, {
                          server,
                          get children() {
                            page.reader = modules.zdr.useZdrStatus(
                              options.selected ? {} : { sdk: modules.sdk.useServerSDK() },
                            )
                            return null
                          },
                        })
                      },
                    })
                  },
                })
              },
            })
          },
        }),
      document.createElement("div"),
    ),
  )
  return { reader: page.reader!, setServer }
}

/** Waits until the reader has an answer, or could not get one. */
async function settled(reader: ZdrReader) {
  while (reader.answer() === "reading") await Bun.sleep(5)
  return reader.answer()
}

test("a conversation's policy is its own server's, not the selected one's", async () => {
  engines[there]!.zdr = policy(true)
  const page = open()
  expect(await settled(page.reader)).toBe("known")
  expect(page.reader.status()?.enabled).toBe(true)
  expect(page.reader.hold()).toBe("on")
  expect(await page.reader.holdNow()).toBe("on")
  expect(asked.filter((url) => url === `${here}/zdr`)).toEqual([])
})

test("outside a conversation the policy is the selected server's", async () => {
  engines[here]!.zdr = policy(true)
  const page = open({ selected: true })
  expect(await settled(page.reader)).toBe("known")
  expect(page.reader.status()?.enabled).toBe(true)
  expect(await page.reader.holdNow()).toBe("on")
  expect(asked.filter((url) => url === `${there}/zdr`)).toEqual([])
})

test("a selected server that fails holds nothing in a conversation on one that answers", async () => {
  engines[here] = { zdr: json({}, 500), capabilities: refusedConnection, health: refusedConnection }
  const page = open()
  expect(await settled(page.reader)).toBe("known")
  expect(await page.reader.known()).toBe(true)
  expect(page.reader.hold()).toBeUndefined()
  expect(await page.reader.holdNow()).toBeUndefined()
})

test("another server's answer is dropped the moment the conversation is on another server", async () => {
  engines[there]!.zdr = policy(true)
  const page = open()
  await settled(page.reader)
  expect(page.reader.hold()).toBe("on")

  const answer = Promise.withResolvers<Response>()
  engines[here]!.zdr = () => answer.promise
  page.setServer(connection(here))
  await Bun.sleep(20)
  expect(page.reader.answer()).toBe("reading")
  expect(page.reader.status()).toBeUndefined()
  expect(page.reader.hold()).toBe("unknown")

  answer.resolve(await policy(false)())
  expect(await settled(page.reader)).toBe("known")
  expect(page.reader.status()?.enabled).toBe(false)
})

for (const [name, answer] of [
  ["a server error", json({}, 500)],
  ["a refusal", json({}, 401)],
  ["a web page", html],
  ["another service's answer", json({ status: "ok" })],
  ["no answer", refusedConnection],
] as const)
  test(`${name} instead of the engine's flags does not read as zero data retention off`, async () => {
    engines[there] = { ...engines[there]!, zdr: json({}, 502), capabilities: answer }
    const page = open()
    expect(await settled(page.reader)).toBe("failed")
    expect(page.reader.hold()).toBe("unknown")
    expect(await page.reader.known()).toBe(false)

    // The next Enter reads the flags again.
    asked.length = 0
    engines[there].capabilities = json({ backgroundSubagents: true })
    expect(await page.reader.known()).toBe(true)
    expect(page.reader.hold()).toBeUndefined()
    expect(asked).toContain(`${there}/experimental/capabilities`)
  }, 30_000)

test("an engine whose flags could not be read still says zero data retention is on", async () => {
  engines[there] = { ...engines[there]!, zdr: policy(true), capabilities: json({}, 500) }
  const page = open()
  expect(await settled(page.reader)).toBe("known")
  expect(page.reader.status()?.enabled).toBe(true)
  expect(page.reader.hold()).toBe("on")
})

test("an engine that says it is from before the flags has no zero data retention", async () => {
  engines[there] = { zdr: html, capabilities: html, health: json({ healthy: true, version: "1.99.2" }) }
  const page = open()
  expect(await settled(page.reader)).toBe("known")
  expect(page.reader.hold()).toBeUndefined()
})

/** The app's queue, with one message saved from earlier for a conversation on the second server. */
async function openQueue() {
  const store = modules.store.createFollowupStore({ backend: modules.store.followupBackend({ platform: "web" }) })
  const server = modules.server.ServerConnection.key(connection(there))
  await store.update(server, SESSION.id, () => ({
    items: [
      {
        id: "item_1",
        sessionID: SESSION.id,
        sessionDirectory: SESSION.directory,
        prompt: [{ type: "text", content: "Summarize the report", start: 0, end: 20 }],
        context: [],
        agent: "build",
        model: { providerID: "acme", modelID: "coder" },
        replied: true,
      },
    ],
  }))
  store.close()

  const component = modules.solid.createComponent
  const page: { followups?: ReturnType<typeof modules.queue.useFollowups> } = {}
  const Shown = () => {
    page.followups = modules.queue.useFollowups()
    // Without Web Locks only the conversation on screen drains.
    page.followups.showing(server, SESSION.id)
    return null
  }
  cleanups.push(
    modules.web.render(
      () =>
        component(modules.query.QueryClientProvider, {
          client: new modules.query.QueryClient(),
          get children() {
            return component(modules.server.ServerProvider, {
              defaultServer: modules.server.ServerConnection.key(connection(here)),
              servers: [connection(here), connection(there)],
              get children() {
                return component(modules.global.GlobalProvider, {
                  get children() {
                    return component(modules.dialog.DialogProvider, {
                      get children() {
                        return component(modules.settings.SettingsProvider, {
                          get children() {
                            return component(modules.queue.FollowupQueueProvider, {
                              get children() {
                                return component(Shown, {})
                              },
                            })
                          },
                        })
                      },
                    })
                  },
                })
              },
            })
          },
        }),
      document.createElement("div"),
    ),
  )
  return { items: () => page.followups!.items(server, SESSION.id) }
}

async function until(done: () => boolean, ms = 5_000) {
  const end = Date.now() + ms
  while (!done() && Date.now() < end) await Bun.sleep(10)
  expect(done()).toBe(true)
}

test("a queue saved from earlier sends itself only once its own server has said what zero data retention allows", async () => {
  const answer = Promise.withResolvers<void>()
  engines[there]!.zdr = () => answer.promise.then(policy(false))
  const queue = await openQueue()
  // The server is healthy and the folder loads at once; only the answer is missing.
  await Bun.sleep(1_000)
  expect(prompts).toEqual([])
  expect(asked).toContain(`${there}/zdr`)
  expect(queue.items()).toHaveLength(1)

  answer.resolve()
  await until(() => prompts.length > 0)
  expect(prompts).toEqual([there])
  await until(() => queue.items().length === 0)
})

/** The help panel and the bug report as the layout mounts them: the first server selected, the page on `route`'s. */
function openHelp() {
  const component = modules.solid.createComponent
  const root = document.body.appendChild(document.createElement("div"))
  const Layout = () => {
    modules.screen.followServer()
    const engines = modules.screen.useEngines()
    return [
      component(modules.help.HelpPanel, { open: true, onClose: () => undefined }),
      component(modules.report.DialogReportBug, {
        open: true,
        onClose: () => undefined,
        hold: () => modules.hold.holdAll(engines),
      }),
    ]
  }
  const dispose = modules.web.render(
    () =>
      component(modules.query.QueryClientProvider, {
        client: new modules.query.QueryClient(),
        get children() {
          return component(modules.server.ServerProvider, {
            defaultServer: modules.server.ServerConnection.key(connection(here)),
            servers: [connection(here), connection(there)],
            get children() {
              return component(modules.global.GlobalProvider, {
                get children() {
                  return component(modules.sdk.ServerSDKProvider, {
                    get children() {
                      return component(modules.sync.ServerSyncProvider, {
                        get children() {
                          return component(Layout, {})
                        },
                      })
                    },
                  })
                },
              })
            },
          })
        },
      }),
    root,
  )
  cleanups.push(() => {
    dispose()
    root.remove()
  })
  const press = (label: string) =>
    [...root.querySelectorAll("button")].find((button) => button.textContent?.trim() === label)!.click()
  return {
    text: () => root.textContent ?? "",
    /** Asks the first suggestion, then sends a report. */
    send: () => {
      press("How do I run agents in parallel?")
      const box = root.querySelector<HTMLTextAreaElement>('[aria-label="Bug report"]')!
      box.value = "It broke on secret code"
      box.dispatchEvent(new InputEvent("input", { bubbles: true }))
      press("Report")
    },
  }
}

test("a help question and a bug report ask the server of the conversation on screen too", async () => {
  route.serverKey = btoa(modules.server.ServerConnection.key(connection(there)))
  for (const answer of [policy(true), json({}, 500)]) {
    engines[there]!.zdr = answer
    const page = openHelp()
    page.send()
    await until(() => page.text().includes("The help assistant") && page.text().includes("Sending a bug report"))
    expect(asked).toContain(`${there}/zdr`)
    expect(services).toEqual([])
    cleanups.splice(0).forEach((cleanup) => cleanup())
  }
})

test("a help question and a bug report go once every server they may be about says it is off", async () => {
  route.serverKey = btoa(modules.server.ServerConnection.key(connection(there)))
  const answer = Promise.withResolvers<void>()
  engines[there]!.zdr = () => answer.promise.then(policy(false))
  openHelp().send()
  await until(() => asked.includes(`${there}/zdr`))
  await Bun.sleep(50)
  expect(services).toEqual([])
  answer.resolve()
  await until(() => services.length === 2)
  expect(services.toSorted()).toEqual(["/api/help/chat", "/api/support/bug-report"])
})
