import type {
  Config,
  McpLocalConfig,
  McpRemoteConfig,
  McpResource,
  VectorClient,
  Path,
  Project,
  ProviderAuthResponse,
  Session,
} from "@vectordevai/sdk/v2/client"
import { showToast } from "@/utils/toast"
import { Binary } from "@vectordevai/core/util/binary"
import { getFilename } from "@vectordevai/core/util/path"
import {
  type Accessor,
  batch,
  createEffect,
  createMemo,
  createRoot,
  createSignal,
  getOwner,
  on,
  onCleanup,
  onMount,
  untrack,
} from "solid-js"
import { createStore, produce, reconcile, type SetStoreFunction } from "solid-js/store"
import { useLanguage } from "@/context/language"
import type { InitError } from "../pages/error"
import { ServerSDK } from "./server-sdk"
import {
  bootstrapDirectory,
  bootstrapGlobal,
  coveredByBootstrap,
  clearProviderRev,
  fetchLatest,
  forgetFolder,
  loadAgentsQuery,
  loadCommandsQuery,
  loadGlobalConfigQuery,
  loadPathQuery,
  loadProjectsQuery,
  loadProvidersQuery,
  loadReferencesQuery,
  readFolderAgain,
} from "./global-sync/bootstrap"
import { createChildStoreManager } from "./global-sync/child-store"
import { askingHelpers } from "./global-sync/asking-helpers"
import { applyDirectoryEvent, applyGlobalEvent } from "./global-sync/event-reducer"
import {
  estimateRootSessionCount,
  estimateRootSessionTotal,
  loadFolderActivity,
  loadRootSessionsWithFallback,
  moreRootSessions,
} from "./global-sync/session-load"
import { trimSessions } from "./global-sync/session-trim"
import { isInternalSession } from "@/utils/internal-sessions"
import { readSignatureMirror } from "@/signature/flag"
import type { FolderNeed, ProjectMeta, State } from "./global-sync/types"
import { SESSION_RECENT_LIMIT } from "./global-sync/types"
import { formatServerError, isFolderGoneError, isPassingError } from "@/utils/server-errors"
import { queryOptions, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/solid-query"
import { createRefreshQueue } from "./global-sync/queue"
import { directoryKey, type DirectoryKey } from "./global-sync/utils"
import { PathKey } from "@/utils/path-key"
import { createDirSyncContext } from "./directory-sync"
import { createSimpleContext } from "@vectordevai/ui/context"
import { NormalizedProviderListResponse } from "@vectordevai/session-ui/context"
import { createRefCountMap } from "@/utils/refcount"
import { useGlobal } from "./global"
import { isManagedAgentWorkspacePath, ServerConnection, useServer } from "./server"
import { retry } from "@vectordevai/core/util/retry"
import type { ServerScope } from "@/utils/server-scope"
import { persisted } from "@/utils/persist"
import { Worktree } from "@/utils/worktree"
import { addMcp, authenticateMcp, signInMcp, toggleMcp } from "./global-sync/mcp"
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
    networkMode: "always",
    queryFn: () => sdk.mcp.status().then((r) => r.data ?? {}),
  })

export const loadMcpResourcesQuery = (scope: ServerScope, directory: string, sdk: VectorClient) =>
  queryOptions<Record<string, McpResource>>({
    queryKey: [scope, directory, "mcpResources"] as const,
    networkMode: "always",
    queryFn: () => sdk.experimental.resource.list().then((r) => r.data ?? {}),
    placeholderData: {},
  })

export const loadLspQuery = (scope: ServerScope, directory: string, sdk: VectorClient) =>
  queryOptions({
    queryKey: [scope, directory, "lsp"] as const,
    networkMode: "always",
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
    commands: (directory: PathKey) => loadCommandsQuery(scope, directory, sdkFor(directory)),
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
  // Directories whose engine was reloaded, until their next load.
  const reloaded = new Set<string>()
  const sessionLoads = new Map<string, Promise<void>>()
  const sessionMeta = new Map<string, { limit: number }>()
  const sessionLoadToastAt = new Map<string, number>()
  // The folders whose sessions the Signature sidebar lists (project.watch), by the connection they were last read in,
  // and those whose activity it has read.
  const watched = new Map<string, number>()
  const activityRead = new Set<string>()
  // The folders that were started (bootstrapInstance). A worktree or copy that only has rows in the sidebar is not.
  const started = new Set<string>()
  // Agents' own folders the engine says are not there, as those of merged agents. Until the connection comes back nothing
  // asks for them again. No other folder is among them: its drive can come back, and the person should hear of it.
  const [gone, setGone] = createStore<Record<string, boolean | undefined>>({})
  // Every folder a project ever named as one of its worktrees, and those the engine says are not there. One is often
  // deleted outside the app, which is nothing to tell, and the engine lists it until it looks. A reload of the engine
  // asks for them no more. They can be back at any time, and a second clone of a repository is among them, with a drive
  // that may be off: whoever opens one asks again, and hears of it (`open`).
  const worktrees = new Set<string>()
  const away = new Set<string>()
  // Any other folder whose start failed since it is not there, as on a drive that is off: `open` starts it again.
  const unstarted = new Set<string>()
  // Those the person asked for again while the start that is to fail was still on its way.
  const again = new Set<string>()
  const lose = (directory: string) => {
    const key = directoryKey(directory)
    if (isManagedAgentWorkspacePath(directory)) {
      setGone(key, true)
      return true
    }
    if (!worktrees.has(key) || globalStore.project.some((project) => directoryKey(project.worktree) === key))
      return false
    away.add(key)
    return true
  }
  /**
   * A person opened a chat in the folder, or has a message waiting for it. A worktree that did not load is asked for: it
   * is started again when it is back, and else the person hears that it is not there. Any other folder says so itself.
   * `again`: its chat said that the folder is not there, and the person pressed "Try again".
   */
  async function open(directory: string, options?: { again?: boolean }) {
    const key = directoryKey(directory)
    // Before the projects are read nothing tells a worktree from another folder.
    await queryClient.ensureQueryData({ queryKey: [serverSDK.scope, "bootstrap"] }).catch(() => {})
    // If it is still not there, its start says so.
    if (unstarted.has(key)) return queue.push(directory)
    if (options?.again && started.has(key) && children.children[key]?.[0].status !== "complete") again.add(key)
    if (options?.again) void readMissing(key)
    if (!worktrees.has(key) || isManagedAgentWorkspacePath(directory)) return
    if (!away.has(key) && children.children[key]?.[0].status === "complete") return
    // Its start asks for the agents too: at the same time, the two share the request.
    const answer = await queryClient
      .fetchQuery(queryOptionsApi.agents(key))
      .then(() => ({ error: undefined }))
      .catch((error: unknown) => ({ error }))
    if (!answer.error) return found(key)
    if (!isFolderGoneError(answer.error) || !lose(directory)) return
    // A chat and a message that waits can both ask, and a list read before the projects were has said it already.
    const now = Date.now()
    if (now - (sessionLoadToastAt.get(key) ?? 0) <= 15_000) return
    sessionLoadToastAt.set(key, now)
    showToast({
      variant: "error",
      title: language.t("toast.project.reloadFailed.title", { project: getFilename(directory) }),
      description: formatServerError(answer.error, language.t),
    })
  }
  /** What the screen shows of the folder and never came. One still on its way may have been asked for too early. */
  const readMissing = async (key: DirectoryKey) => {
    const missing = {
      type: "active" as const,
      predicate: (query: { queryKey: readonly unknown[]; state: { data: unknown } }) =>
        query.queryKey[0] === serverSDK.scope && query.queryKey[1] === key && query.state.data === undefined,
    }
    await queryClient.refetchQueries(missing, { cancelRefetch: false })
    await queryClient.refetchQueries(missing, { cancelRefetch: false })
  }
  /** The engine read the folder: what it was not asked for while it was away is read now, if it had started up. */
  const found = (key: DirectoryKey) => {
    if (away.delete(key) && children.children[key]?.[0].status !== "loading") queue.push(key)
  }
  // The folders the engine may have more sessions for than `sessionCount` says, or never answered for.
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
    untrack(() => globalStore.project.flatMap((project) => project.sandboxes ?? [])).forEach((directory) =>
      worktrees.add(directoryKey(directory)),
    )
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

  // A read already on its way may have started before the servers changed, so it starts over.
  function loadCommands(directory: string, setStore: SetStoreFunction<State>) {
    if (untrack(() => gone[directoryKey(directory)])) return
    void fetchLatest(queryClient, queryOptionsApi.commands(directoryKey(directory)), true)
      .then((commands) => {
        setStore("command", commands)
        setStore("known", { command: true })
      })
      .catch((err) => {
        if (isFolderGoneError(err) && lose(directory)) return
        showToast({
          variant: "error",
          title: language.t("toast.project.reloadFailed.title", { project: getFilename(directory) }),
          description: formatServerError(err, language.t),
        })
      })
  }

  const children = createChildStoreManager({
    owner,
    scope: serverSDK.scope,
    persist: persisted,
    isBooting: (directory) => booting.has(directory),
    isLoadingSessions: (directory) => sessionLoads.has(directory),
    onBootstrap: (directory) => {
      void bootstrapInstance(directory)
    },
    onMcp: loadCommands,
    onDispose: (directory) => {
      const key = directoryKey(directory)
      queue.clear(key)
      reloaded.delete(key)
      sessionMeta.delete(key)
      watched.delete(key)
      activityRead.delete(key)
      started.delete(key)
      unstarted.delete(key)
      again.delete(key)
      setUncounted(key, undefined)
      sdkCache.delete(key)
      estimated.delete(key)
      active.delete(key)
      clearProviderRev(serverSDK.scope, key)
    },
    translate: language.t,
    queryOptions: queryOptionsApi,
    isGone: (directory) => gone[directoryKey(directory)] ?? false,
    global: {
      provider: globalStore.provider,
    },
  })

  // When each directory's list last gave an estimate of its root sessions, and once all of them were read, which ones are
  // not archived: their number is the count.
  const estimated = new Map<string, number>()
  const active = new Map<string, Set<string>>()
  /** Whether a session was archived before this event of it, which decides if the estimate still has it. */
  const wasArchivedBefore = (key: string, info: Session, deleted: boolean) => {
    const known = session.get(info.id)
    if (known) return !!known.time.archived
    // This window never read it. One archived since the estimate is still in there, and this event says it left.
    return !!info.time.archived && (deleted || info.time.archived < (estimated.get(key) ?? 0))
  }

  // For each read of a directory's sessions on its way, the sessions an event spoke of since it began.
  const reading = new Set<Set<string>>()
  const rootReads = new Map<string, Promise<{ rows: Session[]; changed: ReadonlySet<string> }>>()
  /**
   * `load` reads every root session of a directory, archived ones too. Counts them, and brings what the app holds up to
   * date where it missed that one was archived or unarchived. `changed` in the answer: what an event said of these
   * sessions meanwhile is newer than their rows. Views that ask at the same time share one read.
   */
  function readRoots(directory: string, load: () => Promise<Session[]>) {
    const connection = untrack(reconnects)
    // Not one from before the connection was down: nothing tells what it missed.
    const id = `${connection}:${directoryKey(directory)}`
    const pending = rootReads.get(id)
    if (pending) return pending
    const changed = new Set<string>()
    reading.add(changed)
    const read = load()
      .then((rows) => {
        found(directoryKey(directory))
        if (connection === untrack(reconnects)) applyRoots(directory, rows, changed)
        return { rows, changed }
      })
      .finally(() => {
        reading.delete(changed)
        rootReads.delete(id)
      })
    rootReads.set(id, read)
    return read
  }

  function applyRoots(directory: string, rows: readonly Session[], changed: ReadonlySet<string>) {
    const key = directoryKey(directory)
    const child = children.children[key]
    if (!child) return
    const roots = rows.filter((row) => !row.parentID && !isInternalSession(row) && !changed.has(row.id))
    const spoken = [...changed].flatMap((id) => session.get(id) ?? [])
    const ids = [
      ...roots,
      ...spoken.filter((item) => directoryKey(item.directory) === key && !item.parentID && !isInternalSession(item)),
    ].flatMap((item) => (item.time.archived ? [] : [item.id]))
    active.set(key, new Set(ids))
    batch(() => {
      roots.forEach((row) => {
        const known = session.get(row.id)
        if (known && !!known.time.archived !== !!row.time.archived) session.remember({ ...row, time: { ...row.time } })
      })
      child[1]("sessionCount", ids.length)
      setUncounted(key, false)
    })
  }

  /** The session store's read of one session, tried twice more when the server is busy or away. */
  const resolveAgain: typeof session.resolve = (id, options) =>
    retry(() => session.resolve(id, options), {
      retryIf: (error) => !options?.signal?.aborted && isPassingError(error),
    })

  // Sessions that this window only knows by their id, as the one above a helper.
  const lookedUp = new Set<string>()
  /**
   * Reads the sessions the session store does not have, each once per connection: the server may no longer have it.
   * Called in an effect, so that it runs again after a reconnect.
   */
  function lookUp(ids: readonly string[]) {
    reconnects()
    ids
      .filter((id) => !untrack(() => session.get(id)) && !lookedUp.has(id))
      .forEach((id) => {
        lookedUp.add(id)
        void resolveAgain(id)
          .then(() => lookedUp.delete(id))
          .catch(() => {})
      })
  }

  // Lists a helper that waits for an answer, also when this window opened after it was started.
  createEffect(() => {
    const found = askingHelpers(session.data)
    lookUp(found.unknown)
    untrack(() => {
      found.helpers.forEach((helper) => {
        const child = children.children[directoryKey(helper.directory)]
        if (!child) return
        const at = Binary.search(child[0].session, helper.id, (item) => item.id)
        if (at.found) return
        child[1](
          "session",
          produce((draft) => void draft.splice(at.index, 0, helper)),
        )
      })
    })
  })

  /** `refresh` reads the list again also when the app already holds as much of it as is asked for. */
  async function loadSessions(directory: string, options?: { limit?: number; refresh?: boolean }) {
    const key = directoryKey(directory)
    const pending = sessionLoads.get(key)
    if (pending) {
      await pending
      return loadSessions(directory, options)
    }

    if (untrack(() => gone[key])) return
    children.pin(key)
    const [store, setStore] = children.child(directory, { bootstrap: false })
    const meta = sessionMeta.get(key)
    const retainedLimit = Math.max(store.limit, options?.limit ?? 0, meta?.limit ?? 0)
    if (meta && meta.limit >= retainedLimit && !options?.refresh) {
      const next = trimSessions(store.session, {
        limit: retainedLimit,
        permission: session.data.permission,
        question: session.data.question,
      })
      if (next.length !== store.session.length) {
        setStore("session", reconcile(next, { key: "id" }))
      }
      children.unpin(key)
      return
    }

    const limit = Math.max(retainedLimit + SESSION_RECENT_LIMIT, SESSION_RECENT_LIMIT)
    const at = Date.now()
    const changed = new Set<string>()
    reading.add(changed)
    const promise = queryClient
      .fetchQuery({
        ...queryOptionsApi.sessions(key),
        queryFn: () =>
          loadRootSessionsWithFallback({
            directory,
            limit,
            // Archived sessions would fill the limit and hide older ones from the new sidebar; today's asks as it always
            // did. An engine that does not know the option sends them too, so they are left out here again, and `rows`
            // counts them. The mirror of the switch: this provider is above the settings.
            active: readSignatureMirror(),
            list: (query) => serverSDK.client.session.list(query),
          })
            .then((x) => {
              const rows = x.data ?? []
              // What an event said of a session while the list was on its way is newer than its row.
              const spoken = [...changed]
                .flatMap((id) => session.get(id) ?? [])
                .filter((item) => !item.parentID && directoryKey(item.directory) === key)
              const nonArchived = [...rows.filter((s) => !!s?.id && !changed.has(s.id)), ...spoken]
                .filter((s) => !s.time?.archived && !isInternalSession(s))
                .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
              const limit = Math.max(store.limit, options?.limit ?? 0, sessionMeta.get(key)?.limit ?? 0)
              // A helper may have asked before this directory had a list.
              const asking = askingHelpers(session.data).helpers.filter(
                (helper) =>
                  directoryKey(helper.directory) === key && !store.session.some((item) => item.id === helper.id),
              )
              const childSessions = [...store.session.filter((s) => !!s.parentID), ...asking]
              const next = trimSessions([...nonArchived, ...childSessions], {
                limit,
                permission: session.data.permission,
                question: session.data.question,
              })
              const read = { count: nonArchived.length, rows: rows.length, limit: x.limit, limited: x.limited }
              batch(() => {
                next.forEach(session.remember)
                setStore("sessionTotal", estimateRootSessionTotal(read))
                // The estimate stands until every session was counted; from then on events keep the count.
                if (!active.has(key)) {
                  estimated.set(key, at)
                  setStore("sessionCount", estimateRootSessionCount(read))
                  setUncounted(key, moreRootSessions(read))
                }
                setStore("session", reconcile(next, { key: "id" }))
              })
              sessionMeta.set(key, { limit })
              found(key)
            })
            .catch((err) => {
              if (!sessionMeta.has(key) && !active.has(key)) setUncounted(key, true)
              if (isFolderGoneError(err) && lose(directory)) return
              console.error("Failed to load sessions", err)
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
      reading.delete(changed)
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
    if (untrack(() => gone[key]) || away.has(key)) return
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

  /**
   * Reads what the Signature sidebar shows of a folder, once per connection: what happened while it was down was told
   * by no event. Called in an effect that follows `reconnects`. `retry` reads a list again that never came.
   */
  async function watch(directory: string, options?: { retry?: boolean }) {
    const key = directoryKey(directory)
    const connection = untrack(reconnects)
    const before = watched.get(key)
    if (before === connection && (!options?.retry || sessionMeta.has(key))) return
    watched.set(key, connection)
    await loadSessions(directory, { refresh: before !== undefined })
    await loadActivity(directory)
  }

  async function bootstrapInstance(directory: string) {
    const key = directoryKey(directory)
    if (!key) return
    if (untrack(() => gone[key])) return
    const pending = booting.get(key)
    if (pending) return pending

    // One that is still away tells so again.
    away.delete(key)
    unstarted.delete(key)
    again.delete(key)
    children.pin(key)
    started.add(key)
    const promise = Promise.resolve().then(async () => {
      const child = children.ensureChild(directory)
      const cache = children.vcsCache.get(key)
      if (!cache) return
      const sdk = sdkFor(directory)
      await bootstrapDirectory({
        directory,
        scope: serverSDK.scope,
        mcp: children.mcp(key),
        providers: () => children.providersShown(key),
        references: () => children.referencesShown(key),
        reloaded: reloaded.delete(key),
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
        // One session that cannot be read must not cost the directory its open questions.
        session: { ...session, resolve: resolveAgain },
        onGone: () => {
          if (lose(directory)) return true
          if (again.has(key)) {
            queue.push(directory)
            return true
          }
          unstarted.add(key)
          return false
        },
      })
    })

    booting.set(key, promise)
    void promise.finally(() => {
      booting.delete(key)
      children.unpin(key)
    })
    return promise
  }

  /**
   * A folder that only has rows, with nothing running or waiting in it. A reload of the engine changes nothing there,
   * and starting each one, as for a new provider, holds up what the person waits for.
   */
  const resting = (directory: string) => {
    const key = directoryKey(directory)
    if (!watched.has(key) || started.has(key)) return false
    return untrack(
      () =>
        !Object.values(session.data.info).some(
          (info) =>
            info &&
            directoryKey(info.directory) === key &&
            (session.data.session_working(info.id) ||
              !!session.data.permission[info.id]?.length ||
              !!session.data.question[info.id]?.length),
        ),
    )
  }

  /** Reads the model lists again, or one project's alone. */
  const refreshProviders = (directory?: string) =>
    queryClient.invalidateQueries({
      predicate: (query) =>
        query.queryKey[0] === serverSDK.scope &&
        query.queryKey[2] === "providers" &&
        (!directory || query.queryKey[1] === directoryKey(directory)),
    })

  const unsub = serverSDK.event.listen((e) => {
    const directory = e.name
    const key = directoryKey(directory)
    const event = e.details
    const reconnected = event.type === "server.connected" && connected
    const recent = coveredByBootstrap({
      event: event.type,
      connected: reconnected,
      booting: false,
      bootedAt,
      now: Date.now(),
    })
    const wasArchived =
      (event.type === "session.updated" || event.type === "session.deleted") &&
      wasArchivedBefore(key, event.properties.info, event.type === "session.deleted")

    session.apply(event)
    if (event.type === "session.created" || event.type === "session.updated" || event.type === "session.deleted") {
      const id = event.properties.info.id
      reading.forEach((changed) => changed.add(id))
    }

    // Saving settings reloads the engine, which can turn workflows on or off (I30), and a reconnect may reach another
    // engine: the flags are read again after either.
    if (capabilitiesChanged(event.type, connected)) void capabilitiesQuery.refetch({ cancelRefetch: false })

    if (directory === "global") {
      applyGlobalEvent({
        event,
        project: globalStore.project,
        refresh: () => {
          const booting = event.type === "server.connected" && bootstrap.isFetching
          if (coveredByBootstrap({ event: event.type, connected: reconnected, booting, bootedAt, now: Date.now() }))
            return
          bootstrap.refetch()
        },
        setGlobalProject: setProjects,
      })
      if (event.type === "server.connected") {
        if (connected) {
          lookedUp.clear()
          setGone(reconcile({}))
          away.clear()
          setReconnects((count) => count + 1)
        }
        connected = true
      }
      if (event.type === "server.connected" || event.type === "global.disposed") {
        if (recent) return
        for (const [directory, [store, setStore]] of Object.entries(children.children)) {
          if (event.type === "global.disposed" || reconnected) {
            reloaded.add(directoryKey(directory))
            forgetFolder({ store, setStore })
          }
          if (away.has(directoryKey(directory))) continue
          if (!reconnected && resting(directory)) {
            // What began there before the first connection was told by no event. Its list is asked for only if it failed.
            if (event.type === "server.connected") {
              activityRead.delete(directoryKey(directory))
              void loadSessions(directory).then(() => loadActivity(directory))
            }
            if (event.type === "global.disposed") void refreshProviders(directory)
            continue
          }
          queue.push(directory)
        }
      }
      return
    }

    // A prompt sent to a new workspace waits for one of these, whatever screen is open (prompt-input/submit.ts).
    if (event.type === "worktree.ready") {
      Worktree.ready(serverSDK.scope, directory)
      // It can be made where a deleted one was.
      queue.rejoin(directory)
      setGone(key, undefined)
      found(key)
    }
    if (event.type === "worktree.failed")
      Worktree.failed(serverSDK.scope, directory, event.properties.message ?? language.t("common.requestFailed"))

    const existing = children.children[key]
    if (!existing) return
    children.mark(key)
    const [store, setStore] = existing
    if (event.type === "server.instance.disposed") {
      reloaded.add(key)
      forgetFolder({ store, setStore })
    }
    // To answer, the engine would load a folder it is deleting anew, and fail. One that stays is read whole again.
    const unlessLeft = (read: () => void) => () => {
      if (!queue.left(directory)) read()
    }
    applyDirectoryEvent({
      event,
      directory,
      store,
      setStore,
      push: (folder) => {
        if (!resting(folder)) return queue.push(folder)
        // Its models can be others now, and are asked for only where something reads them.
        void refreshProviders(folder)
      },
      retainedLimit: sessionMeta.get(key)?.limit,
      sessionContent: false,
      permission: session.data.permission,
      question: session.data.question,
      wasArchived,
      active: active.get(key),
      vcsCache: children.vcsCache.get(key),
      // Invalidating reads again only where a view has the query on, and cancels a read that started before the change.
      // The engine tells of both as it loads a folder: a workspace nothing shows, which may be deleted next, is not asked.
      loadLsp: unlessLeft(() => {
        void queryClient.invalidateQueries({ queryKey: queryOptionsApi.lsp(key).queryKey })
      }),
      loadMcp: unlessLeft(() => {
        void queryClient.invalidateQueries({ queryKey: queryOptionsApi.mcp(key).queryKey })
        void queryClient.invalidateQueries({ queryKey: queryOptionsApi.mcpResources(key).queryKey })
      }),
      // Only a directory with MCP on has the command list; turning it on reads the list anew (onMcp).
      loadCommands: unlessLeft(() => {
        if (children.mcp(key)) loadCommands(directory, setStore)
      }),
      loadReferences: unlessLeft(() => {
        void queryClient.invalidateQueries({ queryKey: queryOptionsApi.references(key).queryKey })
      }),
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
    watch,
    open,
    /** Whether the engine may have more of a folder's sessions than its store's `sessionCount` says. */
    uncounted: (directory: string) => uncounted[directoryKey(directory)] ?? false,
    /** Whether a folder's sessions were read, or could not be: until then its empty list says nothing. */
    listed: (directory: string) => uncounted[directoryKey(directory)] !== undefined,
    /** Whether the engine said this agent's folder is not there any more, which is for good. */
    gone: (directory: string) => gone[directoryKey(directory)] ?? false,
    /** The engine said this folder is not there. True when that is nothing to tell the person: see `gone` and `away`. */
    lose,
    /** Asks again for what the engine has not answered about a folder that starts up. */
    async readAgain(directory: string, needs: readonly FolderNeed[]) {
      const key = directoryKey(directory)
      if (gone[key]) return
      const [store, setStore] = children.ensureChild(directory)
      await readFolderAgain({
        directory,
        scope: serverSDK.scope,
        sdk: sdkFor(directory),
        store,
        setStore,
        queryClient,
        session: { ...session, resolve: resolveAgain },
        needs,
      })
    },
    readRoots,
    /** Deletes a workspace of the project at `root`. The engine disposes its instance, which must not load it again. */
    async removeWorkspace(root: string, directory: string) {
      queue.leave(directory)
      return serverSDK.client.worktree
        .remove({ directory: root, worktreeRemoveInput: { directory } })
        .then((result) => result.data)
        .catch((error) => {
          queue.rejoin(directory)
          const key = directoryKey(directory)
          if (children.children[key]) {
            queue.push(directory)
            // The refresh leaves these out.
            void queryClient.invalidateQueries({ queryKey: queryOptionsApi.lsp(key).queryKey })
          }
          throw error
        })
    },
    meta(directory: string, patch: ProjectMeta) {
      children.projectMeta(directory, patch)
    },
    icon(directory: string, value: string | undefined) {
      children.projectIcon(directory, value)
    },
  }

  const updateConfigMutation = useMutation(() => ({
    // A setting goes back to its default by name: a field left out of a config is left as it is. The client drops a
    // body with nothing in it, which the engine refuses, so the empty block it belongs to is sent along.
    mutationFn: (input: Config | { reset: "compaction.max_context" }) =>
      serverSDK.client.global.config.update(
        "reset" in input ? { reset: input.reset, config: { compaction: {} } } : { config: input },
      ),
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

  // The engine can report the folders it reloaded for a save before the save itself has answered.
  createEffect(
    on(
      () => globalStore.reload,
      (reload) => {
        if (reload === undefined) queue.resume()
      },
      { defer: true },
    ),
  )

  /** Resolves once `read` holds for the project's store. */
  const settled = (directory: string, read: (store: State) => boolean) =>
    new Promise<void>((resolve) =>
      createRoot((dispose) => {
        const [store] = children.child(directory, { bootstrap: false })
        createEffect(() => {
          if (!read(store)) return
          resolve()
          queueMicrotask(dispose)
        })
      }),
    )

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
    refreshProviders,
    /** Resolves once the project's store holds its own model list, or that list could not be read. */
    providersSettled: (directory: string) => settled(directory, (store) => store.provider_ready),
    /** The same for the project's agents. */
    agentsSettled: (directory: string) =>
      settled(
        directory,
        // Nothing asks for those of a folder that is gone: a message sent there fails with words instead of waiting.
        (store) => store.agent_read === true || store.agent.length > 0 || gone[directoryKey(directory)] === true,
      ),
    // bootstrap,
    updateConfig: updateConfigMutation.mutateAsync,
    project: projectApi,
    session,
    /** How many times the event stream has reconnected; nothing that happened while it was down was delivered. */
    reconnects,
    lookUp,
    /** What this server's engine supports; every flag is off until it answers, and for an engine without the route. */
    capabilities: () => capabilitiesQuery.data ?? NO_CAPABILITIES,
    /** Whether the engine has answered for its flags, or failed to for good; until then they all read off. */
    capabilitiesRead: () => !capabilitiesQuery.isPending,
    /**
     * What is known of the flags: "reading" while the engine is asked, "answered" once it said them, and "failed" when
     * no engine answered the last time, so a flag that reads off may only be unread.
     */
    capabilitiesState: () => {
      if (capabilitiesQuery.isPending || capabilitiesQuery.fetchStatus !== "idle") return "reading"
      return !capabilitiesQuery.isError && capabilitiesQuery.data?.answered ? "answered" : "failed"
    },
    /** Nothing answered the last time, or only with a failure: not even as an engine from before the route does. */
    capabilitiesUnreached: () => capabilitiesQuery.isError || capabilitiesQuery.data?.failed === true,
    rereadCapabilities: () => capabilitiesQuery.refetch(),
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
      toggle: async (directory: string, name: string, showSignInLink: (url: string) => void) => {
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
          authenticate: () =>
            authenticateMcp({
              mcp: sdk.mcp,
              name,
              listen: (heard) =>
                serverSDK.event.listen((e) => {
                  if (directoryKey(e.name) === key) heard(e.details)
                }),
              show: showSignInLink,
            }),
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
