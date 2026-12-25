import { afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test"
import type { Event, Session } from "@vectordevai/sdk/v2/client"

// The server's own context over a small engine that answers the real client, so what is counted is what would be sent.
// Bun resolves Solid's server build, whose stores and effects do not react, so the browser build is named.
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)
const browserStore = "solid-js/store/dist/store.js"
const store: typeof import("solid-js/store") = await import(browserStore)
mock.module("solid-js/store", () => store)
const browserWeb = "solid-js/web/dist/web.js"
const web: typeof import("solid-js/web") = await import(browserWeb)
mock.module("solid-js/web", () => web)

type Sync = ReturnType<typeof import("./server-sync").createServerSyncContextInner>
const load: {
  sync?: typeof import("./server-sync")
  query?: typeof import("@tanstack/solid-query")
  client?: typeof import("@vectordevai/sdk/v2/client")
} = {}
const toasts: { title?: string }[] = []

beforeAll(async () => {
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/context/platform", () => ({ usePlatform: () => ({ platform: "web" }) }))
  mock.module("@/utils/toast", () => ({ showToast: (toast: { title?: string }) => void toasts.push(toast) }))
  load.client = await import("@vectordevai/sdk/v2/client")
  load.query = await import("@tanstack/solid-query")
  load.sync = await import("./server-sync")
})

const session = (id: string, directory: string, rest: Partial<Session["time"]> = {}) =>
  ({
    id,
    slug: id,
    title: id,
    directory,
    projectID: "p",
    version: "1",
    time: { created: 1, updated: 1, ...rest },
  }) as Session

function engine(sessions: Session[]) {
  const asked: URL[] = []
  const state = {
    broken: [] as string[],
    gone: [] as string[],
    /** By path: what answers instead. */
    answers: {} as Record<string, (() => Response | Promise<Response>) | undefined>,
  }
  const listeners = new Set<(event: { name: string; details: Event }) => void>()
  const answer = (url: URL) => {
    const directory = url.searchParams.get("directory") ?? ""
    // As the engine answers for a folder that was deleted.
    if (state.gone.includes(directory))
      return Response.json(
        { name: "DirectoryUnavailableError", data: { message: "The requested directory is unavailable." } },
        { status: 500 },
      )
    if (url.pathname === "/session") {
      if (state.broken.includes(directory)) return Response.json({ name: "UnknownError" }, { status: 400 })
      return Response.json(
        sessions
          .filter((item) => item.directory === directory)
          .filter((item) => url.searchParams.get("archived") !== "false" || !item.time.archived)
          .slice(0, Number(url.searchParams.get("limit") ?? 100)),
      )
    }
    if (["/permission", "/question", "/project", "/agent", "/command"].includes(url.pathname)) return Response.json([])
    if (url.pathname === "/provider") return Response.json({ all: [], connected: [], default: {} })
    return Response.json({})
  }
  const fetch = async (request: Request) => {
    const url = new URL(request.url)
    asked.push(url)
    return state.answers[url.pathname]?.() ?? answer(url)
  }
  const create = (options: object = {}) =>
    load.client!.createVectorClient({ baseUrl: "http://engine", fetch: fetch as typeof globalThis.fetch, ...options })
  const emit = (name: string, details: unknown) =>
    listeners.forEach((listener) => listener({ name, details: details as Event }))
  return {
    asked,
    state,
    emit,
    connected: () => emit("global", { type: "server.connected", properties: {} }),
    lists: () => asked.filter((url) => url.pathname === "/session"),
    sdk: {
      scope: "local",
      client: create({ throwOnError: true }),
      createClient: create,
      event: {
        start: async () => {},
        listen: (listener: (event: { name: string; details: Event }) => void) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      },
    } as unknown as Parameters<NonNullable<typeof load.sync>["createServerSyncContextInner"]>[0],
  }
}

const cleanups: (() => void)[] = []
beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  toasts.length = 0
})

async function mount(from: ReturnType<typeof engine>) {
  const made: { sync?: Sync } = {}
  const root = document.createElement("div")
  cleanups.push(
    web.render(
      () =>
        solid.createComponent(load.query!.QueryClientProvider, {
          client: new load.query!.QueryClient(),
          get children() {
            // In a root of its own, as context/global.tsx makes it: nothing it reads may make it anew.
            made.sync = solid.untrack(() => load.sync!.createServerSyncContextInner(from.sdk))
            return undefined
          },
        }),
      root,
    ),
  )
  await Bun.sleep(20)
  from.connected()
  return made.sync!
}

/** Keeps the folders' stores as the sidebar's rows do; of others the app holds 30 at the most. */
const hold = (sync: Sync, directories: string[]) =>
  solid.createRoot((dispose) => {
    cleanups.unshift(dispose)
    solid.createMemo(() => directories.forEach((directory) => sync.child(directory, { bootstrap: false })))
  })
const count = (sync: Sync, directory: string) => sync.child(directory, { bootstrap: false })[0].sessionCount

test("with the new design off a session list is asked for and counted as it always was", async () => {
  const gone = Array.from({ length: 80 }, (_, index) => session(`ses_gone${index}`, "/repo", { archived: 2 }))
  const from = engine([session("ses_new", "/repo"), ...gone])
  const sync = await mount(from)
  await sync.project.loadSessions("/repo")
  expect(from.lists().map((url) => url.search)).toEqual(["?directory=%2Frepo&roots=true&limit=55"])
  // Today's sidebar offers more only while this is above what it lists.
  expect(sync.child("/repo", { bootstrap: false })[0].sessionTotal).toBe(1)
})

test("with it on the list leaves archived sessions out, so they hide no older one", async () => {
  localStorage.setItem("vector.signature.v1", "1")
  const gone = Array.from({ length: 80 }, (_, index) => session(`ses_gone${index}`, "/repo", { archived: 2 }))
  const from = engine([...gone, session("ses_old", "/repo")])
  const sync = await mount(from)
  await sync.project.watch("/repo")
  expect(from.lists().map((url) => url.searchParams.get("archived"))).toEqual(["false"])
  expect(count(sync, "/repo")).toBe(1)
  expect(sync.project.uncounted("/repo")).toBe(false)
})

test("200 repositories are read once each, however often they are watched, and once more after a reconnect", async () => {
  localStorage.setItem("vector.signature.v1", "1")
  const from = engine([session("ses_tree", "/tree0")])
  const sync = await mount(from)
  const folders = [...Array.from({ length: 200 }, (_, index) => `/repo${index}`), "/tree0"]
  hold(sync, folders)
  const watch = () => Promise.all(folders.map((directory) => sync.project.watch(directory)))
  from.asked.length = 0
  await Promise.all([watch(), watch()])
  await watch()
  expect(from.lists().map((url) => url.searchParams.get("directory"))).toEqual(folders)
  // Each folder's store asks for its path. What runs and what waits is read only for the folder with a session.
  expect(
    Object.fromEntries(
      Map.groupBy(from.asked, (url) => url.pathname)
        .entries()
        .map(([path, all]) => [path, all.length]),
    ),
  ).toEqual({
    "/path": 201,
    "/session": 201,
    "/session/status": 1,
    "/permission": 1,
    "/question": 1,
  })
  from.connected()
  await watch()
  expect(from.lists()).toHaveLength(2 * 201)
})

test("a folder whose list never came is offered again, and read again only when that is asked for", async () => {
  localStorage.setItem("vector.signature.v1", "1")
  const from = engine([session("ses_a", "/repo")])
  const sync = await mount(from)
  from.state.broken = ["/repo"]
  await sync.project.watch("/repo")
  expect(sync.project.uncounted("/repo")).toBe(true)
  expect(toasts.map((toast) => toast.title)).toEqual(["toast.session.listFailed.title"])
  from.state.broken = []
  const before = from.lists().length
  await sync.project.watch("/repo")
  expect(from.lists()).toHaveLength(before)
  await sync.project.watch("/repo", { retry: true })
  expect(from.lists()).toHaveLength(before + 1)
  expect(sync.project.uncounted("/repo")).toBe(false)
  expect(count(sync, "/repo")).toBe(1)
})

test("a deleted agent folder is asked for once, holds nothing up and says nothing", async () => {
  localStorage.setItem("vector.signature.v1", "1")
  const from = engine([session("ses_repo", "/repo"), session("ses_agent", "/agent")])
  const sync = await mount(from)
  hold(sync, ["/repo", "/agent"])
  await sync.project.watch("/repo")
  await sync.project.watch("/agent")
  // Something shows the folder's models, as its open chat does.
  solid.createRoot((dispose) => {
    cleanups.unshift(dispose)
    solid.createMemo(() => ["/repo", "/agent"].map((directory) => sync.child(directory)[0].provider_loaded))
  })
  await Bun.sleep(100)

  from.state.gone.push("/agent")
  const asks = () => from.asked.filter((url) => url.searchParams.get("directory") === "/agent").length
  const reload = async () => {
    from.asked.length = 0
    from.emit("/repo", { type: "server.instance.disposed", properties: { directory: "/repo" } })
    from.emit("/agent", { type: "server.instance.disposed", properties: { directory: "/agent" } })
    await sync.updateConfig({})
    await Bun.sleep(300)
  }
  await reload()
  expect(asks()).toBeGreaterThan(0)
  await reload()
  await sync.project.loadSessions("/agent", { refresh: true })
  // The query client would ask a failed one again after a second.
  await Bun.sleep(1_200)
  expect(asks()).toBe(0)
  expect(from.asked.some((url) => url.pathname === "/provider" && url.searchParams.get("directory") === "/repo")).toBe(
    true,
  )
  expect(toasts).toEqual([])
})

async function until(check: () => boolean) {
  const deadline = Date.now() + 2_000
  while (!check() && Date.now() < deadline) await Bun.sleep(5)
  expect(check()).toBe(true)
}

/** What a queued message waits for (features/followup/followup-queue.tsx). */
const NEEDS = ["agent", "config", "permission", "question", "status"] as const
const known = (sync: Sync) => {
  const folder = sync.child("/repo", { bootstrap: false })[0]
  return NEEDS.filter((need) => folder.known?.[need])
}

const anew = [
  ["the connection came back", (from: ReturnType<typeof engine>) => from.connected()],
  [
    "the engine was reloaded",
    (from: ReturnType<typeof engine>) => from.emit("global", { type: "global.disposed", properties: {} }),
  ],
  [
    "the folder was reloaded",
    (from: ReturnType<typeof engine>) =>
      from.emit("/repo", { type: "server.instance.disposed", properties: { directory: "/repo" } }),
  ],
] as const

test.each(anew)("what was known of a folder has to be read anew once %s", async (_, happens) => {
  const from = engine([session("ses_a", "/repo")])
  const sync = await mount(from)
  hold(sync, ["/repo"])
  sync.child("/repo")
  await until(() => known(sync).length === NEEDS.length)

  from.state.answers["/question"] = () => Response.json({ name: "UnknownError" }, { status: 400 })
  happens(from)
  expect(known(sync)).toEqual([])
  await until(() => known(sync).length === NEEDS.length - 1)
  await Bun.sleep(30)
  expect(known(sync)).toEqual(["agent", "config", "permission", "status"])

  from.state.answers["/question"] = undefined
  await sync.project.readAgain("/repo", NEEDS)
  expect(known(sync)).toEqual([...NEEDS])
})

test.each(anew)(
  "an answer asked for before counts for nothing once %s, and no notice tells of it",
  async (_, happens) => {
    const from = engine([session("ses_a", "/repo")])
    const paths = { question: "/question", permission: "/permission", status: "/session/status", config: "/config" }
    const early = Promise.withResolvers<void>()
    const late = Promise.withResolvers<void>()
    const asked = { early: 0 }
    Object.values(paths).forEach((path) => {
      from.state.answers[path] = async () => {
        asked.early++
        await early.promise
        if (path === "/session/status")
          return Response.json({ ses_a: { type: "retry", attempt: 1, message: "", next: 1 } })
        return Response.json(path === "/config" ? {} : [])
      }
    })
    const sync = await mount(from)
    hold(sync, ["/repo"])
    sync.child("/repo")
    await until(() => asked.early >= 4)

    Object.values(paths).forEach((path) => {
      from.state.answers[path] = async () => {
        await late.promise
        if (path === "/session/status") return Response.json({ ses_a: { type: "busy" } })
        if (path !== "/question") return Response.json(path === "/config" ? {} : [])
        return Response.json([{ id: "que_1", sessionID: "ses_a", questions: [] }])
      }
    })
    happens(from)
    await Bun.sleep(60)
    early.resolve()
    await Bun.sleep(60)
    expect(known(sync)).toEqual(["agent"])
    expect(sync.session.data.session_status.ses_a).toBeUndefined()
    // Nothing was read of these yet, so nothing says that it was.
    const folder = sync.child("/repo", { bootstrap: false })[0]
    expect([folder.config_read, folder.status_read].filter(Boolean)).toEqual([])

    late.resolve()
    await until(() => known(sync).length === NEEDS.length)
    expect(sync.session.data.session_status.ses_a).toEqual({ type: "busy" })
    expect(sync.session.data.question.ses_a?.map((item) => item.id)).toEqual(["que_1"])
    expect(folder.status).toBe("complete")
    expect(toasts).toEqual([])
  },
)
