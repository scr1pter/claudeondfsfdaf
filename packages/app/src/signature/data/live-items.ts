// The Live strip's items (FRAME 3.4): what is running or needs you right now. One hook, useLiveItems(), shared by the
// sidebar strip, the rail's Live button and the header's Live pill. Sessions come from the selected server's stores; a
// unit with another kind of live work (a Vectorscope review, a cloud session) adds it with provideLiveSource(); an item
// that stands for a session of the tree names it (`session`), so the sidebar draws that session once.
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js"
import { useLayout } from "@/context/layout"
import { usePermission } from "@/context/permission"
import { ServerConnection } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { roots } from "@/pages/layout/helpers"
import { sessionPermissionRequest, sessionQuestionRequest } from "@/pages/session/composer/session-request-tree"
import { sessionHref } from "@/utils/session-route"
import { orderLive, summarizeLive, type LiveSource } from "./live-order"
import { signatureSample } from "./sample"

export { LIVE_VISIBLE, compactAge, orderLive, summarizeLive } from "./live-order"
export type { LiveItem, LiveSource, LiveState } from "./live-order"

const [extra, setExtra] = createSignal<(() => LiveSource[])[]>([])

/** Adds live items from another feed for as long as the caller is mounted. */
export function provideLiveSource(read: () => LiveSource[]) {
  setExtra((list) => [...list, read])
  onCleanup(() => setExtra((list) => list.filter((item) => item !== read)))
}

export function useLiveItems() {
  const layout = useLayout()
  const serverSync = useServerSync()
  const permission = usePermission()
  const serverSDK = useServerSDK()
  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 30_000)
  onCleanup(() => clearInterval(timer))

  // The strip counts every repository's sessions, also while its group is closed, so each repository's store (its
  // statuses and open requests) and its session list are loaded once per server.
  const asked = new Map<object, Set<string>>()
  createEffect(() => {
    const sync = serverSync()
    const done = asked.get(sync) ?? new Set<string>()
    asked.set(sync, done)
    layout.projects
      .list()
      .filter((project) => !done.has(project.worktree))
      .forEach((project) => {
        done.add(project.worktree)
        sync.child(project.worktree)
        void sync.project.loadSessions(project.worktree)
      })
  })

  const sessions = createMemo(() => {
    const sync = serverSync()
    // The header of another server's session lists that server's.
    const server = ServerConnection.key(serverSDK().server)
    return layout.projects.list().flatMap((project) =>
      [project.worktree, ...(project.sandboxes ?? [])].flatMap((directory) => {
        const [store] = sync.child(directory, { bootstrap: false })
        // The directory asked for, not the one the store reports: the list is right before the store has its path.
        return roots({ session: store.session, path: { ...store.path, directory } }).flatMap((session): LiveSource[] => {
          const asks =
            sessionPermissionRequest(store.session, sync.session.data.permission, session.id, (item) => {
              return !permission.autoResponds(item, directory)
            }) ?? sessionQuestionRequest(store.session, sync.session.data.question, session.id)
          if (!asks && !sync.session.data.session_working(session.id)) return []
          return [
            {
              key: session.id,
              title: session.title,
              state: asks ? "needs" : "running",
              created: session.time.created,
              updated: session.time.updated ?? session.time.created,
              href: sessionHref(server, session.id),
              session: session.id,
            },
          ]
        })
      }),
    )
  })
  const sample = (signatureSample().live ?? []).map(
    (item, index): LiveSource => ({
      key: `sample-${index}`,
      title: item.title,
      state: item.state,
      kind: item.kind,
      session: item.session,
      created: Date.now() - item.age * 60_000,
      updated: Date.now() - item.ago * 60_000,
    }),
  )
  const items = createMemo(() => orderLive([...sessions(), ...extra().flatMap((read) => read()), ...sample], now()))
  const summary = createMemo(() => summarizeLive(items()))
  /** False while no repository is open: the strip is not drawn at all. */
  const show = createMemo(() => layout.projects.list().length > 0)
  return { items, summary, show }
}
