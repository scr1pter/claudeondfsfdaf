// Feeds the Live strip (data/live-items.ts) from the stores: every open repository's root sessions that need you
// (a permission or question waiting anywhere in their tree) or are working, plus the other Live sources. A screen unit
// that owns another kind of live work (Vectorscope reviews, Cloud computer sessions) calls provideLiveSource().
import { createMemo, createSignal, onCleanup, type Accessor } from "solid-js"
import { useLayout } from "@/context/layout"
import { usePermission } from "@/context/permission"
import { useServerSync } from "@/context/server-sync"
import { sessionPermissionRequest, sessionQuestionRequest } from "@/pages/session/composer/session-request-tree"
import { legacySessionHref } from "@/utils/session-route"
import { devSample } from "./dev-sample"
import { sessionLiveItems, type LiveItem, type LiveSessionInput } from "./live-items"

const [sources, setSources] = createSignal<Record<string, Accessor<LiveItem[]>>>({})

/** Adds a source of Live items for as long as the caller is mounted. */
export function provideLiveSource(id: string, items: Accessor<LiveItem[]>) {
  setSources((value) => ({ ...value, [id]: items }))
  onCleanup(() =>
    setSources((value) => {
      if (value[id] !== items) return value
      const next = { ...value }
      delete next[id]
      return next
    }),
  )
}

const sampleItems = (): LiveItem[] => {
  const now = Date.now()
  return (devSample()?.live ?? []).map((item, index) => ({
    id: `sample:${index}`,
    title: item.title,
    state: item.state,
    kind: item.kind,
    updated: now - item.ago * 60_000,
    started: now - item.started * 60_000,
  }))
}

/** True while at least one repository is open (the strip hides otherwise). */
export function useHasRepository() {
  const layout = useLayout()
  return createMemo(() => layout.projects.list().length > 0)
}

export function useLiveItems(): Accessor<LiveItem[]> {
  const layout = useLayout()
  const serverSync = useServerSync()
  const permission = usePermission()

  const sessions = createMemo(() => {
    const sync = serverSync()
    const data = sync.session.data
    return layout.projects.list().flatMap((project): LiveSessionInput[] => {
      const [store] = sync.child(project.worktree, { bootstrap: false })
      const list = store.session ?? []
      return list.map((session) => ({
        id: session.id,
        directory: session.directory,
        title: session.title,
        parentID: session.parentID,
        archived: !!session.time?.archived,
        created: session.time.created,
        updated: session.time.updated ?? session.time.created,
        needs:
          !session.parentID &&
          (!!sessionPermissionRequest(list, data.permission, session.id, (item) => !permission.autoResponds(item, session.directory)) ||
            !!sessionQuestionRequest(list, data.question, session.id)),
        working: data.session_working(session.id),
        href: legacySessionHref(session.directory, session.id),
      }))
    })
  })

  return createMemo(() => [
    ...sessionLiveItems(sessions()),
    ...Object.values(sources()).flatMap((items) => items()),
    ...sampleItems(),
  ])
}
