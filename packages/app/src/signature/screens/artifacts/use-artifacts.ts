import type { Artifact } from "@vectordevai/schema/artifact"
import { SessionArtifacts } from "@vectordevai/core/session/artifacts"
import { batch, createEffect, createMemo, createSignal, on, onCleanup } from "solid-js"
import { createStore, produce } from "solid-js/store"
import { useSDK } from "@/context/sdk"
import { useServerSDK } from "@/context/server-sdk"
import { useSync } from "@/context/sync"
import { pathKey } from "@/utils/path-key"
import { Persist, persisted } from "@/utils/persist"
import type { PanelContext } from "../../registry/context"
import { useFolderData } from "./folder-data"
import { mergeSession, partRows, sortItems, undone, undoneSince, type Scope, type TypeFilter } from "./artifacts-model"

/** What the engine can tell this window: everything, this session only (a guest), or nothing (an older engine). */
export type Access = "owner" | "guest" | "missing"
type Listed = { items: Artifact.Info[]; sessions: Record<string, string> }

// The engine's last list per engine and project, so the count is right in the project's next session too.
const lists = new Map<string, Listed>()
// How many each folder has, for the count of a repository with worktrees while nobody looks at the others.
const [counts, setCounts] = createStore<Record<string, number>>({})
const [held, setHeld] = createSignal<Artifacts>()

/** The open session's artifacts, which its pane, its chip and the Panels menus share. */
export const heldArtifacts = held

/**
 * Keeps the open session's artifacts while its side panel is mounted, with the pane open or not. It asks the engine
 * nothing until the project's artifacts have been looked at once (artifacts.md): the engine reads fifty sessions for a
 * list. Until then it holds what this session's own messages show.
 */
export function holdArtifacts(ctx: PanelContext) {
  const own = useArtifacts(ctx, { quiet: true })
  const serverSDK = useServerSDK()
  const others = useOtherFolders()
  const count = createMemo(() =>
    own.access() === "owner"
      ? others().reduce((sum, folder) => sum + (counts[`${serverSDK().scope}\n${folder}`] ?? 0), own.count())
      : own.count(),
  )
  const artifacts = { ...own, count }
  setHeld(artifacts)
  onCleanup(() => setHeld((now) => (now === artifacts ? undefined : now)))
}

/** The session's repository in its other folders: the main one and its worktrees. */
export function useOtherFolders() {
  const sdk = useSDK()
  const sync = useSync()
  return createMemo(() => {
    const project = sync().project
    // Every folder without git shares one project, whose folder is the root of the disk.
    if (!project || project.id === "global") return []
    return foldersOf(project).filter((folder) => pathKey(folder) !== pathKey(sdk().directory))
  })
}

export function foldersOf(project: { worktree: string; sandboxes?: readonly string[] }) {
  return [
    ...new Map([project.worktree, ...(project.sandboxes ?? [])].map((folder) => [pathKey(folder), folder])).values(),
  ]
}

const line = { last: Promise.resolve() as Promise<void> }
/** A question left open this long has failed. On the full screen the other projects wait for it. */
const PATIENCE = 20_000

export function useArtifacts(ctx: PanelContext, options: { quiet?: boolean } = {}) {
  const sdk = useSDK()
  const data = useFolderData()
  const serverSDK = useServerSDK()
  const sessionID = () => ctx.session?.id

  // On this device, per engine and project. Only choices are kept: the list is rebuilt from the conversation.
  const [store, setStore, , ready] = persisted(
    Persist.serverWorkspace(serverSDK().scope, sdk().directory, "artifacts"),
    createStore({
      titles: {} as Record<string, string>,
      hidden: [] as string[],
      scope: "project" as Scope,
      type: "all" as TypeFilter,
    }),
  )

  const key = `${serverSDK().scope}\n${sdk().directory}`
  const known = options.quiet ? lists.get(key) : undefined
  const [asked, setAsked] = createSignal(!options.quiet || !!known)
  const [access, setAccess] = createSignal<Access | undefined>(known && "owner")
  const [failed, setFailed] = createSignal(false)
  const [loading, setLoading] = createSignal(false)
  const [project, setProject] = createSignal<Listed | undefined>(known)
  const [own, setOwn] = createSignal<{ sessionID: string; items: Artifact.Info[] }>()
  const scope = (): Scope =>
    access() === "guest" || access() === "missing" ? "session" : sessionID() ? store.scope : "project"

  // The full screen asks for every open project, and the engine reads a project's sessions on its one thread, so those
  // questions wait for each other.
  const start = () => {
    if (sessionID()) return void refresh()
    setLoading(true)
    const next = () => (run.over ? undefined : refresh())
    line.last = line.last.then(next, next)
  }
  const run = { over: false, id: 0, abort: undefined as AbortController | undefined }
  const refresh = async () => {
    const id = sessionID()
    run.abort?.abort()
    const abort = new AbortController()
    const turn = ++run.id
    run.abort = abort
    const timer = setTimeout(() => abort.abort(), PATIENCE)
    setLoading(true)
    setFailed(false)
    const client = sdk().client
    const ask = (input: { sessionID?: string }) =>
      client.artifact.list(input, { throwOnError: false, signal: abort.signal }).then(
        (result) => ({ status: result.response?.status, data: result.data }),
        () => ({ status: undefined, data: undefined }),
      )
    const all = await ask({})
    // A guest may only ask about the session it was invited to. The project's list already covers this session, unless
    // the session is too old to be in it.
    const guest = all.status === 401 || all.status === 403
    const covered = isList(all.data) && all.data.items.some((item) => item.sessionID === id)
    const one = id && (guest || (isList(all.data) && !covered)) ? await ask({ sessionID: id }) : undefined
    clearTimeout(timer)
    if (turn !== run.id) return
    batch(() => {
      setLoading(false)
      if (isList(all.data)) {
        setAccess("owner")
        setFailed(false)
        const list = {
          items: [...all.data.items],
          sessions: Object.fromEntries(all.data.sessions.map((item) => [item.id, item.title])),
        }
        lists.set(key, list)
        setProject(list)
      }
      if (guest) setAccess("guest")
      // An older engine has no such address, or answers it with its own page.
      if (all.status === 404 || all.status === 405 || (all.status === 200 && !isList(all.data))) setAccess("missing")
      else if (!guest && !isList(all.data)) {
        setAccess((before) => before ?? "owner")
        setFailed(true)
      }
      // What was asked for this session alone would hide the newer list.
      if (covered) setOwn(undefined)
      if (id && one && isList(one.data)) setOwn({ sessionID: id, items: [...one.data.items] })
    })
  }
  onCleanup(() => {
    run.over = true
    run.abort?.abort()
  })

  createEffect(
    on([sessionID, () => sdk().client], (_, before) => {
      // A pane that opens together with the session has asked already.
      if (asked() && (before || !loading())) start()
    }),
  )
  // A session of this folder that has just stopped may have made something. One this window knows nothing of may be a
  // helper of the open session.
  const here = (id: string) => {
    const folder = data.folderOf(id)
    return folder === undefined ? !!sessionID() : pathKey(folder) === pathKey(sdk().directory)
  }
  const busy = createMemo(() =>
    Object.entries(data.status())
      .filter(([id, status]) => status && status.type !== "idle" && here(id))
      .map(([id]) => id)
      .toSorted()
      .join(" "),
  )
  // Helpers often stop one after the other, and one question answers for all of them.
  const pause = { timer: undefined as ReturnType<typeof setTimeout> | undefined }
  onCleanup(() => clearTimeout(pause.timer))
  createEffect(
    on(busy, (now, before) => {
      if (!asked() || !before?.split(" ").some((id) => id && !now.split(" ").includes(id))) return
      clearTimeout(pause.timer)
      pause.timer = setTimeout(start, 1_000)
    }),
  )

  // The engine leaves out what an undo took away, in messages that are not loaded here too.
  const undo = createMemo(() => {
    const revert = data.sessions().find((item) => item.id === sessionID())?.revert
    return revert ? `${revert.messageID} ${revert.partID ?? ""}` : ""
  })
  createEffect(on(undo, () => asked() && void refresh(), { defer: true }))

  // The sessions below this one that are loaded, and the one they count under.
  const helpers = createMemo(() => {
    const id = sessionID()
    if (!id) return {}
    const parents = new Map(data.sessions().map((session) => [session.id, session.parentID]))
    const under = (child: string, depth = 0): boolean => {
      const parent = parents.get(child)
      return parent === id || (!!parent && depth < 20 && under(parent, depth + 1))
    }
    return Object.fromEntries([...parents.keys()].filter((child) => under(child)).map((child) => [child, id]))
  })

  const live = createMemo(() => {
    const id = sessionID()
    if (!id) return []
    const known = new Map(data.sessions().map((session) => [session.id, session]))
    const family = {
      root: id,
      session: (session: string) => known.get(session),
      messages: (session: string) => data.message(session) ?? [],
      parts: (messageID: string) => data.part(messageID) ?? [],
    }
    const rows = [id, ...Object.keys(helpers())].flatMap((session) => {
      // An undo hides its messages at once and deletes them at the next prompt; what they made goes with them, what
      // the helpers they started made included.
      const revert = known.get(session)?.revert
      const since = undoneSince(session, family)
      return partRows(family.messages(session), family.parts).filter(
        (row) => !undone(row, revert) && (since === undefined || row.messageID < since),
      )
    })
    return SessionArtifacts.collect(
      rows.toSorted((a, b) => a.at - b.at),
      { root: sdk().directory, parent: helpers() },
    )
  })

  const listed = createMemo(() => {
    const id = sessionID()
    const mine = own()
    return [
      ...(project()?.items ?? []).filter((item) => item.sessionID !== id || mine?.sessionID !== id),
      ...(mine && mine.sessionID === id ? mine.items.filter((item) => item.sessionID === id) : []),
    ]
  })

  const session = createMemo(() => {
    const id = sessionID()
    if (!id) return []
    // An undone message counts as loaded: what it made is gone from the live rows on purpose.
    const loaded = new Set(
      [id, ...Object.keys(helpers())].flatMap((session) => (data.message(session) ?? []).map((message) => message.id)),
    )
    return mergeSession(
      live(),
      listed().filter((item) => item.sessionID === id),
      (messageID) => loaded.has(messageID),
    )
  })

  const hidden = createMemo(() => new Set(store.hidden))
  const visible = (items: readonly Artifact.Info[]) => items.filter((item) => !hidden().has(item.id))
  const everything = createMemo(() => {
    const id = sessionID()
    return visible([...session(), ...listed().filter((item) => item.sessionID !== id)])
  })
  // A number of its own, so what draws it is not made anew each time the session streams.
  const count = createMemo(() => everything().length)
  createEffect(() => {
    if (project()) setCounts(key, count())
  })
  const mine = createMemo(() => sortItems(visible(session())))

  const sessionTitle = (id: string) =>
    data.sessions().find((item) => item.id === id)?.title ?? project()?.sessions[id] ?? ""

  return {
    ready,
    access,
    scope,
    setScope: (value: Scope) => setStore("scope", value),
    type: () => store.type,
    setType: (value: TypeFilter) => setStore("type", value),
    /** The project's artifacts, or this session's until the engine has listed the project. */
    count,
    /** The pane is on screen: the engine's list is wanted now, and kept fresh after the pane closes again. */
    ask() {
      if (asked() && loading()) return
      setAsked(true)
      start()
    },
    items: (value: Scope) => (value === "session" ? mine() : everything()),
    sessionTitle,
    /** `loading` only until the first answer: a later refresh keeps the rows on show. */
    state: (): "loading" | "ready" | "partial" =>
      failed() ? "partial" : access() === undefined && loading() ? "loading" : "ready",
    retry: start,
    title: (item: Artifact.Info) => store.titles[item.id],
    rename: (id: string, title: string) => setStore("titles", id, title),
    /** Something in the chat asked for it, so it comes back to the list. */
    show: (id: string) => {
      // Writing the same list again would wake the pane that asks, and it would ask again.
      if (hidden().has(id)) setStore("hidden", (ids) => ids.filter((item) => item !== id))
    },
    hide: (id: string) =>
      setStore(
        produce((draft) => {
          if (!draft.hidden.includes(id)) draft.hidden.push(id)
          delete draft.titles[id]
        }),
      ),
  }
}

export type Artifacts = ReturnType<typeof useArtifacts>

function isList(value: unknown): value is { items: Artifact.Info[]; sessions: Artifact.SessionRef[] } {
  return (
    typeof value === "object" &&
    value !== null &&
    "items" in value &&
    Array.isArray(value.items) &&
    "sessions" in value &&
    Array.isArray(value.sessions)
  )
}
