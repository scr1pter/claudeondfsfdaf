// The Live strip's order and counts (FRAME 3.4), kept apart from the hook so they run without the app around them.
export type LiveState = "needs" | "running"

type LiveFacts = {
  /** Stable across updates: a session id, a review id. */
  key: string
  title: string
  state: LiveState
  /** What it is when not a session on this computer: a Vectorscope review or a cloud session. */
  kind?: "scope" | "cloud"
  /** When it started (ms). Older items come first inside their group, so rows keep their place. */
  created: number
  /** Last activity (ms). The row's time counts from it. */
  updated: number
  /** The session it stands for, when the sidebar tree has it: its row and helpers are then drawn in Live, not there. */
  session?: string
}

/** What a click does. Every row is a button, so every item has one of the two: an address, or what opens it. */
type LiveTarget = { href: string; open?: undefined } | { href?: undefined; open: () => void }

export type LiveSource = LiveFacts & LiveTarget

export type LiveItem = LiveSource & {
  /** "12m" on running rows; empty on rows that need you (they carry Review). */
  time: string
  review: boolean
}

/** The strip lists this many rows, then "+N more". */
export const LIVE_VISIBLE = 4

/** The age the sidebar shows beside a row: "now", "12m", "3h", "2d". */
export function compactAge(from: number, now: number) {
  const minutes = Math.floor(Math.max(0, now - from) / 60_000)
  if (minutes < 1) return "now"
  if (minutes < 60) return `${minutes}m`
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`
  return `${Math.floor(minutes / (60 * 24))}d`
}

/**
 * Needs-you first, then running; inside each group the oldest first. A key or a session listed twice keeps the entry
 * that needs you, or else its first.
 */
export function orderLive(sources: readonly LiveSource[], now: number): LiveItem[] {
  const rank = (item: LiveSource) => (item.state === "needs" ? 0 : 1)
  const same = (a: LiveSource, b: LiveSource) => a.key === b.key || (!!a.session && a.session === b.session)
  const all = sources.toSorted((a, b) => rank(a) - rank(b))
  return all
    .filter((item, index) => all.findIndex((other) => same(other, item)) === index)
    .sort((a, b) => rank(a) - rank(b) || a.created - b.created || a.key.localeCompare(b.key))
    .map((item) => ({
      ...item,
      review: item.state === "needs",
      time: item.state === "needs" ? "" : compactAge(item.updated, now),
    }))
}

/** `open`: the session on the screen. It is always among the rows, so that the strip shows where the person is. */
export function summarizeLive(items: readonly LiveItem[], open?: string) {
  const at = open ? items.findIndex((item) => item.session === open) : -1
  const needs = items.filter((item) => item.state === "needs").length
  return {
    count: items.length,
    needs,
    running: items.length - needs,
    shown: at < LIVE_VISIBLE ? items.slice(0, LIVE_VISIBLE) : [...items.slice(0, LIVE_VISIBLE - 1), items[at]!],
    more: Math.max(0, items.length - LIVE_VISIBLE),
  }
}
