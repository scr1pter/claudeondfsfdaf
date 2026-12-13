// The header's Live items, without the app: the item shape, its age, the order and the pill's counts. Pure, so the
// rules are tested without the router (live.ts reads the sessions and builds the list).

export type LiveState = "needs" | "running"
export type LiveItem = {
  id: string
  title: string
  state: LiveState
  /** Time since the session last changed, as the sidebar writes it ("12m"). Needs-you rows show Review instead. */
  age: string
  href: string
}

/** "now", "12m", "3h", "2d": whole units, the largest that fits. */
export function liveAge(ms: number) {
  const minutes = Math.floor(Math.max(0, ms) / 60_000)
  if (minutes < 1) return "now"
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

/** Needs-you first, then running; inside each group the most recently changed session first. */
export function orderLive<T extends { state: LiveState; updated: number }>(items: readonly T[]): T[] {
  return [...items].sort(
    (a, b) => Number(b.state === "needs") - Number(a.state === "needs") || b.updated - a.updated,
  )
}

export function liveCounts(items: readonly { state: LiveState }[]) {
  const needs = items.filter((item) => item.state === "needs").length
  return { needs, running: items.length - needs }
}
