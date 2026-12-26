import { afterEach, expect, mock, test } from "bun:test"
import type { Session } from "@vectordevai/sdk/v2/client"

// The hook itself, over small servers that keep their own sessions. Bun resolves Solid's server build, whose stores and
// memos do not react, so the browser build is named.
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)
const browserStore = "solid-js/store/dist/store.js"
const store: typeof import("solid-js/store") = await import(browserStore)
mock.module("solid-js/store", () => store)
const browserWeb = "solid-js/web/dist/web.js"
const web: typeof import("solid-js/web") = await import(browserWeb)
mock.module("solid-js/web", () => web)

const REPOSITORY = "/srv/packaging"
const WORKTREE = "/srv/worktrees/quiet-river"
const DAY = 86_400_000

/** `count` root sessions of a folder, the newest first. */
const many = (directory: string, prefix: string, count: number) =>
  Array.from({ length: count }, (_, index) => {
    const at = Date.now() - (index + 1) * DAY
    return { id: `${prefix}${index}`, title: `${prefix} ${index}`, directory, time: { created: at, updated: at } }
  }) as Session[]

function box(sandboxes: string[], sessions: Session[]) {
  const state = {
    /** The folders whose session list answers with an error. */
    broken: [] as string[],
    held: undefined as Promise<void> | undefined,
    lists: [] as { directory: string; limit: number }[],
  }
  const [data, set] = store.createStore({ info: {}, permission: {}, question: {}, session_working: () => false })
  const client = {
    session: {
      list: async (query: { directory: string; limit: number }) => {
        state.lists.push(query)
        await state.held
        if (state.broken.includes(query.directory)) throw new Error("The server is busy")
        return { data: sessions.filter((item) => item.directory === query.directory).slice(0, query.limit) }
      },
      status: async () => ({ data: {} }),
    },
    permission: { list: async () => ({ data: [] }) },
    question: { list: async () => ({ data: [] }) },
  }
  const ctx = {
    sync: { session: { data, set }, lookUp: () => {}, reconnects: () => 0 },
    sdk: { client, event: { listen: () => () => {} } },
    projects: { list: () => [{ worktree: REPOSITORY, sandboxes }] },
  }
  return { state, ctx }
}

type Hosts = ReturnType<typeof import("./server-hosts").useServerHosts>
const servers = new Map<string, ReturnType<typeof box>["ctx"]>()
const load: { hook?: typeof import("./server-hosts") } = {}

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  const real = await import("@/context/server")
  mock.module("@/context/server", () => ({ ...real, useServer: () => ({ current: undefined, key: "local" }) }))
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/context/notification", () => ({
    useNotification: () => ({ ensureServerState: () => ({ session: { unseen: () => [] } }) }),
  }))
  mock.module("@/context/global", () => ({
    useGlobal: () => ({
      servers: {
        list: () => [...servers.keys()].map((url) => ({ type: "http", http: { url } })),
        health: Object.fromEntries([...servers.keys()].map((url) => [url, { healthy: true }])),
      },
      ensureServerCtx: (conn: { http: { url: string } }) => servers.get(conn.http.url),
    }),
  }))
  load.hook = await import("./server-hosts")
}

const disposers: (() => void)[] = []
afterEach(() => {
  disposers.splice(0).forEach((dispose) => dispose())
  servers.clear()
})

/** The only repository of the server at `url`, once its first lists are in. */
async function mount(url: string, ctx: ReturnType<typeof box>["ctx"]) {
  servers.set(url, ctx)
  const hosts = solid.createRoot((dispose): Hosts => {
    disposers.push(dispose)
    return load.hook!.useServerHosts({ open: () => true, expanded: () => true, pinned: () => [], sort: () => "recent" })
  })
  await Bun.sleep(5)
  const group = () => hosts.hosts()[0]!.groups[0]!
  return { group, unfold: () => hosts.unfold(group()) }
}

test("a worktree that cannot be read folds no other rows of another server's repository, and keeps its line", async () => {
  const { state, ctx } = box([WORKTREE], [...many(REPOSITORY, "root", 80), ...many(WORKTREE, "tree", 70)])
  const { group, unfold } = await mount("http://one", ctx)
  expect(group().uncounted).toBe(true)
  const first = group().sessions.length
  state.broken = [WORKTREE]
  // The repository's own older sessions came: true, so its rows stay.
  expect(await unfold()).toBe(true)
  expect(group().sessions.length).toBe(first + 30)
  expect(group().uncounted).toBe(true)
  // Pressed again, only the worktree is asked for, and what is there stays.
  state.lists = []
  expect(await unfold()).toBe(true)
  expect(state.lists.map((query) => query.directory)).toEqual([WORKTREE])
  state.broken = []
  expect(await unfold()).toBe(true)
  expect(group().sessions.length).toBe(150)
  expect(group().uncounted).toBe(false)
})

test("a repository of which nothing could be read is folded again, and its line goes while it is read", async () => {
  const { state, ctx } = box([], many(REPOSITORY, "root", 80))
  const { group, unfold } = await mount("http://two", ctx)
  state.broken = [REPOSITORY]
  const answer = Promise.withResolvers<void>()
  state.held = answer.promise
  const done = unfold()
  expect(group().uncounted).toBe(false)
  answer.resolve()
  expect(await done).toBe(false)
  expect(group().uncounted).toBe(true)
})

test("a folder that is written in two ways is read and listed once", async () => {
  const { state, ctx } = box([`${REPOSITORY}/`], many(REPOSITORY, "root", 3))
  const { group } = await mount("http://three", ctx)
  expect(state.lists.map((query) => query.directory)).toEqual([REPOSITORY])
  expect(group().sessions.map((item) => item.title)).toEqual(["root 0", "root 1", "root 2"])
})
