import { afterEach, beforeEach, expect, mock, setSystemTime, test } from "bun:test"
import type { Event, Project, Session } from "@vectordevai/sdk/v2/client"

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

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/context/platform", () => ({ usePlatform: () => ({ platform: "web" }) }))
  mock.module("@/utils/toast", () => ({ showToast: (toast: { title?: string }) => void toasts.push(toast) }))
  load.client = await import("@vectordevai/sdk/v2/client")
  load.query = await import("@tanstack/solid-query")
  load.sync = await import("./server-sync")
}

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
    projects: [] as Project[],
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
    if (url.pathname === "/project") return Response.json(state.projects)
    if (["/permission", "/question", "/agent", "/command"].includes(url.pathname)) return Response.json([])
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
  setSystemTime()
})

/** `first` is called before the engine has answered anything. */
async function mount(
  from: ReturnType<typeof engine>,
  options?: { silent?: boolean; first?: (sync: Sync) => Promise<void> },
) {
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
            void options?.first?.(made.sync)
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
  localStorage.setItem("vector.signature.v1", "0")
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

// The folder the desktop copies a repository to for one agent.
const AGENT = "/data/parallel-workspace-runs/6f1c1c0e-5a34-4d0e-9d53-0f0f6a4c1b11/workspace"

test("a deleted agent folder is asked for once, holds nothing up and says nothing", async () => {
  localStorage.setItem("vector.signature.v1", "1")
  const from = engine([session("ses_repo", "/repo"), session("ses_agent", AGENT)])
  const sync = await mount(from)
  hold(sync, ["/repo", AGENT])
  await sync.project.watch("/repo")
  await sync.project.watch(AGENT)
  // Something shows the folder's models, as its open chat does.
  solid.createRoot((dispose) => {
    cleanups.unshift(dispose)
    solid.createMemo(() => ["/repo", AGENT].map((directory) => sync.child(directory)[0].provider_loaded))
  })
  await Bun.sleep(100)

  from.state.gone.push(AGENT)
  const asks = () => from.asked.filter((url) => url.searchParams.get("directory") === AGENT).length
  const reload = async () => {
    from.asked.length = 0
    from.emit("/repo", { type: "server.instance.disposed", properties: { directory: "/repo" } })
    from.emit(AGENT, { type: "server.instance.disposed", properties: { directory: AGENT } })
    await sync.updateConfig({})
    await Bun.sleep(300)
  }
  await reload()
  expect(asks()).toBeGreaterThan(0)
  await reload()
  await sync.project.loadSessions(AGENT, { refresh: true })
  // The chat of a merged agent is opened: it has the folder's commands and MCP servers on.
  solid.createRoot((dispose) => {
    cleanups.unshift(dispose)
    solid.createMemo(() => sync.child(AGENT, { mcp: true }))
  })
  // The query client would ask a failed one again after a second.
  await Bun.sleep(1_200)
  expect(asks()).toBe(0)
  expect(from.asked.some((url) => url.pathname === "/provider" && url.searchParams.get("directory") === "/repo")).toBe(
    true,
  )
  expect(toasts).toEqual([])
  expect(sync.project.gone(AGENT)).toBe(true)
})

test("a message for a deleted agent folder does not wait for the folder's agents", async () => {
  const from = engine([])
  from.state.gone.push(AGENT)
  const sync = await mount(from)
  hold(sync, [AGENT])
  await sync.project.loadSessions(AGENT)
  expect(sync.project.gone(AGENT)).toBe(true)
  expect(await Promise.race([sync.agentsSettled(AGENT).then(() => "settled"), Bun.sleep(500)])).toBe("settled")
})

// A plain folder, a second clone or a worktree on a drive that is not there yet: no repository's own folder, and not gone.
test("a folder that is away for a moment is no deleted one, and its sessions come once it is back", async () => {
  const from = engine([session("ses_drive", "/drive/notes")])
  from.state.gone.push("/drive/notes")
  const sync = await mount(from)
  hold(sync, ["/drive/notes"])
  await sync.project.loadSessions("/drive/notes")
  expect(sync.project.gone("/drive/notes")).toBe(false)
  expect(toasts.length).toBeGreaterThan(0)
  from.state.gone.length = 0
  await sync.project.loadSessions("/drive/notes", { refresh: true })
  expect(count(sync, "/drive/notes")).toBe(1)
})

const project = (worktree: string, sandboxes: string[]) =>
  ({ id: "p", worktree, vcs: "git", sandboxes, time: { created: 1, updated: 1 } }) as Project

/** The repository and its worktrees are rows of the sidebar, and each has started up as when a chat in it was opened. */
async function worktrees(sandboxes: string[], gone: string[]) {
  localStorage.setItem("vector.signature.v1", "1")
  const from = engine(["/repo", ...sandboxes].map((directory) => session(`ses_${directory.slice(1)}`, directory)))
  from.state.projects = [project("/repo", sandboxes)]
  from.state.gone.push(...gone)
  const sync = await mount(from)
  await Bun.sleep(50)
  hold(sync, ["/repo", ...sandboxes])
  await Promise.all(["/repo", ...sandboxes].map((directory) => sync.project.watch(directory)))
  const asks = (directory: string) =>
    from.asked.filter((url) => url.searchParams.get("directory") === directory).map((url) => url.pathname)
  const save = async () => {
    from.asked.length = 0
    from.emit("global", { type: "global.disposed", properties: {} })
    await sync.updateConfig({})
    await Bun.sleep(300)
  }
  return { from, sync, asks, save }
}

test("worktrees that were deleted outside the app say nothing and are not asked for again at every save", async () => {
  const trees = ["/tree1", "/tree2", "/tree3"]
  const { from, sync, asks, save } = await worktrees(trees, trees)
  // A chat of the repository is open: a folder that only has rows is not read again when settings are saved.
  sync.child("/repo")
  await Bun.sleep(100)
  expect(toasts).toEqual([])
  // What reads a repository's archived sessions hears that nothing is to be said, and may ask again.
  expect(trees.map(sync.project.lose)).toEqual([true, true, true])
  expect(trees.map(sync.project.gone)).toEqual([false, false, false])
  await save()
  expect(trees.flatMap(asks)).toEqual([])
  expect(asks("/repo")).toContain("/agent")
  // The engine leaves them out of its list once it looks, and their rows are still held.
  from.state.projects = [project("/repo", [])]
  await save()
  await save()
  expect(trees.flatMap(asks)).toEqual([])
  expect(toasts).toEqual([])
})

test("a worktree that is deleted while its chat is open is asked for once and says nothing", async () => {
  const { from, sync, asks, save } = await worktrees(["/tree1"], [])
  sync.child("/tree1")
  await Bun.sleep(100)
  expect(sync.child("/tree1", { bootstrap: false })[0].status).toBe("complete")
  from.state.gone.push("/tree1")
  await save()
  expect(asks("/tree1").length).toBeGreaterThan(0)
  await save()
  expect(asks("/tree1")).toEqual([])
  expect(toasts).toEqual([])
  // Its sessions stay, as the folder may come back.
  expect(sync.child("/tree1", { bootstrap: false })[0].session.map((item) => item.id)).toEqual(["ses_tree1"])
})

test("a worktree that was away is whole again once its list can be read", async () => {
  const { from, sync, asks, save } = await worktrees(["/tree1"], ["/tree1"])
  // A chat in it is opened: that asks, and once the folder is back everything is read, though nothing opens it anew.
  sync.child("/tree1")
  await Bun.sleep(100)
  expect(asks("/tree1")).toContain("/agent")
  from.state.gone.length = 0
  await save()
  expect(asks("/tree1")).toEqual([])
  await sync.project.watch("/tree1", { retry: true })
  await Bun.sleep(300)
  expect(count(sync, "/tree1")).toBe(1)
  expect(asks("/tree1")).toContain("/agent")
  expect(sync.child("/tree1", { bootstrap: false })[0].status).toBe("complete")
  await save()
  expect(asks("/tree1")).toContain("/agent")
  expect(toasts).toEqual([])
})

test("a reconnect and a worktree made anew in its place ask for a missing worktree again", async () => {
  const { from, asks, save } = await worktrees(["/tree1"], ["/tree1"])
  await save()
  expect(asks("/tree1")).toEqual([])
  from.connected()
  await Bun.sleep(300)
  expect(asks("/tree1").length).toBeGreaterThan(0)
  await save()
  expect(asks("/tree1")).toEqual([])
  from.state.gone.length = 0
  from.emit("/tree1", { type: "worktree.ready", properties: { name: "tree1" } })
  await save()
  expect(asks("/tree1")).toContain("/agent")
  expect(toasts).toEqual([])
})

test("a repository that is itself away still says so", async () => {
  const { from, sync } = await worktrees([], ["/repo"])
  expect(toasts.map((toast) => toast.title)).toEqual(["toast.session.listFailed.title"])
  expect(sync.project.lose("/repo")).toBe(false)
  // One project's worktree can be named as another's sandbox.
  from.state.projects = [project("/other", ["/repo"]), project("/repo", [])]
  from.emit("global", { type: "server.connected", properties: {} })
  await Bun.sleep(100)
  expect(sync.project.lose("/repo")).toBe(false)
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

test("a list that failed before the first connection is read once the connection is there", async () => {
  localStorage.setItem("vector.signature.v1", "1")
  const from = engine([session("ses_repo", "/repo"), session("ses_tree", "/tree")])
  from.state.broken.push("/tree")
  const sync = await mount(from, { silent: true })
  hold(sync, ["/repo", "/tree"])
  solid.createRoot((dispose) => {
    cleanups.unshift(dispose)
    solid.createMemo(() => sync.child("/repo"))
  })
  await Promise.all(["/repo", "/tree"].map((directory) => sync.project.watch(directory)))
  expect(count(sync, "/tree")).toBe(0)
  await Bun.sleep(1_600)
  from.state.broken.length = 0
  from.asked.length = 0
  from.connected()
  await Bun.sleep(500)
  expect(count(sync, "/tree")).toBe(1)
  const asked = from.asked.filter((url) => url.searchParams.get("directory") === "/tree").map((url) => url.pathname)
  expect([...new Set(asked)].sort()).toEqual(["/permission", "/question", "/session", "/session/status"])
})

test("a provider that was disconnected leaves the models of a folder that only has rows", async () => {
  localStorage.setItem("vector.signature.v1", "1")
  const from = engine([session("ses_repo", "/repo"), session("ses_idle", "/idle")])
  const provider = { id: "openai", name: "OpenAI", source: "api", env: [], options: {}, models: {} }
  const offers = { all: [provider], connected: ["openai"], default: {} }
  from.state.answers["/provider"] = () => Response.json(offers)
  const sync = await mount(from)
  hold(sync, ["/repo", "/idle"])
  solid.createRoot((dispose) => {
    cleanups.unshift(dispose)
    solid.createMemo(() => sync.child("/repo"))
    // As Automations reads them, which starts no folder.
    solid.createMemo(() => sync.child("/idle", { bootstrap: false })[0].provider)
  })
  await Promise.all(["/repo", "/idle"].map((directory) => sync.project.watch(directory)))
  const connected = () => sync.child("/idle", { bootstrap: false })[0].provider.connected
  await until(() => connected().length === 1)
  await Bun.sleep(1_600)
  offers.all = []
  offers.connected = []
  from.asked.length = 0
  for (const directory of ["/repo", "/idle"])
    from.emit(directory, { type: "server.instance.disposed", properties: { directory } })
  from.emit("global", { type: "global.disposed", properties: {} })
  await Bun.sleep(500)
  expect(connected()).toEqual([])
  expect(
    from.asked.filter((url) => url.pathname === "/agent" && url.searchParams.get("directory") === "/idle"),
  ).toEqual([])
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

/** Its chat is opened, as the page of a chat does it, and left again. */
async function opened(sync: Sync, directory: string) {
  const leave = solid.createRoot((dispose) => {
    solid.createMemo(() => sync.child(directory, { mcp: true }))
    void sync.project.open(directory)
    return dispose
  })
  await Bun.sleep(300)
  leave()
}
const said = () => toasts.splice(0).map((toast) => toast.title)
const RELOAD_FAILED = "toast.project.reloadFailed.title"

test("a worktree that was away when its chat was opened is whole when it is opened again", async () => {
  const { from, sync, asks, save } = await worktrees(["/tree1"], ["/tree1"])
  await opened(sync, "/tree1")
  expect(sync.child("/tree1", { bootstrap: false })[0].status).toBe("partial")
  from.state.gone.length = 0
  await save()
  from.asked.length = 0
  await opened(sync, "/tree1")
  expect(sync.child("/tree1", { bootstrap: false })[0].status).toBe("complete")
  expect(asks("/tree1")).toEqual(expect.arrayContaining(["/agent", "/command", "/config", "/session"]))
  expect(count(sync, "/tree1")).toBe(1)
  // Whole, it is not asked again for being opened.
  from.asked.length = 0
  await sync.project.open("/tree1")
  expect(asks("/tree1")).toEqual([])
})

test("a folder that is away is told of once each time a person opens it, and never by what runs in the background", async () => {
  // A second clone of a repository stands among its worktrees, and its drive can be off.
  const { sync, save, asks } = await worktrees(["/drive/clone"], ["/drive/clone"])
  await save()
  expect(said()).toEqual([])
  await opened(sync, "/drive/clone")
  expect(said()).toEqual([RELOAD_FAILED])
  await save()
  expect(asks("/drive/clone")).toEqual([])
  expect(said()).toEqual([])
  // Later again, where the chat and a message that waits for the folder ask at the same time.
  setSystemTime(Date.now() + 60_000)
  void sync.project.open("/drive/clone")
  await opened(sync, "/drive/clone")
  expect(said()).toEqual([RELOAD_FAILED])
})

test("a repository that was away when it was first opened is whole once it is opened again", async () => {
  const { from, sync, asks } = await worktrees([], ["/repo"])
  said()
  await opened(sync, "/repo")
  expect(sync.child("/repo", { bootstrap: false })[0].status).toBe("partial")
  // Still away: it is asked for once more, and says so.
  said()
  from.asked.length = 0
  await opened(sync, "/repo")
  expect(asks("/repo").filter((path) => path === "/config")).toHaveLength(1)
  expect(said()).toEqual([RELOAD_FAILED])
  from.state.gone.length = 0
  await opened(sync, "/repo")
  expect(sync.child("/repo", { bootstrap: false })[0].status).toBe("complete")
  expect(count(sync, "/repo")).toBe(1)
  from.asked.length = 0
  await sync.project.open("/repo")
  expect(asks("/repo")).toEqual([])
})

test("a load that failed does not start the next one while the page of the chat stays open", async () => {
  const { sync, asks } = await worktrees(["/tree1"], ["/tree1"])
  solid.createRoot((dispose) => {
    cleanups.unshift(dispose)
    solid.createMemo(() => sync.child("/tree1", { mcp: true }))
    void sync.project.open("/tree1")
  })
  await Bun.sleep(500)
  // For being opened, and by its one start.
  expect(asks("/tree1").filter((path) => path === "/agent").length).toBeLessThanOrEqual(2)
  expect(asks("/tree1").filter((path) => path === "/config")).toHaveLength(1)
})

test("a folder that goes away after it was loaded is told of when it is opened, and read anew when it is back", async () => {
  const { from, sync, asks, save } = await worktrees(["/tree1"], [])
  await opened(sync, "/tree1")
  expect(sync.child("/tree1", { bootstrap: false })[0].status).toBe("complete")
  from.state.gone.push("/tree1")
  await save()
  expect(said()).toEqual([])
  await opened(sync, "/tree1")
  expect(said()).toEqual([RELOAD_FAILED])
  from.state.gone.length = 0
  await save()
  await opened(sync, "/tree1")
  expect(asks("/tree1")).toEqual(expect.arrayContaining(["/config", "/session/status"]))
  expect(said()).toEqual([])
})

test("a worktree made anew where one was away is started again", async () => {
  const { from, sync, asks } = await worktrees(["/tree1"], ["/tree1"])
  await opened(sync, "/tree1")
  from.state.gone.length = 0
  from.asked.length = 0
  from.emit("/tree1", { type: "worktree.ready", properties: { name: "tree1" } })
  await Bun.sleep(300)
  expect(asks("/tree1")).toContain("/agent")
  expect(sync.child("/tree1", { bootstrap: false })[0].status).toBe("complete")
})

test("a deleted agent folder is not told of when its chat is opened: its page says it", async () => {
  const { sync } = await worktrees([AGENT], [AGENT])
  await opened(sync, AGENT)
  expect(sync.project.gone(AGENT)).toBe(true)
  expect(said()).toEqual([])
})

test("a message that waits for a missing worktree as the app starts is told of, though the projects come later", async () => {
  const from = engine([])
  from.state.projects = [project("/repo", ["/drive/clone"])]
  from.state.gone.push("/drive/clone")
  const sync = await mount(from, { first: (made) => made.project.open("/drive/clone") })
  await Bun.sleep(100)
  expect(sync.data.project).toHaveLength(1)
  expect(said()).toEqual([RELOAD_FAILED])
})

test("a folder the person opened that is away for a moment is asked for again, also when it is no repository", async () => {
  localStorage.setItem("vector.signature.v1", "1")
  const from = engine([session("ses_notes", "/drive/notes")])
  const sync = await mount(from)
  hold(sync, ["/drive/notes"])
  from.state.gone.push("/drive/notes")
  await sync.project.loadSessions("/drive/notes", { refresh: true })
  expect(toasts.map((toast) => toast.title)).toEqual(["toast.session.listFailed.title"])
  from.state.gone.length = 0
  await sync.project.loadSessions("/drive/notes", { refresh: true })
  expect(count(sync, "/drive/notes")).toBe(1)
})

/** A chat in the folder is open and says that it is not there, while one read of the folder's start has no answer yet. */
async function starting(directory: string) {
  localStorage.setItem("vector.signature.v1", "1")
  const from = engine([session("ses_notes", directory)])
  from.state.gone.push(directory)
  const last = { asked: Promise.withResolvers<void>(), answer: Promise.withResolvers<void>() }
  const away = { name: "DirectoryUnavailableError", data: { message: "The requested directory is unavailable." } }
  from.state.answers["/agent"] = async () => {
    from.state.answers["/agent"] = undefined
    last.asked.resolve()
    await last.answer.promise
    return Response.json(away, { status: 500 })
  }
  const sync = await mount(from)
  cleanups.push(
    solid.createRoot((dispose) => {
      solid.createMemo(() => sync.child(directory, { mcp: true }))
      return dispose
    }),
  )
  await last.asked.promise
  await Bun.sleep(50)
  return { from, sync, answer: last.answer.resolve }
}

test("a folder that is back before its failed start has ended is started again when the person asks for that", async () => {
  const { from, sync, answer } = await starting("/drive/notes")
  from.state.gone.length = 0
  await sync.project.open("/drive/notes", { again: true })
  answer()
  await Bun.sleep(500)
  expect(sync.child("/drive/notes", { bootstrap: false })[0].status).toBe("complete")
  expect(said()).not.toContain(RELOAD_FAILED)
})

test("a folder that is still away when the person asks again says so once, and comes with the next try", async () => {
  const { from, sync, answer } = await starting("/drive/notes")
  await sync.project.open("/drive/notes", { again: true })
  answer()
  await Bun.sleep(500)
  expect(said().filter((title) => title === RELOAD_FAILED)).toHaveLength(1)
  expect(sync.child("/drive/notes", { bootstrap: false })[0].status).toBe("partial")
  from.state.gone.length = 0
  await sync.project.open("/drive/notes", { again: true })
  await Bun.sleep(500)
  expect(sync.child("/drive/notes", { bootstrap: false })[0].status).toBe("complete")
})
