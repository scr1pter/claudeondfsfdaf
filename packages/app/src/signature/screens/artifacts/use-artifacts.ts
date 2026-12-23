import type { Artifact } from "@vectordevai/schema/artifact"
import { SessionArtifacts } from "@vectordevai/core/session/artifacts"
import { batch, createEffect, createMemo, createSignal, on, onCleanup } from "solid-js"
import { createStore, produce } from "solid-js/store"
import { useSDK } from "@/context/sdk"
import { useServerSDK } from "@/context/server-sdk"
import { useSync } from "@/context/sync"
import { Persist, persisted } from "@/utils/persist"
import type { PanelContext } from "../../registry/context"
import { mergeSession, partRows, sortItems, undone, type Scope, type TypeFilter } from "./artifacts-model"

/** What the engine can tell this window: everything, this session only (a guest), or nothing (an older engine). */
export type Access = "owner" | "guest" | "missing"
type Listed = { items: Artifact.Info[]; sessions: Record<string, string> }

const line = { last: Promise.resolve() as Promise<void> }
/** A question left open this long has failed. On the full screen the other projects wait for it. */
const PATIENCE = 20_000

export function useArtifacts(ctx: PanelContext) {
  const sdk = useSDK()
  const sync = useSync()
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

  const [access, setAccess] = createSignal<Access>()
  const [failed, setFailed] = createSignal(false)
  const [loading, setLoading] = createSignal(false)
  const [project, setProject] = createSignal<Listed>()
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
        setProject({
          items: [...all.data.items],
          sessions: Object.fromEntries(all.data.sessions.map((item) => [item.id, item.title])),
        })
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

  createEffect(on([sessionID, () => sdk().client], () => start()))
  // A session that has just stopped may have made something.
  const busy = createMemo(() =>
    Object.entries(sync().data.session_status)
      .filter(([, status]) => status && status.type !== "idle")
      .map(([id]) => id)
      .toSorted()
      .join(" "),
  )
  createEffect(
    on(busy, (now, before) => {
      if (before?.split(" ").some((id) => id && !now.split(" ").includes(id))) start()
    }),
  )

  // The engine leaves out what an undo took away, in messages that are not loaded here too.
  const undo = createMemo(() => {
    const revert = sync().data.session.find((item) => item.id === sessionID())?.revert
    return revert ? `${revert.messageID} ${revert.partID ?? ""}` : ""
  })
  createEffect(on(undo, () => void refresh(), { defer: true }))

  // The sessions below this one that are loaded, and the one they count under.
  const helpers = createMemo(() => {
    const id = sessionID()
    if (!id) return {}
    const parents = new Map(sync().data.session.map((session) => [session.id, session.parentID]))
    const under = (child: string, depth = 0): boolean => {
      const parent = parents.get(child)
      return parent === id || (!!parent && depth < 20 && under(parent, depth + 1))
    }
    return Object.fromEntries([...parents.keys()].filter((child) => under(child)).map((child) => [child, id]))
  })

  const live = createMemo(() => {
    const id = sessionID()
    if (!id) return []
    const rows = [id, ...Object.keys(helpers())].flatMap((session) => {
      // An undo hides its messages at once and deletes them at the next prompt; what they made goes with them.
      const revert = sync().data.session.find((item) => item.id === session)?.revert
      return partRows(sync().data.message[session] ?? [], (messageID) => sync().data.part[messageID] ?? []).filter(
        (row) => !undone(row, revert),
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
    const loaded = new Set((sync().data.message[id] ?? []).map((message) => message.id))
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
  const mine = createMemo(() => sortItems(visible(session())))

  const sessionTitle = (id: string) =>
    sync().data.session.find((item) => item.id === id)?.title ?? project()?.sessions[id] ?? ""

  return {
    ready,
    access,
    scope,
    setScope: (value: Scope) => setStore("scope", value),
    type: () => store.type,
    setType: (value: TypeFilter) => setStore("type", value),
    items: (value: Scope) => (value === "session" ? mine() : everything()),
    sessionTitle,
    /** `loading` only until the first answer: a later refresh keeps the rows on show. */
    state: (): "loading" | "ready" | "partial" =>
      failed() ? "partial" : access() === undefined && loading() ? "loading" : "ready",
    retry: start,
    title: (item: Artifact.Info) => store.titles[item.id],
    rename: (id: string, title: string) => setStore("titles", id, title),
    /** Something in the chat asked for it, so it comes back to the list. */
    show: (id: string) => setStore("hidden", (ids) => ids.filter((item) => item !== id)),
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
