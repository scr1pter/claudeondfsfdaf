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
  const state = { broken: [] as string[], gone: [] as string[] }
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
    return answer(url)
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

async function mount(from: ReturnType<typeof engine>, options?: { silent?: boolean; opened?: string[] }) {
  const made: { sync?: Sync } = {}
  const root = document.createElement("div")
  cleanups.push(
    web.render(
      () =>
        solid.createComponent(load.query!.QueryClientProvider, {
          client: new load.query!.QueryClient(),
          get children() {
            // In a root of its own, as context/global.tsx makes it: nothing it reads may make it anew.
            made.sync = solid.untrack(() =>
              load.sync!.createServerSyncContextInner(from.sdk, () => options?.opened ?? []),
            )
            return undefined
          },
        }),
      root,
    ),
  )
  await Bun.sleep(20)
  if (!options?.silent) from.connected()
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
  // The chat of a merged agent is opened: it has the folder's commands and MCP servers on.
  solid.createRoot((dispose) => {
    cleanups.unshift(dispose)
    solid.createMemo(() => sync.child("/agent", { mcp: true }))
  })
  // The query client would ask a failed one again after a second.
  await Bun.sleep(1_200)
  expect(asks()).toBe(0)
  expect(from.asked.some((url) => url.pathname === "/provider" && url.searchParams.get("directory") === "/repo")).toBe(
    true,
  )
  expect(toasts).toEqual([])
})

test("a reload of the engine starts no folder that only has rows, but one where something runs", async () => {
  localStorage.setItem("vector.signature.v1", "1")
  const from = engine([session("ses_repo", "/repo"), session("ses_idle", "/idle"), session("ses_busy", "/busy")])
  const sync = await mount(from)
  const folders = ["/repo", "/idle", "/busy"]
  hold(sync, folders)
  solid.createRoot((dispose) => {
    cleanups.unshift(dispose)
    solid.createMemo(() => sync.child("/repo"))
  })
  await Promise.all(folders.map((directory) => sync.project.watch(directory)))
  from.emit("/busy", {
    type: "session.status",
    properties: { sessionID: "ses_busy", status: { type: "busy" } },
  })
  // The reload counts as covered by a start that was just now.
  await Bun.sleep(1_600)
  from.asked.length = 0
  folders.forEach((directory) => from.emit(directory, { type: "server.instance.disposed", properties: { directory } }))
  from.emit("global", { type: "global.disposed", properties: {} })
  await Bun.sleep(500)
  const started = from.asked.filter((url) => url.pathname === "/agent").map((url) => url.searchParams.get("directory"))
  expect([...new Set(started)].sort()).toEqual(["/busy", "/repo"])
  expect(from.asked.filter((url) => url.searchParams.get("directory") === "/idle")).toEqual([])
})

test("a first connection that comes late starts no folder that only has rows, and reads what runs there", async () => {
  localStorage.setItem("vector.signature.v1", "1")
  const from = engine([session("ses_repo", "/repo"), session("ses_idle", "/idle")])
  const sync = await mount(from, { silent: true })
  hold(sync, ["/repo", "/idle"])
  solid.createRoot((dispose) => {
    cleanups.unshift(dispose)
    solid.createMemo(() => sync.child("/repo"))
  })
  await Promise.all(["/repo", "/idle"].map((directory) => sync.project.watch(directory)))
  await Bun.sleep(1_600)
  from.asked.length = 0
  from.connected()
  await Bun.sleep(500)
  const asked = (directory: string) =>
    from.asked.filter((url) => url.searchParams.get("directory") === directory).map((url) => url.pathname)
  expect(asked("/repo")).toContain("/agent")
  expect(asked("/idle").sort()).toEqual(["/permission", "/question", "/session/status"])
})

test("a folder the person opened that is away for a moment is asked for again, also when it is no repository", async () => {
  localStorage.setItem("vector.signature.v1", "1")
  const from = engine([session("ses_notes", "/drive/notes")])
  const sync = await mount(from, { opened: ["/drive/notes/"] })
  hold(sync, ["/drive/notes"])
  from.state.gone.push("/drive/notes")
  await sync.project.loadSessions("/drive/notes", { refresh: true })
  expect(toasts.map((toast) => toast.title)).toEqual(["toast.session.listFailed.title"])
  from.state.gone.length = 0
  await sync.project.loadSessions("/drive/notes", { refresh: true })
  expect(count(sync, "/drive/notes")).toBe(1)
})
