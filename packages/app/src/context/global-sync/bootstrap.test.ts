import { describe, expect, test } from "bun:test"
import { createStore } from "solid-js/store"
import { CancelledError, onlineManager, QueryClient, QueryObserver } from "@tanstack/solid-query"
import type { Config, VectorClient, Project, Session } from "@vectordevai/sdk/v2/client"
import type { NormalizedProviderListResponse } from "@vectordevai/session-ui/context"
import {
  bootstrapDirectory,
  coveredByBootstrap,
  fetchLatest,
  loadAgentsQuery,
  loadPathQuery,
  loadProvidersQuery,
  readFolderAgain,
} from "./bootstrap"
import type { State, VcsCache } from "./types"
import { createServerSession } from "../server-session"
import { ServerScope } from "@/utils/server-scope"

const provider = { all: new Map(), connected: [], default: {} } satisfies NormalizedProviderListResponse

function directoryState() {
  return createStore<State>({
    status: "loading",
    agent: [],
    command: [],
    reference: [],
    project: "",
    projectMeta: undefined,
    icon: undefined,
    provider_ready: true,
    provider_loaded: true,
    provider,
    config: {},
    path: { state: "", config: "", worktree: "/project", directory: "/project", home: "/home" },
    session: [],
    sessionTotal: 0,
    sessionCount: 0,
    session_status: {},
    session_spend: {},
    session_working(id: string) {
      return this.session_status[id]?.type !== "idle"
    },
    session_diff: {},
    todo: {},
    permission: {},
    question: {},
    mcp_ready: true,
    mcp: {},
    mcp_resource: {},
    lsp_ready: true,
    lsp: [],
    vcs: undefined,
    limit: 5,
    message: {},
    part: {},
    part_text_accum_delta: {},
  })
}

describe("bootstrapDirectory", () => {
  test("directory overlays cannot mutate the owner-global policy or share its nested config objects", async () => {
    const [globalConfig] = createStore<Config>({
      experimental: { vectorscope: false, disable_paste_summary: false },
      agent: { vectorscope: { model: "global/reviewer", disable: true } },
    })
    const client = heldClient({
      experimental: { vectorscope: true, disable_paste_summary: true },
      agent: { vectorscope: { model: "repository/reviewer", disable: false } },
    })
    const [store, setStore] = directoryState()
    const queryClient = new QueryClient()
    await bootstrapDirectory({
      directory: "/project",
      scope: ServerScope.local,
      mcp: false,
      global: {
        config: globalConfig,
        path: { state: "", config: "", worktree: "/project", directory: "/project", home: "/home" },
        project: [{ id: "project", worktree: "/project" } as Project],
        provider,
      },
      sdk: client.sdk,
      store,
      setStore,
      vcsCache: { setStore() {} } as unknown as VcsCache,
      loadSessions() {},
      translate: (key) => key,
      queryClient,
    })
    // This identity check also catches the alias in Solid's non-proxy server
    // store; the real browser test then exercises nested reconciliation.
    expect(store.config.experimental).not.toBe(globalConfig.experimental)
    expect(store.config.agent?.vectorscope).not.toBe(globalConfig.agent?.vectorscope)
    await client.started
    client.agents[0]!.resolve({ data: [{ name: "build", mode: "primary" }] })
    client.providers[0]!.resolve(PROVIDERS)
    await until(() => store.status === "complete")
    expect(store.status).toBe("complete")
    expect(store.config.experimental?.vectorscope).toBe(true)
    expect(store.config.experimental?.disable_paste_summary).toBe(true)
    expect(store.config.agent?.vectorscope).toEqual({ model: "repository/reviewer", disable: false })
    expect(globalConfig.experimental?.vectorscope).toBe(false)
    expect(globalConfig.experimental?.disable_paste_summary).toBe(false)
    expect(globalConfig.agent?.vectorscope).toEqual({ model: "global/reviewer", disable: true })
    queryClient.clear()
  })

  test("a Windows path with backslashes loads its lists under the key the store reads", async () => {
    const client = heldClient({})
    const [store, setStore] = directoryState()
    const queryClient = new QueryClient()
    await bootstrapDirectory({
      directory: "C:\\repo",
      scope: ServerScope.local,
      mcp: false,
      global: {
        config: {},
        path: { state: "", config: "", worktree: "C:\\repo", directory: "C:\\repo", home: "C:\\" },
        project: [{ id: "project", worktree: "C:\\repo" } as Project],
        provider,
      },
      sdk: client.sdk,
      store,
      setStore,
      vcsCache: { setStore() {} } as unknown as VcsCache,
      loadSessions() {},
      translate: (key) => key,
      queryClient,
    })
    await client.started
    client.agents[0]!.resolve({ data: [{ name: "build", mode: "primary" }] })
    client.providers[0]!.resolve(PROVIDERS)
    await until(() => store.status === "complete")
    const keys = queryClient
      .getQueryCache()
      .getAll()
      .map((query) => query.queryKey)
    expect(keys).toContainEqual([ServerScope.local, "C:/repo", "providers"])
    expect(keys.filter((key) => key[1] !== "C:/repo")).toEqual([])
    queryClient.clear()
  })

  test("marks a loading directory partial during bootstrap and complete after success", async () => {
    const mcpReads: string[] = []
    const [store, setStore] = directoryState()

    await bootstrapDirectory({
      directory: "/project",
      scope: ServerScope.local,
      mcp: false,
      global: {
        config: {} satisfies Config,
        path: { state: "", config: "", worktree: "/project", directory: "/project", home: "/home" },
        project: [{ id: "project", worktree: "/project" } as Project],
        provider,
      },
      sdk: {
        app: { agents: async () => ({ data: [{ name: "build", mode: "primary" }] }) },
        config: { get: async () => ({ data: {} }) },
        session: { status: async () => ({ data: {} }) },
        vcs: { get: async () => ({ data: undefined }) },
        command: {
          list: async () => {
            mcpReads.push("command")
            return { data: [] }
          },
        },
        permission: { list: async () => ({ data: [] }) },
        question: { list: async () => ({ data: [] }) },
        v2: { reference: { list: async () => ({ data: { data: [] } }) } },
        mcp: {
          status: async () => {
            mcpReads.push("status")
            return { data: {} }
          },
        },
        provider: { list: async () => ({ data: { all: [], connected: [], default: {} } }) },
      } as unknown as VectorClient,
      store,
      setStore,
      vcsCache: { setStore() {} } as unknown as VcsCache,
      loadSessions() {},
      translate: (key) => key,
      queryClient: new QueryClient(),
    })

    expect(store.status).toBe("partial")

    await new Promise((resolve) => setTimeout(resolve, 80))

    expect(store.status).toBe("complete")
    expect(mcpReads).toEqual([])
  })

  test("seeds session status even while warming session info stalls", async () => {
    const [store, setStore] = directoryState()
    const stalled = Promise.withResolvers<never>()
    const client = {
      app: { agents: async () => ({ data: [{ name: "build", mode: "primary" }] }) },
      config: { get: async () => ({ data: {} }) },
      session: {
        status: async () => {
          // Sent while the engine answers: its answer does not know of it yet.
          session.set("session_status", "ses_sent", { type: "busy" })
          return { data: { ses_busy: { type: "busy" } } }
        },
        get: () => stalled.promise,
      },
      vcs: { get: async () => ({ data: undefined }) },
      command: { list: async () => ({ data: [] }) },
      permission: { list: async () => ({ data: [] }) },
      question: { list: async () => ({ data: [] }) },
      v2: { reference: { list: async () => ({ data: { data: [] } }) } },
      mcp: { status: async () => ({ data: {} }) },
      provider: { list: async () => ({ data: { all: [], connected: [], default: {} } }) },
    } as unknown as VectorClient
    const session = createServerSession(client)
    const stale: Session = {
      id: "ses_stale",
      slug: "ses_stale",
      projectID: "project",
      directory: "/project",
      title: "stale",
      version: "1",
      time: { created: 1, updated: 1 },
    }
    session.remember(stale)
    session.remember({ ...stale, id: "ses_sent" })
    session.set("session_status", "ses_sent", { type: "idle" })
    session.set("session_status", stale.id, { type: "busy" })

    await bootstrapDirectory({
      directory: "/project",
      scope: ServerScope.local,
      mcp: false,
      global: {
        config: {} satisfies Config,
        path: { state: "", config: "", worktree: "/project", directory: "/project", home: "/home" },
        project: [{ id: "project", worktree: "/project" } as Project],
        provider,
      },
      sdk: client,
      store,
      setStore,
      vcsCache: { setStore() {} } as unknown as VcsCache,
      loadSessions() {},
      translate: (key) => key,
      queryClient: new QueryClient(),
      session,
    })

    const deadline = Date.now() + 500
    while (!session.data.session_working("ses_busy") && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }

    expect(session.data.session_status["ses_busy"]?.type).toBe("busy")
    expect(session.data.session_status[stale.id]).toBeUndefined()
    expect(session.data.session_working("ses_sent")).toBe(true)
  })
})

// A directory client whose agent and provider lists the test answers by hand, one call at a time. `started` resolves
// once the reload has started every fetch, after its wait for a paint.
function heldClient(config: Config = {}) {
  const agents: PromiseWithResolvers<unknown>[] = []
  const providers: PromiseWithResolvers<unknown>[] = []
  const started = Promise.withResolvers<void>()
  const held = (list: PromiseWithResolvers<unknown>[]) => () => {
    const next = Promise.withResolvers<unknown>()
    list.push(next)
    return next.promise
  }
  const sdk = {
    app: { agents: held(agents) },
    config: { get: async () => ({ data: config }) },
    session: { status: async () => ({ data: {} }) },
    vcs: { get: async () => ({ data: undefined }) },
    command: { list: async () => ({ data: [] }) },
    permission: {
      list: async () => {
        started.resolve()
        return { data: [] }
      },
    },
    question: { list: async () => ({ data: [] }) },
    v2: { reference: { list: async () => ({ data: { data: [] } }) } },
    mcp: { status: async () => ({ data: {} }) },
    provider: { list: held(providers) },
  } as unknown as VectorClient
  return { sdk, agents, providers, started: started.promise }
}

function reload(input: {
  sdk: VectorClient
  store: ReturnType<typeof directoryState>
  queryClient: QueryClient
  providers?: () => boolean
  session?: ReturnType<typeof createServerSession>
  mcp?: boolean
}) {
  const translated: string[] = []
  void bootstrapDirectory({
    directory: "/project",
    scope: ServerScope.local,
    mcp: input.mcp ?? false,
    global: {
      config: {} satisfies Config,
      path: { state: "", config: "", worktree: "/project", directory: "/project", home: "/home" },
      project: [{ id: "project", worktree: "/project" } as Project],
      provider,
    },
    sdk: input.sdk,
    store: input.store[0],
    setStore: input.store[1],
    vcsCache: { setStore() {} } as unknown as VcsCache,
    loadSessions() {},
    // The reload translates the "Failed to reload" title only to show that toast.
    translate: (key) => {
      translated.push(key)
      return key
    },
    queryClient: input.queryClient,
    providers: input.providers,
    session: input.session,
  })
  return translated
}

async function until(check: () => boolean) {
  const deadline = Date.now() + 2_000
  while (!check() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5))
}

const PROVIDERS = { data: { all: [], connected: [], default: {} } }

describe("coveredByBootstrap", () => {
  const now = 100_000
  const event = "server.connected"
  test("the first stream that opens while the first load runs does not load everything again", () => {
    expect(coveredByBootstrap({ event, connected: false, booting: true, bootedAt: 0, now })).toBe(true)
    expect(coveredByBootstrap({ event, connected: false, booting: false, bootedAt: now - 1_000, now })).toBe(true)
  })
  test("a stream that opens later, or again, does", () => {
    expect(coveredByBootstrap({ event, connected: false, booting: false, bootedAt: now - 5_000, now })).toBe(false)
    expect(coveredByBootstrap({ event, connected: true, booting: true, bootedAt: 0, now })).toBe(false)
    // Lost again right after it was caught up: that load knows nothing of the second gap.
    expect(coveredByBootstrap({ event, connected: true, booting: false, bootedAt: now - 1_000, now })).toBe(false)
  })
  test("an engine that was reloaded is read again, also right after the first load", () => {
    const reloaded = { event: "global.disposed", connected: false, now }
    expect(coveredByBootstrap({ ...reloaded, booting: false, bootedAt: now - 1_000 })).toBe(false)
    expect(coveredByBootstrap({ ...reloaded, booting: true, bootedAt: 0 })).toBe(false)
  })
})

describe("bootstrapDirectory reloads", () => {
  test("asks the engine for a project's models without a network too", async () => {
    const client = heldClient()
    onlineManager.setOnline(false)
    try {
      const loaded = new QueryClient().fetchQuery(loadProvidersQuery(ServerScope.local, "/project", client.sdk))
      await until(() => client.providers.length > 0)
      expect(client.providers).toHaveLength(1)
      client.providers[0]!.resolve(PROVIDERS)
      await loaded
    } finally {
      onlineManager.setOnline(true)
    }
  })

  test("loads a project's commands and its connected tools without a network too", async () => {
    const client = heldClient()
    const store = directoryState()
    const sdk = {
      ...client.sdk,
      command: { list: async () => ({ data: [{ name: "ship" }] }) },
      experimental: { resource: { list: async () => ({ data: {} }) } },
    } as unknown as VectorClient
    onlineManager.setOnline(false)
    try {
      reload({ sdk, store, queryClient: new QueryClient(), providers: () => false, mcp: true })
      await until(() => client.agents.length > 0)
      for (const list of client.agents) list.resolve({ data: [{ name: "build", mode: "primary" }] })
      await until(() => store[0].status === "complete")
      expect(store[0].command.map((item) => item.name)).toEqual(["ship"])
      expect(store[0].status).toBe("complete")
    } finally {
      onlineManager.setOnline(true)
    }
  })

  test("does not ask for the models of a project whose models nothing shows", async () => {
    const client = heldClient()
    const store = directoryState()
    reload({ sdk: client.sdk, store, queryClient: new QueryClient(), providers: () => false })
    await until(() => client.agents.length > 0)
    for (const list of client.agents) list.resolve({ data: [{ name: "build", mode: "primary" }] })
    await until(() => store[0].status === "complete")
    expect(store[0].status).toBe("complete")
    expect(client.providers).toHaveLength(0)
  })

  // Saving a Settings switch twice in a row: the second save invalidates the providers while the first save's reload
  // is still waiting on them, which used to show "Failed to reload <repository>: CancelledError".
  test("shows no toast when a newer reload supersedes its providers fetch", async () => {
    const queryClient = new QueryClient()
    const client = heldClient()
    const store = directoryState()
    const options = loadProvidersQuery(ServerScope.local, "/project", client.sdk)
    queryClient.setQueryData(options.queryKey, provider)
    // The directory's own providers query, as the child store mounts it, is fetching when the reload starts.
    const unsubscribe = new QueryObserver(queryClient, options).subscribe(() => {})

    const translated = reload({ sdk: client.sdk, store, queryClient })
    await client.started
    void queryClient.invalidateQueries({ queryKey: options.queryKey })
    // A directory loading for the first time joins the fetch in flight rather than starting another.
    expect(client.providers).toHaveLength(2)
    for (const list of client.providers) list.resolve(PROVIDERS)
    for (const list of client.agents) list.resolve({ data: [{ name: "build", mode: "primary" }] })
    await until(() => store[0].status === "complete")

    expect(store[0].status).toBe("complete")
    expect(translated).not.toContain("toast.project.reloadFailed.title")
    unsubscribe()
  })

  test("still shows a toast when the providers fetch really fails", async () => {
    const queryClient = new QueryClient()
    const client = heldClient()
    const store = directoryState()

    const translated = reload({ sdk: client.sdk, store, queryClient })
    await client.started
    client.agents[0].resolve({ data: [{ name: "build", mode: "primary" }] })
    client.providers[0].reject(new Error("provider list failed"))
    await until(() => translated.includes("toast.project.reloadFailed.title"))

    expect(translated).toContain("toast.project.reloadFailed.title")
  })

  for (const fails of [false, true])
    test(`says that a project's agents were read${fails ? ", also when they could not be" : ""}`, async () => {
      const client = heldClient()
      const store = directoryState()
      reload({ sdk: client.sdk, store, queryClient: new QueryClient() })
      await until(() => client.agents.length > 0)
      expect(store[0].agent_read).toBeFalsy()
      if (fails) client.agents[0].reject(new Error("agent list failed"))
      if (!fails) client.agents[0].resolve({ data: [{ name: "build", mode: "primary" }] })
      await until(() => store[0].agent_read === true)
      expect(store[0].agent.map((agent) => agent.name)).toEqual(fails ? [] : ["build"])
    })

  // Only a fetch a newer one superseded is followed. One something cancelled on purpose never loaded, so the directory
  // must not count as loaded, or its agents would never load until a reload after the next engine change.
  test("keeps a first load partial, with no toast, when something cancels its agents fetch", async () => {
    const queryClient = new QueryClient()
    const client = heldClient()
    const store = directoryState()

    const translated = reload({ sdk: client.sdk, store, queryClient })
    await client.started
    await queryClient.cancelQueries({ queryKey: loadAgentsQuery(ServerScope.local, "/project", client.sdk).queryKey })
    for (const list of client.providers) list.resolve(PROVIDERS)
    await until(
      () =>
        queryClient.getQueryState(loadProvidersQuery(ServerScope.local, "/project", client.sdk).queryKey)?.status ===
        "success",
    )
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(store[0].status).toBe("partial")
    expect(translated).not.toContain("toast.project.reloadFailed.title")
  })

  // A directory that has loaded before reloads because the engine changed, for example after Settings turned the
  // review specialist off. An agents fetch that started before that would put review back in the @ list.
  test("refetches what was in flight when a loaded directory reloads", async () => {
    const queryClient = new QueryClient()
    const client = heldClient()
    const store = directoryState()
    store[1]("status", "complete")
    const options = loadAgentsQuery(ServerScope.local, "/project", client.sdk)
    queryClient.setQueryData(options.queryKey, [])
    const unsubscribe = new QueryObserver(queryClient, options).subscribe(() => {})
    expect(client.agents).toHaveLength(1)

    const translated = reload({ sdk: client.sdk, store, queryClient })
    await client.started
    expect(client.agents).toHaveLength(2)
    client.agents[0].resolve({
      data: [
        { name: "build", mode: "primary" },
        { name: "review", mode: "subagent" },
      ],
    })
    client.agents[1].resolve({ data: [{ name: "build", mode: "primary" }] })
    for (const list of client.providers) list.resolve(PROVIDERS)
    await until(() => store[0].agent.length > 0)

    expect(store[0].agent.map((agent) => agent.name)).toEqual(["build"])
    expect(queryClient.getQueryData(options.queryKey)?.map((agent) => agent.name)).toEqual(["build"])
    expect(translated).not.toContain("toast.project.reloadFailed.title")
    unsubscribe()
  })
})

describe.each(["permission", "question"] as const)("the open %s requests of a directory", (kind) => {
  const info = (id: string) =>
    ({
      id,
      slug: id,
      projectID: "project",
      directory: "/project",
      title: id,
      version: "1",
      time: { created: 1, updated: 1 },
    }) as Session
  const request = (id: string, sessionID: string) => ({
    id,
    sessionID,
    questions: [],
    permission: "bash",
    patterns: [],
  })
  const load = (get: () => Promise<unknown>) => {
    const listed = Promise.withResolvers<{ data: ReturnType<typeof request>[] }>()
    const asked = Promise.withResolvers<void>()
    const sdk = {
      ...heldClient().sdk,
      session: { status: async () => ({ data: {} }), get },
      [kind]: {
        list: () => {
          asked.resolve()
          return listed.promise
        },
      },
    } as unknown as VectorClient
    const session = createServerSession(sdk)
    const start = () => {
      reload({ sdk, store: directoryState(), queryClient: new QueryClient(), session })
      return asked.promise
    }
    const open = (id: string) => session.data[kind][id]?.map((item) => item.id)
    return { session, listed, start, open }
  }

  test("keep what an event said while the list was on its way", async () => {
    const { session, listed, start, open } = load(() => Promise.reject(new Error("not asked for")))
    ;["ses_open", "ses_other", "ses_gap"].forEach((id) => session.remember(info(id)))
    const event = (name: string, properties: object) => session.apply({ type: `${kind}.${name}`, properties })
    event("asked", request("req_2", "ses_other"))
    event("asked", request("req_3", "ses_gap"))
    await start()
    event("asked", request("req_4", "ses_open"))
    event("replied", { sessionID: "ses_other", requestID: "req_2" })
    listed.resolve({ data: [request("req_1", "ses_open"), request("req_2", "ses_other")] })
    await until(() => open("ses_open")?.includes("req_1") === true)
    expect(open("ses_open")).toEqual(["req_1", "req_4"])
    expect(open("ses_other")).toEqual([])
    // Answered while the stream was down: no event says so, only the list.
    expect(open("ses_gap")).toEqual([])
  })

  test("show before the conversations they belong to are read", async () => {
    const { session, listed, start, open } = load(() => new Promise(() => {}))
    session.remember(info("ses_open"))
    await start()
    listed.resolve({ data: [request("req_1", "ses_unread"), request("req_2", "ses_open")] })
    await until(() => !!open("ses_open"))
    expect(open("ses_open")).toEqual(["req_2"])
    expect(open("ses_unread")).toEqual(["req_1"])
  })
})

describe("what is known of a directory", () => {
  const NEEDS = ["agent", "command", "config", "permission", "question", "status"] as const
  const unavailable = async () => {
    throw new Error("Internal Server Error")
  }
  const never = (options?: { signal?: AbortSignal }) =>
    new Promise<never>((_, reject) =>
      options?.signal?.addEventListener("abort", () => reject(options.signal?.reason), { once: true }),
    )
  /** An engine that answers everything; `broken` says of which question it does not, and how. */
  const engine = (
    broken: { [need in (typeof NEEDS)[number]]?: typeof unavailable | typeof never },
    asks?: {
      requests: { id: string; sessionID: string }[]
      read: (id: string, signal?: AbortSignal) => Promise<unknown>
    },
  ) => {
    const asked: string[] = []
    const route =
      (need: (typeof NEEDS)[number], data: unknown) => async (_: undefined, options?: { signal?: AbortSignal }) => {
        asked.push(need)
        return broken[need] ? broken[need](options) : { data }
      }
    const sdk = {
      ...heldClient().sdk,
      app: { agents: route("agent", [{ name: "build", mode: "primary" }]) },
      command: { list: route("command", [{ name: "review" }]) },
      config: { get: route("config", {}) },
      permission: { list: route("permission", asks?.requests ?? []) },
      question: { list: route("question", asks?.requests ?? []) },
      session: {
        status: route("status", { ses_open: { type: "busy" } }),
        get: async (input: { sessionID: string }, options?: { signal?: AbortSignal }) =>
          asks && input.sessionID !== "ses_open" ? asks.read(input.sessionID, options?.signal) : unavailable(),
      },
    } as unknown as VectorClient
    const store = directoryState()
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const session = createServerSession(sdk)
    const known = () => NEEDS.filter((need) => store[0].known?.[need])
    return { sdk, store, queryClient, session, asked, broken, known }
  }

  test("is only what the engine answered, whatever else of the start failed", async () => {
    const from = engine({ status: unavailable, question: unavailable, command: unavailable })
    reload({ ...from, mcp: true })
    await until(() => !!from.store[0].status_read && from.known().length === 3)
    expect(from.known()).toEqual(["agent", "config", "permission"])
    expect(from.store[0].status).toBe("partial")
  })

  test("grows by asking again, for what is missing alone", async () => {
    const from = engine({ status: unavailable, question: unavailable })
    reload({ ...from, mcp: true })
    await until(() => !!from.store[0].status_read && from.known().length === 4)
    from.broken.status = undefined
    from.asked.length = 0
    await readFolderAgain({ ...input(from), needs: ["status", "permission", "question"] })
    expect(from.asked).toEqual(["status", "question"])
    expect(from.known()).toEqual(["agent", "command", "config", "permission", "status"])
    expect(from.session.data.session_status.ses_open).toEqual({ type: "busy" })
  })

  test("comes from the second request where nobody answers the first, which is given up without a word", async () => {
    const from = engine({ agent: never, status: never })
    const translated = reload({ ...from, mcp: true })
    await until(() => from.known().length === 4)
    from.broken.agent = undefined
    from.broken.status = undefined
    await readFolderAgain({ ...input(from), needs: NEEDS })
    expect(from.known()).toEqual([...NEEDS])
    expect(from.store[0].agent.map((agent) => agent.name)).toEqual(["build"])
    // The first requests have ended too.
    await until(() => from.store[0].status_read === true && from.store[0].agent_read === true)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(translated).not.toContain("toast.project.reloadFailed.title")
  })

  const asking = (id: string, parentID?: string) => ({
    data: { id, parentID, directory: "/project", time: { created: 1, updated: 1 } },
  })
  const requests = [{ id: "req_1", sessionID: "ses_helper" }]

  test("takes a session that asks and whose read nobody answers for no more than one attempt", async () => {
    const reads: (AbortSignal | undefined)[] = []
    const from = engine(
      {},
      {
        requests,
        read: (id, signal) => (reads.push(signal) === 1 ? never({ signal }) : Promise.resolve(asking(id))),
      },
    )
    const translated = reload({ ...from, mcp: true })
    await until(() => from.known().length === 4 && !!from.session.data.question.ses_helper)
    expect(from.known()).toEqual(["agent", "command", "config", "status"])
    // What it asks shows all the same.
    expect(from.session.data.question.ses_helper?.map((item) => item.id)).toEqual(["req_1"])

    await readFolderAgain({ ...input(from), needs: NEEDS })
    expect(from.known()).toEqual([...NEEDS])
    expect(reads).toHaveLength(2)
    expect(reads.map((signal) => signal?.aborted)).toEqual([true, false])
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(translated).not.toContain("toast.project.reloadFailed.title")
  })

  test("does not wait for a session that asks and is not there any more", async () => {
    const from = engine({}, { requests, read: async () => ({ data: undefined }) })
    reload({ ...from, mcp: true })
    await until(() => from.known().length === NEEDS.length)
    expect(from.known()).toEqual([...NEEDS])
  })

  test.each([
    ["the session that asks", async () => unavailable()],
    ["the one that started it", async (id: string) => (id === "ses_helper" ? asking(id, "ses_middle") : unavailable())],
  ])("leaves the requests unknown while %s cannot be read", async (_, read) => {
    const from = engine({}, { requests, read })
    reload({ ...from, mcp: true })
    await until(() => from.known().length === 4 && !!from.session.data.question.ses_helper)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(from.known()).toEqual(["agent", "command", "config", "status"])
  })

  const input = (from: ReturnType<typeof engine>) => ({
    directory: "/project",
    scope: ServerScope.local,
    sdk: from.sdk,
    store: from.store[0],
    setStore: from.store[1],
    queryClient: from.queryClient,
    session: from.session,
  })
})

describe("fetchLatest", () => {
  // server-sync's loadReferences joins a references fetch, and a reload after the engine changed cancels that fetch to
  // start a new one. The joined call follows the new fetch instead of rejecting with nothing to catch it.
  test("a call that joined a fetch a restart cancels gets the newer result", async () => {
    const queryClient = new QueryClient()
    const answers: PromiseWithResolvers<string>[] = []
    const options = {
      queryKey: ["references"],
      queryFn: () => {
        const next = Promise.withResolvers<string>()
        answers.push(next)
        return next.promise
      },
    }
    const started = queryClient.fetchQuery(options)
    const plain = queryClient.fetchQuery(options).catch((error: unknown) => error)
    const joined = fetchLatest(queryClient, options)
    const restarted = fetchLatest(queryClient, options, true)
    await until(() => answers.length === 2)
    answers[0].resolve("old")
    answers[1].resolve("new")

    expect(await restarted).toBe("new")
    expect(await joined).toBe("new")
    expect(await started).toBe("new")
    // What server-sync's plain fetchQuery got before.
    expect(await plain).toBeInstanceOf(CancelledError)
  })
})

describe("query keys", () => {
  test("partitions identical directories by server scope", () => {
    const client = {} as VectorClient
    const remote = "https://debian.example" as typeof ServerScope.local

    expect([...loadPathQuery(ServerScope.local, "/repo", client).queryKey]).toEqual(["local", "/repo", "path"])
    expect([...loadPathQuery(remote, "/repo", client).queryKey]).toEqual(["https://debian.example", "/repo", "path"])
    expect([...loadProvidersQuery(remote, null, client).queryKey]).toEqual([
      "https://debian.example",
      null,
      "providers",
    ])
  })
})
