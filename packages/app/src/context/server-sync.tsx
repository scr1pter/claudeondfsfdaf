import type {
  Config,
  McpLocalConfig,
  McpRemoteConfig,
  McpResource,
  VectorClient,
  Path,
  Project,
  ProviderAuthResponse,
} from "@vectordevai/sdk/v2/client"
import { showToast } from "@/utils/toast"
import { getFilename } from "@vectordevai/core/util/path"
import { type Accessor, batch, createMemo, createSignal, getOwner, onCleanup, onMount, untrack } from "solid-js"
import { createStore, produce, reconcile } from "solid-js/store"
import { useLanguage } from "@/context/language"
import type { InitError } from "../pages/error"
import { ServerSDK } from "./server-sdk"
import {
  bootstrapDirectory,
  bootstrapGlobal,
  clearProviderRev,
  fetchLatest,
  loadAgentsQuery,
  loadGlobalConfigQuery,
  loadPathQuery,
  loadProjectsQuery,
  loadProvidersQuery,
  loadReferencesQuery,
} from "./global-sync/bootstrap"
import { createChildStoreManager } from "./global-sync/child-store"
import { applyDirectoryEvent, applyGlobalEvent } from "./global-sync/event-reducer"
import {
  estimateRootSessionTotal,
  loadFolderActivity,
  loadRootSessionsWithFallback,
  moreRootSessions,
} from "./global-sync/session-load"
import { trimSessions } from "./global-sync/session-trim"
import { isInternalSession } from "@/utils/internal-sessions"
import type { ProjectMeta } from "./global-sync/types"
import { SESSION_RECENT_LIMIT } from "./global-sync/types"
import { formatServerError } from "@/utils/server-errors"
import { queryOptions, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/solid-query"
import { createRefreshQueue } from "./global-sync/queue"
import { directoryKey } from "./global-sync/utils"
import { PathKey } from "@/utils/path-key"
import { createDirSyncContext } from "./directory-sync"
import { createSimpleContext } from "@vectordevai/ui/context"
import { NormalizedProviderListResponse } from "@vectordevai/session-ui/context"
import { createRefCountMap } from "@/utils/refcount"
import { useGlobal } from "./global"
import { ServerConnection, useServer } from "./server"
import { retry } from "@vectordevai/core/util/retry"
import type { ServerScope } from "@/utils/server-scope"
import { persisted } from "@/utils/persist"
import { addMcp, signInMcp, toggleMcp } from "./global-sync/mcp"
import { createServerSession } from "./server-session"
import {
  NO_CAPABILITIES,
  capabilitiesChanged,
  engineCapabilitiesQuery,
} from "@/features/background-tasks/engine-capabilities"

type GlobalStore = {
  ready: boolean
  error?: InitError
  path: Path
  project: Project[]
  provider: NormalizedProviderListResponse
  provider_auth: ProviderAuthResponse
  config: Config
  reload: undefined | "pending" | "complete"
}

export const loadMcpQuery = (scope: ServerScope, directory: string, sdk: VectorClient) =>
  queryOptions({
    queryKey: [scope, directory, "mcp"] as const,
    queryFn: () => sdk.mcp.status().then((r) => r.data ?? {}),
  })

export const loadMcpResourcesQuery = (scope: ServerScope, directory: string, sdk: VectorClient) =>
  queryOptions<Record<string, McpResource>>({
    queryKey: [scope, directory, "mcpResources"] as const,
    queryFn: () => sdk.experimental.resource.list().then((r) => r.data ?? {}),
    placeholderData: {},
  })

export const loadLspQuery = (scope: ServerScope, directory: string, sdk: VectorClient) =>
  queryOptions({
    queryKey: [scope, directory, "lsp"] as const,
    queryFn: () => sdk.lsp.status().then((r) => r.data ?? []),
  })

function makeQueryOptionsApi(
  scope: ServerScope,
  serverSDK: () => VectorClient,
  sdkFor: (dir: PathKey) => VectorClient,
) {
  return {
    globalConfig: () => loadGlobalConfigQuery(scope, serverSDK()),
    projects: () => loadProjectsQuery(scope, serverSDK()),
    providers: (directory: PathKey | null) =>
      loadProvidersQuery(scope, directory, directory === null ? serverSDK() : sdkFor(directory)),
    path: (directory: PathKey | null) =>
      loadPathQuery(scope, directory, directory === null ? serverSDK() : sdkFor(directory)),
    agents: (directory: PathKey) => loadAgentsQuery(scope, directory, sdkFor(directory)),
    references: (directory: PathKey) => loadReferencesQuery(scope, directory, sdkFor(directory)),
    mcp: (directory: PathKey) => loadMcpQuery(scope, directory, sdkFor(directory)),
    mcpResources: (directory: PathKey) => loadMcpResourcesQuery(scope, directory, sdkFor(directory)),
    lsp: (directory: PathKey) => loadLspQuery(scope, directory, sdkFor(directory)),
    sessions: (directory: PathKey) => ({ queryKey: [scope, directory, "loadSessions"] as const }),
  }
}
export type QueryOptionsApi = ReturnType<typeof makeQueryOptionsApi>

export function createServerSyncContextInner(serverSDK: ServerSDK) {
  const language = useLanguage()
  const owner = getOwner()
  if (!owner) throw new Error("ServerSync must be created within owner")

  const sdkCache = new Map<string, VectorClient>()
  const booting = new Map<string, Promise<void>>()
  const sessionLoads = new Map<string, Promise<void>>()
  const sessionMeta = new Map<string, { limit: number }>()
  const sessionLoadToastAt = new Map<string, number>()
  // The folders whose sessions the Signature sidebar lists (project.watch), and those whose activity it has read.
  const watched = new Map<string, string>()
  const activityRead = new Set<string>()
  // The folders the engine may have more sessions for than `sessionTotal` says, or never answered for.
  const [uncounted, setUncounted] = createStore<Record<string, boolean | undefined>>({})

  const sdkFor = (directory: string) => {
    const key = directoryKey(directory)
    const cached = sdkCache.get(key)
    if (cached) return cached
    const sdk = serverSDK.createClient({
      directory,
      throwOnError: true,
    })
    sdkCache.set(key, sdk)
    return sdk
  }

  const queryOptionsApi = makeQueryOptionsApi(serverSDK.scope, () => serverSDK.client, sdkFor)

  const [configQuery, providerQuery, pathQuery] = useQueries(() => ({
    queries: [queryOptionsApi.globalConfig(), queryOptionsApi.providers(null), queryOptionsApi.path(null)],
  }))

  const [globalStore, setGlobalStore] = createStore<GlobalStore>({
    get ready() {
      return !bootstrap.isPending
    },
    project: [],
    provider_auth: {},
    get path() {
      const EMPTY = { state: "", config: "", worktree: "", directory: "", home: "" }
      if (pathQuery.isLoading) return EMPTY
      return pathQuery.data ?? EMPTY
    },
    get provider() {
      const EMPTY = { all: new Map(), connected: [], default: {} }
      if (providerQuery.isLoading) return EMPTY
      return providerQuery.data ?? EMPTY
    },
    get config() {
      if (configQuery.isLoading) return {}
      return configQuery.data ?? {}
    },
    get reload() {
      return updateConfigMutation.isPending ? "pending" : undefined
    },
  })

  const queryClient = useQueryClient()

  // The engine's capability flags (I30), once per server; a reconnect may mean a different engine, and a settings reload
  // may change a flag, so it reads them again after either (capabilitiesChanged).
  const capabilitiesQuery = useQuery(() => engineCapabilitiesQuery(serverSDK.scope, serverSDK.client))

  let bootedAt = 0
  let bootingRoot = false
  // Each server.connected after the first is a new stream: whatever happened while the old one was down never
  // arrived, so views that show live session content count these to know when to reload it.
  let connected = false
  const [reconnects, setReconnects] = createSignal(0)
  let eventFrame: number | undefined
  let eventTimer: ReturnType<typeof setTimeout> | undefined

  onCleanup(() => {
    if (eventFrame !== undefined) cancelAnimationFrame(eventFrame)
    if (eventTimer !== undefined) clearTimeout(eventTimer)
  })

  const setProjects = (next: Project[] | ((draft: Project[]) => Project[])) => {
    setGlobalStore("project", next)
  }

  const setBootStore = ((...input: unknown[]) => {
    if (input[0] === "project" && Array.isArray(input[1])) {
      setProjects(input[1] as Project[])
      return input[1]
    }
    return (setGlobalStore as (...args: unknown[]) => unknown)(...input)
  }) as typeof setGlobalStore

  const bootstrap = useQuery(() => ({
    queryKey: [serverSDK.scope, "bootstrap"],
    queryFn: async () => {
      await bootstrapGlobal({
        serverSDK: serverSDK.client,
        scope: serverSDK.scope,
        requestFailedTitle: language.t("common.requestFailed"),
        translate: language.t,
        formatMoreCount: (count) => language.t("common.moreCountSuffix", { count }),
        setGlobalStore: setBootStore,
        queryClient,
      })
      bootedAt = Date.now()
      return bootedAt
    },
  }))

  const set = ((...input: unknown[]) => {
    if (input[0] === "project" && (Array.isArray(input[1]) || typeof input[1] === "function")) {
      setProjects(input[1] as Project[] | ((draft: Project[]) => Project[]))
      return input[1]
    }
    return (setGlobalStore as (...args: unknown[]) => unknown)(...input)
  }) as typeof setGlobalStore

  const paused = () => untrack(() => globalStore.reload) !== undefined

  const queue = createRefreshQueue({
    paused,
    key: directoryKey,
    bootstrap: () => fetchLatest(queryClient, { queryKey: [serverSDK.scope, "bootstrap"] }).then(() => {}),
    bootstrapInstance,
  })

  const session = createServerSession(serverSDK.client)

  const children = createChildStoreManager({
    owner,
    scope: serverSDK.scope,
    persist: persisted,
    isBooting: (directory) => booting.has(directory),
    isLoadingSessions: (directory) => sessionLoads.has(directory),
    onBootstrap: (directory) => {
      void bootstrapInstance(directory)
    },
    onMcp: (directory, setStore) => {
      void retry(() =>
        sdkFor(directory)
          .command.list()
          .then((x) => setStore("command", x.data ?? [])),
      ).catch((err) => {
        showToast({
          variant: "error",
          title: language.t("toast.project.reloadFailed.title", { project: getFilename(directory) }),
          description: formatServerError(err, language.t),
        })
      })
    },
    onDispose: (directory) => {
      const key = directoryKey(directory)
      queue.clear(key)
      sessionMeta.delete(key)
      watched.delete(key)
      activityRead.delete(key)
      setUncounted(key, undefined)
      sdkCache.delete(key)
      clearProviderRev(serverSDK.scope, key)
    },
    translate: language.t,
    queryOptions: queryOptionsApi,
    global: {
      provider: globalStore.provider,
    },
  })

  /** `refresh` reads the list again also when the app already holds as much of it as is asked for. */
  async function loadSessions(directory: string, options?: { limit?: number; refresh?: boolean }) {
    const key = directoryKey(directory)
    const pending = sessionLoads.get(key)
    if (pending) {
      await pending
      return loadSessions(directory, options)
    }

    children.pin(key)
    const [store, setStore] = children.child(directory, { bootstrap: false })
    const meta = sessionMeta.get(key)
    const retainedLimit = Math.max(store.limit, options?.limit ?? 0, meta?.limit ?? 0)
    if (meta && meta.limit >= retainedLimit && !options?.refresh) {
      const next = trimSessions(store.session, {
        limit: retainedLimit,
        permission: session.data.permission,
      })
      if (next.length !== store.session.length) {
        setStore("session", reconcile(next, { key: "id" }))
      }
      children.unpin(key)
      return
    }

    const limit = Math.max(retainedLimit + SESSION_RECENT_LIMIT, SESSION_RECENT_LIMIT)
    const promise = queryClient
      .fetchQuery({
        ...queryOptionsApi.sessions(key),
        queryFn: () =>
          loadRootSessionsWithFallback({
            directory,
            limit,
            // Archived sessions would fill the limit and hide older ones. An engine that does not know the option sends
            // them too, so they are left out here again, and `rows` counts them.
            list: (query) => serverSDK.client.session.list({ ...query, archived: false }),
          })
            .then((x) => {
              const rows = x.data ?? []
              const nonArchived = rows
                .filter((s) => !!s?.id)
                .filter((s) => !s.time?.archived && !isInternalSession(s))
                .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
              const limit = Math.max(store.limit, options?.limit ?? 0, sessionMeta.get(key)?.limit ?? 0)
              const childSessions = store.session.filter((s) => !!s.parentID)
              const next = trimSessions([...nonArchived, ...childSessions], {
                limit,
                permission: session.data.permission,
              })
              const read = { count: nonArchived.length, rows: rows.length, limit: x.limit, limited: x.limited }
              batch(() => {
                next.forEach(session.remember)
                setStore("sessionTotal", estimateRootSessionTotal(read))
                setUncounted(key, moreRootSessions(read))
                setStore("session", reconcile(next, { key: "id" }))
              })
              sessionMeta.set(key, { limit })
            })
            .catch((err) => {
              console.error("Failed to load sessions", err)
              if (!sessionMeta.has(key)) setUncounted(key, true)
              const now = Date.now()
              const last = sessionLoadToastAt.get(key) ?? 0
              if (now - last > 15_000) {
                sessionLoadToastAt.set(key, now)
                const project = getFilename(directory)
                showToast({
                  variant: "error",
                  title: language.t("toast.session.listFailed.title", { project }),
                  description: formatServerError(err, language.t),
                })
              }
            })
            .then(() => null),
      })
      .then(() => {})

    sessionLoads.set(key, promise)
    void promise.finally(() => {
      sessionLoads.delete(key)
      children.unpin(key)
    })
    return promise
  }

  /**
   * What runs or waits for an answer in a folder that does not start up: a worktree that only has rows in the sidebar.
   * A folder that does start up reads it by itself (bootstrapInstance), and one without sessions has nothing to read.
   */
  async function loadActivity(directory: string) {
    const key = directoryKey(directory)
    const [store] = children.child(directory, { bootstrap: false })
    if (!store.session.length || activityRead.has(key) || booting.has(key) || store.status !== "loading") return
    activityRead.add(key)
    await loadFolderActivity({ sdk: sdkFor(directory), session }).catch((err) => {
      activityRead.delete(key)
      showToast({
        variant: "error",
        title: language.t("toast.project.reloadFailed.title", { project: getFilename(directory) }),
        description: formatServerError(err, language.t),
      })
    })
  }

  /** Reads what the Signature sidebar shows of a folder, and keeps it right: once now, then after every reconnect. */
  async function watch(directory: string) {
    const key = directoryKey(directory)
    if (watched.has(key)) return
    watched.set(key, directory)
    await loadSessions(directory)
    await loadActivity(directory)
  }

  /** Reads up to `count` more of a folder's root sessions. False when the read failed: a toast has said so. */
  async function loadMoreSessions(directory: string, count: number) {
    const key = directoryKey(directory)
    const [store] = children.child(directory, { bootstrap: false })
    const held = store.session.filter((item) => !item.parentID).length
    const limit = Math.max(held, sessionMeta.get(key)?.limit ?? 0) + count
    // The person asked for this read, so its failure is said also when another one was a moment ago.
    sessionLoadToastAt.delete(key)
    await loadSessions(directory, { limit })
    const read = (sessionMeta.get(key)?.limit ?? 0) >= limit
    if (read && watched.has(key)) void loadActivity(directory)
    return read
  }

  async function bootstrapInstance(directory: string) {
    const key = directoryKey(directory)
    if (!key) return
    const pending = booting.get(key)
    if (pending) return pending

    children.pin(key)
    const promise = Promise.resolve().then(async () => {
      const child = children.ensureChild(directory)
      const cache = children.vcsCache.get(key)
      if (!cache) return
      const sdk = sdkFor(directory)
      await bootstrapDirectory({
        directory,
        scope: serverSDK.scope,
        mcp: children.mcp(key),
        global: {
          config: globalStore.config,
          path: globalStore.path,
          project: globalStore.project,
          provider: globalStore.provider,
        },
        sdk,
        store: child[0],
        setStore: child[1],
        vcsCache: cache,
        loadSessions,
        translate: language.t,
        queryClient,
        session,
      })
    })

    booting.set(key, promise)
    void promise.finally(() => {
      booting.delete(key)
      children.unpin(key)
    })
    return promise
  }

  const unsub = serverSDK.event.listen((e) => {
    const directory = e.name
    const key = directoryKey(directory)
    const event = e.details
    const recent = bootingRoot || Date.now() - bootedAt < 1500

    session.apply(event)

    // Saving settings reloads the engine, which can turn workflows on or off (I30), and a reconnect may reach another
    // engine: the flags are read again after either.
    if (capabilitiesChanged(event.type, connected)) void capabilitiesQuery.refetch({ cancelRefetch: false })

    if (directory === "global") {
      applyGlobalEvent({
        event,
        project: globalStore.project,
        refresh: () => {
          if (recent) return
          bootstrap.refetch()
        },
        setGlobalProject: setProjects,
      })
      if (event.type === "server.connected") {
        if (connected) {
          setReconnects((count) => count + 1)
          watched.forEach((directory) => void loadSessions(directory, { refresh: true }))
        }
        connected = true
      }
      if (event.type === "server.connected" || event.type === "global.disposed") {
        if (recent) return
        for (const directory of Object.keys(children.children)) {
          queue.push(directory)
        }
      }
      return
    }

    const existing = children.children[key]
    if (!existing) return
    children.mark(key)
    const [store, setStore] = existing
    applyDirectoryEvent({
      event,
      directory,
      store,
      setStore,
      push: queue.push,
      retainedLimit: sessionMeta.get(key)?.limit,
      sessionContent: false,
      permission: session.data.permission,
      vcsCache: children.vcsCache.get(key),
      loadLsp: () => {
        void queryClient.fetchQuery(queryOptionsApi.lsp(key))
      },
      // Invalidating reads the status again only where a view has the MCP query on, and cancels a read that started
      // before the server changed.
      loadMcp: () => {
        void queryClient.invalidateQueries({ queryKey: queryOptionsApi.mcp(key).queryKey })
        void queryClient.invalidateQueries({ queryKey: queryOptionsApi.mcpResources(key).queryKey })
      },
      // fetchLatest: a reload after the engine changed cancels a references fetch in flight, and this would otherwise
      // join that fetch and reject with nothing to catch it.
      loadReferences: () => {
        void fetchLatest(queryClient, queryOptionsApi.references(key))
      },
    })
  })

  onCleanup(unsub)
  onCleanup(() => {
    queue.dispose()
  })
  onCleanup(() => {
    for (const directory of Object.keys(children.children)) {
      children.disposeDirectory(directoryKey(directory))
    }
  })

  onMount(() => {
    if (typeof requestAnimationFrame === "function") {
      eventFrame = requestAnimationFrame(() => {
        eventFrame = undefined
        eventTimer = setTimeout(() => {
          eventTimer = undefined
          void serverSDK.event.start()
        }, 0)
      })
    } else {
      eventTimer = setTimeout(() => {
        eventTimer = undefined
        void serverSDK.event.start()
      }, 0)
    }
  })

  const projectApi = {
    loadSessions,
    loadMoreSessions,
    watch,
    /** Whether the engine may have more of a folder's sessions than its store's `sessionTotal` says. */
    uncounted: (directory: string) => uncounted[directoryKey(directory)] ?? false,
    meta(directory: string, patch: ProjectMeta) {
      children.projectMeta(directory, patch)
    },
    icon(directory: string, value: string | undefined) {
      children.projectIcon(directory, value)
    },
  }

  const updateConfigMutation = useMutation(() => ({
    mutationFn: (config: Config) => serverSDK.client.global.config.update({ config }),
    onSuccess: (result) => {
      // The update returns the global config as it stands after the save, every global file merged as a fetch would
      // read it, so a switch that saved it reads the new value at once instead of the old one until the reload below
      // refetches it. A config fetch still in flight started before this save and would put the old config back when
      // it landed, so it is dropped first.
      const configKey = queryOptionsApi.globalConfig().queryKey
      void queryClient.cancelQueries({ queryKey: configKey, exact: true })
      // Updates return Config; retain the managed locks from GET until the refetch answers.
      queryClient.setQueryData(configKey, (previous) =>
        result.data ? { ...result.data, locked: previous?.locked ?? [] } : previous,
      )
      bootstrap.refetch()
      // A permission the save changed (Settings → Agents → Workflows) changes the engine's flags.
      void capabilitiesQuery.refetch({ cancelRefetch: false })
      // Invalidate all provider queries so newly configured custom providers
      // appear immediately in the available provider list across all directories.
      queryClient.invalidateQueries({ queryKey: [serverSDK.scope, null, "providers"] })
      queryClient.invalidateQueries({
        predicate: (query) => query.queryKey[0] === serverSDK.scope && query.queryKey[2] === "providers",
      })
    },
  }))

  return {
    data: globalStore,
    set,
    get ready() {
      return globalStore.ready
    },
    get error() {
      return globalStore.error
    },
    child: children.child,
    peek: children.peek,
    disableMcp: children.disableMcp,
    queryOptions: queryOptionsApi,
    // The global config as this context's query holds it: undefined until it loads, where data.config reads {}, so a
    // setting can wait for its saved value. Read it here rather than with useQuery: a dialog such as Settings renders
    // under the route's QueryClient, not this context's, so a query made there never sees the saves and reloads made
    // here, and reopening Settings showed whatever it read the first time.
    globalConfig: () => configQuery.data,
    globalConfigFailed: () => configQuery.isError,
    refreshProviders: () =>
      queryClient.invalidateQueries({
        predicate: (query) => query.queryKey[0] === serverSDK.scope && query.queryKey[2] === "providers",
      }),
    // bootstrap,
    updateConfig: updateConfigMutation.mutateAsync,
    project: projectApi,
    session,
    /** How many times the event stream has reconnected; nothing that happened while it was down was delivered. */
    reconnects,
    /** What this server's engine supports; every flag is off until it answers, and for an engine without the route. */
    capabilities: () => capabilitiesQuery.data ?? NO_CAPABILITIES,
    /** Whether the engine has answered for its flags, or failed to for good; until then they all read off. */
    capabilitiesRead: () => !capabilitiesQuery.isPending,
    mcp: {
      add: async (
        directory: string,
        name: string,
        config: McpLocalConfig | McpRemoteConfig,
        secrets?: Record<string, string>,
      ) => {
        const key = directoryKey(directory)
        return addMcp({
          mcp: sdkFor(key).mcp,
          name,
          config,
          secrets,
          refresh: async () => {
            await queryClient.refetchQueries(queryOptionsApi.mcp(key))
            await queryClient.refetchQueries(queryOptionsApi.mcpResources(key))
          },
          status: () => children.child(key, { bootstrap: false })[0].mcp[name],
        })
      },
      remove: async (directory: string, name: string) => {
        const key = directoryKey(directory)
        await sdkFor(key).mcp.remove({ name })
        await queryClient.refetchQueries(queryOptionsApi.mcp(key))
        await queryClient.refetchQueries(queryOptionsApi.mcpResources(key))
      },
      refresh: async (directory: string) => {
        const key = directoryKey(directory)
        await queryClient.refetchQueries(queryOptionsApi.mcp(key))
        await queryClient.refetchQueries(queryOptionsApi.mcpResources(key))
      },
      toggle: async (directory: string, name: string) => {
        const key = directoryKey(directory)
        const sdk = sdkFor(key)
        const status = children.child(key, { bootstrap: false })[0].mcp[name].status
        await toggleMcp({
          status,
          connect: async () => {
            await sdk.mcp.connect({ name })
          },
          disconnect: async () => {
            await sdk.mcp.disconnect({ name })
          },
          authenticate: async () => {
            await sdk.mcp.auth.authenticate({ name })
          },
          refresh: async () => {
            await queryClient.refetchQueries(queryOptionsApi.mcp(key))
            await queryClient.refetchQueries(queryOptionsApi.mcpResources(key))
          },
        })
      },
      signIn: async (
        directory: string,
        name: string,
        prompt: { open: (url: string) => void; ask: (url: string, state: string) => Promise<string | undefined> },
      ) => {
        const key = directoryKey(directory)
        await signInMcp({
          mcp: sdkFor(key).mcp,
          name,
          open: prompt.open,
          ask: prompt.ask,
          refresh: async () => {
            await queryClient.refetchQueries(queryOptionsApi.mcp(key))
            await queryClient.refetchQueries(queryOptionsApi.mcpResources(key))
          },
        })
      },
    },
  }
}

export function createServerSyncContext(serverSDK: ServerSDK) {
  const inner = createServerSyncContextInner(serverSDK)
  return Object.assign(inner, {
    ensureDirSyncContext: createRefCountMap(
      (dir) => createDirSyncContext(dir, inner, serverSDK),
      (dir) => inner.disableMcp(dir),
      directoryKey,
    ),
  })
}

export type ServerSync = ReturnType<typeof createServerSyncContext>

export const {
  use: useServerSync,
  useOptional: useOptionalServerSync,
  provider: ServerSyncProvider,
} = createSimpleContext({
  name: "ServerSync",
  // Returns an accessor so the resolved server can change reactively without
  // re-instantiating the subtree (mirrors useServerSDK).
  init: (props: { server?: Accessor<ServerConnection.Any | undefined> }) => {
    const global = useGlobal()
    const language = useLanguage()
    const server = useServer()

    return createMemo<ServerSync>(() => {
      const conn = props.server?.() ?? server.current
      if (!conn) throw new Error(language.t("error.serverSDK.noServerAvailable"))
      return global.ensureServerCtx(conn).sync
    })
  },
})

export function useQueryOptions() {
  const sync = useServerSync()
  return createMemo(() => sync().queryOptions)
}
