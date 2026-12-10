// The Live strip's items (FRAME 3.4): everything that is running or needs you, across repositories and sources.
// Pure: no Solid, no app context, so it is unit-tested. data/use-live-items.ts feeds it from the stores, and other
// sources (Vectorscope reviews, Cloud computer sessions) join through provideLiveSource().

export type LiveState = "needs" | "running"
export type LiveKind = "scope" | "cloud"

export type LiveItem = {
  /** Unique across sources, e.g. `session:<dir>:<id>` or `scope:<pr>`. */
  id: string
  title: string
  state: LiveState
  /** The meta glyph before the time: lens for a Vectorscope review, cloud for a Cloud computer session. */
  kind?: LiveKind
  /** Last activity (ms since epoch); the meta shows the time since then. */
  updated: number
  /** When it started (ms since epoch). Items keep the order they started in, so rows never jump. */
  started: number
  /** Where a click goes (a session route). */
  href?: string
}

/** At most this many rows, then "+N more". */
export const LIVE_ROWS = 4

/** "1m", "12m", "2h", "1d": minutes under an hour, hours under a day, then days. Never less than 1m. */
export function shortAgo(ms: number) {
  const minutes = Math.max(1, Math.floor(ms / 60_000))
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

/** Needs-you first, then running; inside each, the order they started in. Duplicate ids keep the first. */
export function orderLive(items: readonly LiveItem[]): LiveItem[] {
  const seen = new Set<string>()
  const unique = items.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)))
  const rank = (item: LiveItem) => (item.state === "needs" ? 0 : 1)
  return unique.sort((a, b) => rank(a) - rank(b) || a.started - b.started || a.id.localeCompare(b.id))
}

export type LiveStrip = {
  rows: LiveItem[]
  /** Items past the first four ("+N more"); 0 shows no button. */
  more: number
  total: number
  needs: number
}

export function liveStrip(items: readonly LiveItem[], max = LIVE_ROWS): LiveStrip {
  const ordered = orderLive(items)
  return {
    rows: ordered.slice(0, max),
    more: Math.max(0, ordered.length - max),
    total: ordered.length,
    needs: ordered.filter((item) => item.state === "needs").length,
  }
}

/** A session as the Live strip needs it. */
export type LiveSessionInput = {
  id: string
  directory: string
  title: string
  parentID?: string
  archived?: boolean
  created: number
  updated: number
  needs: boolean
  working: boolean
  href: string
}

/** Root sessions that need you or are working become Live items; child sessions show under their parent instead. */
export function sessionLiveItems(sessions: readonly LiveSessionInput[]): LiveItem[] {
  return sessions.flatMap((session) => {
    if (session.parentID || session.archived) return []
    if (!session.needs && !session.working) return []
    return [
      {
        id: `session:${session.directory}:${session.id}`,
        title: session.title,
        state: session.needs ? ("needs" as const) : ("running" as const),
        updated: session.updated,
        started: session.created,
        href: session.href,
      },
    ]
  })
}
