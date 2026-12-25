// The Live strip's items (FRAME 3.4): what is running or needs you right now. One hook, useLiveItems(), shared by the
// sidebar strip, the rail's Live button and the header's Live pill. Sessions come from the stores of the server the
// caller is on: the selected one, or in the header the one whose session is open. A unit with another kind of live work
// (a Vectorscope review, a cloud session) adds it with provideLiveSource(); an item that stands for a session of the
// tree names it (`session`), so the sidebar draws that session once.
import type { Session } from "@vectordevai/sdk/v2/client"
import { useParams } from "@solidjs/router"
import { createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js"
import { useGlobal } from "@/context/global"
import type { LocalProject } from "@/context/layout"
import { usePermission } from "@/context/permission"
import { ServerConnection, useServer } from "@/context/server"
import { useLanguage } from "@/context/language"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { roots } from "@/pages/layout/helpers"
import { sessionPermissionRequest, sessionQuestionRequest } from "@/pages/session/composer/session-request-tree"
import { isInternalSession } from "@/utils/internal-sessions"
import { pathKey } from "@/utils/path-key"
import { sessionHref } from "@/utils/session-route"
import { placeHref } from "../registry/places"
import { orderLive, summarizeLive, type LiveSource, type LiveState } from "./live-order"
import { agentFolders } from "./agent-folders"
import { shownTitle } from "./session-title"
import { signatureSample } from "./sample"

export { LIVE_VISIBLE, compactAge, orderLive, summarizeLive } from "./live-order"
export type { LiveItem, LiveSource, LiveState } from "./live-order"

const [extra, setExtra] = createSignal<(() => LiveSource[])[]>([])

/** Adds live items from another feed for as long as the caller is mounted. */
export function provideLiveSource(read: () => LiveSource[]) {
  setExtra((list) => [...list, read])
  onCleanup(() => setExtra((list) => list.filter((item) => item !== read)))
}

/**
 * The folders whose sessions are a repository's: its own, then its worktrees. The engine lists each on its own. On
 * Windows one folder can be there twice, with backslashes and without.
 */
export const serverFolders = (project: Pick<LocalProject, "worktree" | "sandboxes">) => {
  const seen = new Set<string>()
  return [project.worktree, ...(project.sandboxes ?? [])].filter((directory) => {
    const key = pathKey(directory)
    return !seen.has(key) && seen.add(key)
  })
}

/** The same with the copies agents of this computer work in, which the engine does not know as the repository's. */
export const projectFolders = (project: Pick<LocalProject, "worktree" | "sandboxes">) =>
  serverFolders({ ...project, sandboxes: [...(project.sandboxes ?? []), ...agentFolders(project.worktree)] })

export function useLiveItems() {
  const global = useGlobal()
  const server = useServer()
  const serverSync = useServerSync()
  const permission = usePermission()
  const serverSDK = useServerSDK()
  const language = useLanguage()
  const projects = () => global.ensureServerCtx(serverSDK().server).projects.list()
  const params = useParams()
  const elsewhere = () =>
    !!server.current && ServerConnection.key(server.current) !== ServerConnection.key(serverSDK().server)
  // The other feeds read the selected server.
  const feeds = () => (elsewhere() ? [] : extra().flatMap((read) => read()))
  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 30_000)
  onCleanup(() => clearInterval(timer))

  // The strip counts every repository's sessions, also while its group is closed, so each repository starts up (its
  // branch, its open requests), and the sessions of each of its folders are read: once, and again after a reconnect. A
  // worktree made later is read then.
  createEffect(() => {
    const sync = serverSync()
    const list = projects()
    sync.reconnects()
    untrack(() =>
      list.forEach((project) => {
        sync.child(project.worktree)
        projectFolders(project).forEach((directory) => void sync.project.watch(directory))
      }),
    )
  })

  const source = (input: { session: Session; state: LiveState }): LiveSource => ({
    key: input.session.id,
    title: shownTitle(input.session.title, language.t("vxs.frame.newSession")),
    state: input.state,
    created: input.session.time.created,
    updated: input.session.time.updated ?? input.session.time.created,
    href: sessionHref(ServerConnection.key(serverSDK().server), input.session.id),
    session: input.session.id,
  })
  const sessions = createMemo(() => {
    const sync = serverSync()
    return projects().flatMap((project) =>
      projectFolders(project).flatMap((directory) => {
        const [store] = sync.child(directory, { bootstrap: false })
        // The directory asked for, not the one the store reports: the list is right before the store has its path.
        return roots({ session: store.session, path: { ...store.path, directory } }).flatMap(
          (session): LiveSource[] => {
            const asks =
              sessionPermissionRequest(store.session, sync.session.data.permission, session.id, (item) => {
                return !permission.autoResponds(item, directory)
              }) ?? sessionQuestionRequest(store.session, sync.session.data.question, session.id)
            if (!asks && !sync.session.data.session_working(session.id)) return []
            return [source({ session, state: asks ? "needs" : "running" })]
          },
        )
      }),
    )
  })
  // The root sessions that work or wait and are in no list: an archived one, or one so old that the list let it go.
  const unlisted = createMemo(() => {
    const sync = serverSync()
    const data = sync.session.data
    const directories = projects().flatMap(projectFolders)
    const listed = new Set(
      directories.flatMap((directory) => {
        const [store] = sync.child(directory, { bootstrap: false })
        return roots({ session: store.session, path: { ...store.path, directory } }).map((session) => session.id)
      }),
    )
    const rootOf = (id: string, below: readonly string[] = []): Session | undefined => {
      const session = data.info[id]
      if (!session || isInternalSession(session) || below.includes(id)) return
      return session.parentID ? rootOf(session.parentID, [...below, id]) : session
    }
    const asks = [
      ...Object.entries(data.permission).filter(([id, items]) =>
        items?.some((item) => !permission.autoResponds(item, data.info[id]?.directory)),
      ),
      ...Object.entries(data.question).filter(([, items]) => items?.length),
    ].flatMap(([id]) => rootOf(id) ?? [])
    // As with the listed ones, a session whose helper asks needs you, and one works when its own agent does.
    const works = Object.keys(data.session_status).flatMap((id) => {
      const session = data.session_working(id) ? data.info[id] : undefined
      return session && !session.parentID && !isInternalSession(session) ? [session] : []
    })
    const needs = new Set(asks.map((session) => session.id))
    // A link can open a session of another server whose list does not have its repository.
    const open = elsewhere() && params.id ? rootOf(params.id) : undefined
    const folders = new Set([...directories, ...(open ? [open.directory] : [])].map(pathKey))
    return [...new Map([...asks, ...works].map((session) => [session.id, session])).values()]
      .filter((session) => folders.has(pathKey(session.directory)) && !listed.has(session.id))
      .map((session) => ({ session, state: needs.has(session.id) ? ("needs" as const) : ("running" as const) }))
  })
  // A window that opened after it was archived knows that it works, not what it is.
  createEffect(() => {
    const sync = serverSync()
    const data = sync.session.data
    sync.lookUp(Object.keys(data.session_status).filter((id) => data.session_working(id) && !data.info[id]))
  })
  const sample = (signatureSample().live ?? []).map(
    (item, index): LiveSource => ({
      key: `sample-${index}`,
      title: item.title,
      state: item.state,
      kind: item.kind,
      session: item.session,
      href:
        item.kind === "scope"
          ? placeHref("vectorscope")
          : item.kind === "cloud" || !item.session
            ? placeHref("agent-dashboard")
            : sessionHref(ServerConnection.key(serverSDK().server), item.session),
      created: Date.now() - item.age * 60_000,
      updated: Date.now() - item.ago * 60_000,
    }),
  )
  const items = createMemo(() => orderLive([...sessions(), ...unlisted().map(source), ...feeds(), ...sample], now()))
  const summary = createMemo(() => summarizeLive(items(), params.id))
  /** False while nothing is live, and while no repository is open: Live is not drawn at all. */
  const show = createMemo(() => projects().length > 0 && items().length > 0)
  return {
    items,
    summary,
    show,
    /** Sessions among the items that the app's lists do not have, archived ones above all: the tree adds their rows. */
    unlisted: () => unlisted().map((item) => item.session),
  }
}
