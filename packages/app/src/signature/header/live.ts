// Live items for the header's Live pill and popover (FRAME 4.2, 4.3): root sessions that need you (a permission or a
// question waits) and root sessions that are running, across every project the server has open. Pure helpers first
// (tested in live.test.ts), then the hook. The sidebar's Live strip (U08, data/live-items.ts) reads the same stores;
// when it lands, useHeaderLive() can return its list instead.
import { createMemo } from "solid-js"
import { useServerSync } from "@/context/server-sync"
import { sessionTitle } from "@/utils/session-title"

export type LiveState = "needs" | "running"

export type LiveItem = {
  id: string
  title: string
  state: LiveState
  directory?: string
  /** Last update, ms since the epoch. */
  updated?: number
}

export type LiveSource = {
  id: string
  title?: string
  directory?: string
  parentID?: string
  archived?: boolean
  updated?: number
  working: boolean
  waiting: boolean
}

/** Needs-you rows first (newest first), then running rows (newest first). Child and archived sessions are left out. */
export function liveItems(sources: readonly LiveSource[], untitled: string): LiveItem[] {
  const items: LiveItem[] = []
  for (const source of sources) {
    if (source.parentID || source.archived) continue
    if (!source.waiting && !source.working) continue
    items.push({
      id: source.id,
      title: source.title || untitled,
      state: source.waiting ? "needs" : "running",
      directory: source.directory,
      updated: source.updated,
    })
  }
  const rank = (item: LiveItem) => (item.state === "needs" ? 0 : 1)
  return items.sort((a, b) => rank(a) - rank(b) || (b.updated ?? 0) - (a.updated ?? 0) || (a.id < b.id ? -1 : 1))
}

export function liveCounts(items: readonly LiveItem[]) {
  const needs = items.filter((item) => item.state === "needs").length
  return { needs, running: items.length - needs, total: items.length }
}

/** The header pill shows only while the sidebar is not expanded and something is live (FRAME 4.2). */
export function livePillVisible(mode: "expanded" | "rail" | "hidden", total: number) {
  return mode !== "expanded" && total > 0
}

/** "12m", "2h", "3d"; under a minute reads "now". */
export function liveAgo(updated: number | undefined, now: number) {
  if (!updated) return ""
  const minutes = Math.max(0, Math.floor((now - updated) / 60_000))
  if (minutes < 1) return "now"
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

export function useHeaderLive() {
  const serverSync = useServerSync()
  return createMemo(() => {
    const data = serverSync().session.data
    const ids = new Set([
      ...Object.keys(data.session_status),
      ...Object.keys(data.permission),
      ...Object.keys(data.question),
    ])
    const sources: LiveSource[] = []
    for (const id of ids) {
      const info = data.info[id]
      if (!info) continue
      sources.push({
        id,
        title: sessionTitle(info.title),
        directory: info.directory,
        parentID: info.parentID,
        archived: !!info.time?.archived,
        updated: info.time?.updated,
        working: data.session_working(id),
        waiting: (data.permission[id]?.length ?? 0) > 0 || (data.question[id]?.length ?? 0) > 0,
      })
    }
    return liveItems(sources, "New session")
  })
}
