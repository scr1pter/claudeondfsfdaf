import type {
  Config,
  VectorClient,
  Path,
  PermissionRequest,
  Project,
  ProviderAuthResponse,
  QuestionRequest,
  ReferenceInfo,
  Session,
} from "@vectordevai/sdk/v2/client"
import { showToast } from "@/utils/toast"
import { getFilename } from "@vectordevai/core/util/path"
import { retry } from "@vectordevai/core/util/retry"
import { batch } from "solid-js"
import { produce, reconcile, unwrap, type SetStoreFunction, type Store } from "solid-js/store"
import type { FolderNeed, State, VcsCache } from "./types"
import type { ServerSession } from "../server-session"
import { cmp, directoryKey, normalizeAgentList, normalizeProviderList } from "./utils"
import {
  formatServerError,
  isFolderGoneError,
  isLocalSessionNotFoundError,
  isSessionNotFoundError,
} from "@/utils/server-errors"
import { CancelledError, QueryClient, queryOptions, type FetchQueryOptions, type QueryKey } from "@tanstack/solid-query"
import { loadMcpQuery, loadMcpResourcesQuery } from "../server-sync"
import { NormalizedProviderListResponse } from "@vectordevai/session-ui/context"
import { ScopedKey, ServerScope } from "@/utils/server-scope"

type GlobalStore = {
  ready: boolean
  path: Path
  project: Project[]
  provider: NormalizedProviderListResponse
  provider_auth: ProviderAuthResponse
  config: Config
  reload: undefined | "pending" | "complete"
}

function waitForPaint() {
  return new Promise<void>((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      resolve()
    }
    const timer = setTimeout(finish, 50)
    if (typeof requestAnimationFrame !== "function") return
    requestAnimationFrame(() => {
      setTimeout(() => {
        clearTimeout(timer)
        finish()
      }, 0)
    })
  })
}

function errors(list: PromiseSettledResult<unknown>[]) {
  return list.filter((item): item is PromiseRejectedResult => item.status === "rejected").map((item) => item.reason)
}

/**
 * fetchQuery for a reload. fetchQuery joins a fetch of the same query that is already in flight, and when something
 * newer refetches that query first, TanStack cancels the older fetch and the joined promise rejects with a silent
 * CancelledError although the newer fetch carries on. Saving a Settings switch twice in a row did exactly that (the
 * second save invalidates the providers the first save's reload is still loading) and showed "Failed to reload
 * <repository>: CancelledError". This follows the newer fetch instead. With `restart`, for a reload after the engine
 * changed, a fetch already in flight may have started before the change and carry the old state, so it is cancelled
 * and the query fetched again, the way TanStack's own cancelRefetch does.
 */
export function fetchLatest<TQueryFnData, TQueryKey extends QueryKey>(
  queryClient: QueryClient,
  options: FetchQueryOptions<TQueryFnData, Error, TQueryFnData, TQueryKey>,
  restart = false,
): Promise<TQueryFnData> {
  if (restart)
    void queryClient.cancelQueries({ queryKey: options.queryKey, exact: true }, { silent: true, revert: false })
  return queryClient.fetchQuery(options).catch((error: unknown) => {
    if (error instanceof CancelledError && error.silent) return fetchLatest(queryClient, options)
    throw error
  })
}

const providerRev = new Map<string, number>()

export function clearProviderRev(scope: ServerScope, directory: string) {
  providerRev.delete(ScopedKey.from(scope, directory))
}

function runAll(list: Array<() => Promise<unknown>>) {
  return Promise.allSettled(list.map((item) => item()))
}

function showErrors(input: {
  errors: unknown[]
  title: string
  translate: (key: string, vars?: Record<string, string | number>) => string
  formatMoreCount: (count: number) => string
}) {
  if (input.errors.length === 0) return
  const message = formatServerError(input.errors[0], input.translate)
  const more = input.errors.length > 1 ? input.formatMoreCount(input.errors.length - 1) : ""
  showToast({
    variant: "error",
    title: input.title,
    description: message + more,
  })
}

export const loadGlobalConfigQuery = (scope: ServerScope, sdk: VectorClient) =>
  queryOptions({
    queryKey: [scope, "config"],
    queryFn: () => retry(() => sdk.global.config.get().then((x) => x.data!)),
  })

export const loadProjectsQuery = (scope: ServerScope, sdk: VectorClient) =>
  queryOptions({
    queryKey: [scope, "project"],
    queryFn: async () => {
      const projects = await retry(() =>
        sdk.project.list().then((x) =>
          (x.data ?? [])
            .filter((p) => !!p?.id)
            .filter((p) => !!p.worktree && !p.worktree.includes("vector-test"))
            .slice()
            .sort((a, b) => cmp(a.id, b.id)),
        ),
      )
      const desktopApi =
        typeof window === "undefined"
          ? undefined
          : (window as unknown as { api?: { pathExists?: (path: string) => Promise<boolean> } }).api
      if (scope !== ServerScope.local || !desktopApi?.pathExists) return projects
      const pathExists = desktopApi.pathExists
      const existing = await Promise.all(
        projects.map(async (project) =>
          (await pathExists(project.worktree).catch(() => false)) ? project : undefined,
        ),
      )
      return existing.filter((project): project is Project => !!project)
    },
  })

export async function bootstrapGlobal(input: {
  serverSDK: VectorClient
  scope: ServerScope
  requestFailedTitle: string
  translate: (key: string, vars?: Record<string, string | number>) => string
  formatMoreCount: (count: number) => string
  setGlobalStore: SetStoreFunction<GlobalStore>
  queryClient: QueryClient
}) {
  const slow = [
    () => input.queryClient.fetchQuery(loadGlobalConfigQuery(input.scope, input.serverSDK)),
    () => input.queryClient.fetchQuery(loadProvidersQuery(input.scope, null, input.serverSDK)),
    () => input.queryClient.fetchQuery(loadPathQuery(input.scope, null, input.serverSDK)),
    () =>
      input.queryClient
        .fetchQuery(loadProjectsQuery(input.scope, input.serverSDK))
        .then((data) => input.setGlobalStore("project", data)),
  ]
  await runAll(slow)
  // showErrors({
  //   errors: errors(),
  //   title: input.requestFailedTitle,
  //   translate: input.translate,
  //   formatMoreCount: input.formatMoreCount,
  // })
}

function groupBySession<T extends { id: string; sessionID: string }>(input: T[]) {
  return input.reduce<Record<string, T[]>>((acc, item) => {
    if (!item?.id || !item.sessionID) return acc
    const list = acc[item.sessionID]
    if (list) list.push(item)
    if (!list) acc[item.sessionID] = [item]
    return acc
  }, {})
}

/** The open requests of a conversation as listed, but as they are now where an event `heard` meanwhile spoke of one. */
function openRequests<T extends { id: string }>(listed: T[], current: T[] = [], heard?: ReadonlySet<string>) {
  return reconcile(
    [...listed.filter((item) => !heard?.has(item.id)), ...current.filter((item) => heard?.has(item.id))].sort((a, b) =>
      cmp(a.id, b.id),
    ),
    { key: "id" },
  )
}

function projectID(directory: string, projects: Project[]) {
  return projects.find((project) => project.worktree === directory || project.sandboxes?.includes(directory))?.id
}

function mergeSession(setStore: SetStoreFunction<State>, session: Session) {
  setStore("session", (list) => {
    const next = list.slice()
    const idx = next.findIndex((item) => item.id >= session.id)
    if (idx === -1) return [...next, session]
    if (next[idx]?.id === session.id) {
      next[idx] = session
      return next
    }
    next.splice(idx, 0, session)
    return next
  })
}

function warmSessions(input: {
  ids: string[]
  store: Store<State>
  setStore: SetStoreFunction<State>
  sdk: VectorClient
}) {
  const known = new Set(input.store.session.map((item) => item.id))
  const ids = [...new Set(input.ids)].filter((id) => !!id && !known.has(id))
  if (ids.length === 0) return Promise.resolve()
  return Promise.all(
    ids.map((sessionID) =>
      retry(() => input.sdk.session.get({ sessionID })).then((x) => {
        const session = x.data
        if (!session?.id) return
        mergeSession(input.setStore, session)
      }),
    ),
  ).then(() => undefined)
}

export const loadProvidersQuery = (scope: ServerScope, directory: string | null, sdk: VectorClient) =>
  queryOptions({
    queryKey: [scope, directory, "providers"],
    // The engine is usually on this computer, so being off the network is no reason to wait.
    networkMode: "always",
    queryFn: () => retry(() => sdk.provider.list().then((x) => normalizeProviderList(x.data!))),
  })

type Ask = <T>(request: (options?: { signal: AbortSignal }) => Promise<T>) => Promise<T>
const plainly: Ask = (request) => request()

export const loadAgentsQuery = (scope: ServerScope, directory: string | null, sdk: VectorClient, ask: Ask = plainly) =>
  queryOptions({
    queryKey: [scope, directory, "agents"],
    networkMode: "always",
    queryFn: () =>
      retry(() => ask((options) => sdk.app.agents(undefined, options)).then((x) => normalizeAgentList(x.data))),
  })

export const loadCommandsQuery = (scope: ServerScope, directory: string, sdk: VectorClient, ask: Ask = plainly) =>
  queryOptions({
    queryKey: [scope, directory, "commands"],
    networkMode: "always",
    queryFn: () => retry(() => ask((options) => sdk.command.list(undefined, options)).then((x) => x.data ?? [])),
  })

export const loadPathQuery = (scope: ServerScope, directory: string | null, sdk: VectorClient) =>
  queryOptions<Path>({
    queryKey: [scope, directory, "path"],
    networkMode: "always",
    queryFn: () => retry(() => sdk.path.get().then((x) => x.data!)),
  })

export const loadReferencesQuery = (scope: ServerScope, directory: string, sdk: VectorClient) =>
  queryOptions<ReferenceInfo[]>({
    queryKey: [scope, directory, "references"] as const,
    networkMode: "always",
    queryFn: () => retry(() => sdk.v2.reference.list().then((x) => x.data?.data ?? [])).catch(() => []),
    placeholderData: [],
  })

/**
 * Whether the app's own first load, still running or just done, already answers the first event stream. A busy engine
 * opens that stream only while the load still runs. Projects are read again all the same: a session may have finished
 * or asked something between their read and the stream. A stream that comes back (`connected`) is never covered: no load
 * before it knows what happened while it was down. Nor is an engine that was reloaded (`global.disposed`), as after a
 * key was removed: what was loaded right before it may no longer hold.
 */
export function coveredByBootstrap(input: {
  event: string
  connected: boolean
  booting: boolean
  bootedAt: number
  now: number
}) {
  if (input.event !== "server.connected" || input.connected) return false
  return input.booting || input.now - input.bootedAt < 1500
}

type FolderReads = {
  directory: string
  scope: ServerScope
  sdk: VectorClient
  store: Store<State>
  setStore: SetStoreFunction<State>
  queryClient: QueryClient
  session?: ServerSession
}

/** What each folder is being asked right now, so that a request nobody answers can be given up. */
const asking = new WeakMap<Store<State>, Map<FolderNeed, AbortController>>()

/** The reads of a folder that a queued message can need. Each says in `known` that the engine answered it. */
function folderReads(
  input: FolderReads & {
    /** Do not wait for a list that is already on its way: it can be old, or never come. */
    restart: boolean
    /** The requests an event spoke of since these reads began. */
    heard?: ReadonlySet<string>
  },
): Record<FolderNeed, () => Promise<unknown>> {
  const key = directoryKey(input.directory)
  const answered = (need: FolderNeed) => input.setStore("known", { [need]: true })
  const ask =
    (need: FolderNeed): Ask =>
    (request) => {
      const giveUp = new AbortController()
      asking.set(input.store, (asking.get(input.store) ?? new Map()).set(need, giveUp))
      return new Promise((resolve, reject) => {
        // Given up for a newer request, which is no failure to show. What this one still brings is old.
        giveUp.signal.addEventListener("abort", () => reject(new CancelledError({ silent: true })), { once: true })
        request({ signal: giveUp.signal }).then(resolve, reject)
      })
    }
  // One that was given up has read nothing: the newer request says when that is done.
  const done = (read: "config_read" | "status_read", request: Promise<unknown>) =>
    request.then(
      () => input.setStore(read, true),
      (error: unknown) => {
        if (!(error instanceof CancelledError)) input.setStore(read, true)
        throw error
      },
    )
  /**
   * Reads a session that asks, with those above it: the conversation that started a helper is asked by it too. Says
   * whether they are all known. One that is not there any more asks nobody.
   */
  const lineage = (sessionID: string, signal?: AbortSignal): Promise<boolean> =>
    input.session!.resolve(sessionID, { signal }).then(
      (info) => !info.parentID || lineage(info.parentID, signal).catch(() => false),
      (error: unknown) => {
        if (isSessionNotFoundError(error, sessionID) || isLocalSessionNotFoundError(error, sessionID)) return true
        throw error
      },
    )

  return {
    // A fetch, not ensureQueryData: a re-bootstrap follows an engine
    // dispose, for example after Settings → Agents turns a subagent off,
    // and cached agents would keep the removed agent in the @ list.
    agent: () =>
      fetchLatest(input.queryClient, loadAgentsQuery(input.scope, key, input.sdk, ask("agent")), input.restart)
        .then((data) => {
          input.setStore("agent", data)
          answered("agent")
        })
        .finally(() => input.setStore("agent_read", true)),
    config: () =>
      done(
        "config_read",
        retry(() =>
          ask("config")((options) => input.sdk.config.get(undefined, options)).then((x) => {
            input.setStore("config", reconcile(x.data!, { merge: false }))
            answered("config")
          }),
        ),
      ),
    status: () =>
      done(
        "status_read",
        retry(() => {
          const before = Object.fromEntries(
            Object.entries(input.session?.data.session_status ?? {}).map(([id, status]) => [id, status.type]),
          )
          return ask("status")((options) => input.sdk.session.status(undefined, options)).then(async (x) => {
            if (!input.session) {
              input.setStore("session_status", x.data!)
              answered("status")
              return
            }
            const statuses = x.data ?? {}
            input.session.set(
              "session_status",
              produce((draft) => {
                for (const sessionID of Object.keys(draft)) {
                  if (statuses[sessionID]) continue
                  // A message sent since the question was asked: the answer does not know of it yet.
                  if (before[sessionID] !== draft[sessionID]?.type) continue
                  if (input.session?.get(sessionID)?.directory === input.directory) delete draft[sessionID]
                }
              }),
            )
            for (const [sessionID, status] of Object.entries(statuses)) {
              input.session.set("session_status", sessionID, reconcile(status))
            }
            answered("status")
            // Warm session info only after seeding statuses so a stalled session
            // fetch cannot park busy indicators behind it, mirroring how live
            // session.status events apply first and resolve info in the background.
            await Promise.all(
              Object.keys(statuses).map((sessionID) => input.session!.resolve(sessionID).catch(() => undefined)),
            )
          })
        }),
      ),
    command: () =>
      fetchLatest(
        input.queryClient,
        loadCommandsQuery(input.scope, key, input.sdk, ask("command")),
        input.restart,
      ).then((data) => {
        input.setStore("command", data)
        answered("command")
      }),
    permission: () =>
      retry(() =>
        ask("permission")((options) =>
          input.sdk.permission.list(undefined, options).then((x) => {
            if (options?.signal.aborted) return
            const ids = (x.data ?? []).map((perm) => perm?.sessionID).filter((id): id is string => !!id)
            const grouped = groupBySession(
              (x.data ?? []).filter((perm): perm is PermissionRequest => !!perm?.id && !!perm.sessionID),
            )
            const warm = input.session
              ? Promise.all(ids.map((id) => lineage(id, options?.signal))).then((lines) => lines.every(Boolean))
              : warmSessions({ ids, store: input.store, setStore: input.setStore, sdk: input.sdk }).then(() => true)
            // Before the sessions are read: a stalled read must not hide what waits for an answer.
            batch(() => {
              const current = input.session?.data.permission ?? input.store.permission
              for (const sessionID of Object.keys(current)) {
                if (grouped[sessionID]) continue
                if (input.session?.get(sessionID)?.directory !== input.directory) continue
                const value = openRequests([], current[sessionID], input.heard)
                if (input.session) input.session.set("permission", sessionID, value)
                if (!input.session) input.setStore("permission", sessionID, value)
              }
              for (const [sessionID, permissions] of Object.entries(grouped)) {
                const value = openRequests(permissions, current[sessionID], input.heard)
                if (input.session) input.session.set("permission", sessionID, value)
                if (!input.session) input.setStore("permission", sessionID, value)
              }
            })
            return warm
          }),
        ),
      ).then((known) => known && answered("permission")),
    question: () =>
      retry(() =>
        ask("question")((options) =>
          input.sdk.question.list(undefined, options).then((x) => {
            if (options?.signal.aborted) return
            const ids = (x.data ?? []).map((question) => question?.sessionID).filter((id): id is string => !!id)
            const grouped = groupBySession((x.data ?? []).filter((q): q is QuestionRequest => !!q?.id && !!q.sessionID))
            const warm = input.session
              ? Promise.all(ids.map((id) => lineage(id, options?.signal))).then((lines) => lines.every(Boolean))
              : warmSessions({ ids, store: input.store, setStore: input.setStore, sdk: input.sdk }).then(() => true)
            // Before the sessions are read: a stalled read must not hide what waits for an answer.
            batch(() => {
              const current = input.session?.data.question ?? input.store.question
              for (const sessionID of Object.keys(current)) {
                if (grouped[sessionID]) continue
                if (input.session?.get(sessionID)?.directory !== input.directory) continue
                const value = openRequests([], current[sessionID], input.heard)
                if (input.session) input.session.set("question", sessionID, value)
                if (!input.session) input.setStore("question", sessionID, value)
              }
              for (const [sessionID, questions] of Object.entries(grouped)) {
                const value = openRequests(questions, current[sessionID], input.heard)
                if (input.session) input.session.set("question", sessionID, value)
                if (!input.session) input.setStore("question", sessionID, value)
              }
            })
            return warm
          }),
        ),
      ).then((known) => known && answered("question")),
  }
}

/**
 * The engine was reloaded, or the connection came back: what is known of a folder is old, and so is what is still being
 * read. Its queued messages wait until it is read anew, which whoever calls this starts.
 */
export function forgetFolder(input: Pick<FolderReads, "store" | "setStore">) {
  input.setStore("known", undefined)
  asking.get(input.store)?.forEach((giveUp) => giveUp.abort())
}

/**
 * Asks again for what the engine has not answered about a folder. A request still on its way is given up first: a browser
 * keeps few open to one server, and those nobody answers would leave no room for the new ones.
 */
export async function readFolderAgain(input: FolderReads & { needs: readonly FolderNeed[] }) {
  const missing = input.needs.filter((need) => !input.store.known?.[need])
  missing.forEach((need) => asking.get(input.store)?.get(need)?.abort())
  const heard = input.session?.hear()
  const reads = folderReads({ ...input, restart: true, heard: heard?.ids })
  await runAll(missing.map((need) => reads[need]))
  heard?.stop()
}

export async function bootstrapDirectory(input: {
  directory: string
  scope: ServerScope
  mcp: boolean
  /** Whether anything shows this project's models. The list is the whole catalog: megabytes, and most of a second. */
  providers?: () => boolean
  /** Whether anything shows this project's references. */
  references?: () => boolean
  /** The engine said that it was reloaded: what is still being read was asked before that. */
  reloaded?: boolean
  sdk: VectorClient
  store: Store<State>
  setStore: SetStoreFunction<State>
  vcsCache: VcsCache
  loadSessions: (directory: string) => Promise<void> | void
  translate: (key: string, vars?: Record<string, string | number>) => string
  global: {
    config: Config
    path: Path
    project: Project[]
    provider: NormalizedProviderListResponse
  }
  queryClient: QueryClient
  session?: ServerSession
  /** The folder is not there any more. True when that is no failure to show. */
  onGone?: () => boolean
}) {
  const loading = input.store.status !== "complete"
  // A directory that has loaded before is reloading because the engine changed, for example the dispose after a
  // config save, so its queries must not take the result of a fetch that started before that. On a slow computer that
  // can also happen while the directory is still loading.
  const restart = !loading || !!input.reloaded
  // The key the store reads its queries by: on Windows a path can come with backslashes, and the lists would be
  // loaded twice, once where nothing reads them.
  const key = directoryKey(input.directory)
  const seededProject = projectID(input.directory, input.global.project)
  const seededPath = input.global.path.directory === input.directory ? input.global.path : undefined
  if (seededProject) input.setStore("project", seededProject)
  if (seededPath) input.setStore("path", seededPath)
  if (Object.keys(input.store.config).length === 0 && Object.keys(input.global.config).length > 0) {
    // Directory reconciliation mutates nested store objects. Its initial seed
    // must not share them with the owner-global policy query.
    input.setStore("config", reconcile(structuredClone(unwrap(input.global.config)), { merge: false }))
  }
  if (loading) input.setStore("status", "partial")

  const revKey = ScopedKey.from(input.scope, input.directory)
  const rev = (providerRev.get(revKey) ?? 0) + 1
  providerRev.set(revKey, rev)
  ;(async () => {
    const heard = input.session?.hear()
    const reads = folderReads({ ...input, restart, heard: heard?.ids })
    const slow = [
      () => Promise.resolve(input.loadSessions(input.directory)),
      reads.agent,
      reads.config,
      reads.status,
      !seededProject &&
        (() => retry(() => input.sdk.project.current()).then((x) => input.setStore("project", x.data!.id))),
      !seededPath &&
        (() =>
          input.queryClient.ensureQueryData(loadPathQuery(input.scope, key, input.sdk)).then((data) => {
            const next = projectID(data.directory ?? input.directory, input.global.project)
            if (next) input.setStore("project", next)
          })),
      () =>
        retry(() =>
          input.sdk.vcs.get().then((x) => {
            const next = x.data ?? input.store.vcs
            input.setStore("vcs", next)
            if (next) input.vcsCache.setStore("value", next)
          }),
        ),
      input.mcp && reads.command,
      async () => {
        if (input.references?.() === false) return
        await fetchLatest(input.queryClient, loadReferencesQuery(input.scope, key, input.sdk), restart)
      },
      reads.permission,
      reads.question,
      () => Promise.resolve(input.loadSessions(input.directory)),
      input.mcp && (() => fetchLatest(input.queryClient, loadMcpQuery(input.scope, key, input.sdk), restart)),
      input.mcp && (() => fetchLatest(input.queryClient, loadMcpResourcesQuery(input.scope, key, input.sdk), restart)),
      async () => {
        if (input.providers?.() === false) return
        await fetchLatest(input.queryClient, loadProvidersQuery(input.scope, key, input.sdk), restart).catch((err) => {
          if (err instanceof CancelledError || isFolderGoneError(err)) throw err
          const project = getFilename(input.directory)
          showToast({
            variant: "error",
            title: input.translate("toast.project.reloadFailed.title", { project }),
            description: formatServerError(err, input.translate),
          })
        })
      },
    ].filter(Boolean) as (() => Promise<any>)[]

    await waitForPaint()
    const rejected = errors(await runAll(slow))
    heard?.stop()
    // fetchLatest follows a fetch a newer one superseded, so a cancellation that still arrives here came from something
    // that cancelled the query on purpose. That is no failure to show, but what it cancelled never loaded, so the
    // directory stays partial (below) and its next reload loads it again.
    const slowErrs = rejected.filter((reason) => !(reason instanceof CancelledError))
    if (slowErrs.some(isFolderGoneError) && input.onGone?.()) return
    if (slowErrs.length > 0) {
      console.error("Failed to finish bootstrap instance", slowErrs[0])
      const project = getFilename(input.directory)
      showToast({
        variant: "error",
        title: input.translate("toast.project.reloadFailed.title", { project }),
        description: formatServerError(slowErrs[0], input.translate),
      })
    }

    if (loading && rejected.length === 0) input.setStore("status", "complete")
  })()
}
