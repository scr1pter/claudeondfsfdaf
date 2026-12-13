// The Live popover's row rules, without the app: a row's tooltip and the pill's counts. Pure, so they are tested
// without the router. The list itself (the items, their order and their ages) is the sidebar's, data/live-items.ts;
// `liveAge` and `orderLive` were the stand-in list's rules: nothing in the app calls them now (header.test.ts does).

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

/** Needs-you first, then running; inside each group the order the sessions are listed in, as the board draws it. */
export function orderLive<T extends { state: LiveState }>(items: readonly T[]): T[] {
  return [...items.filter((item) => item.state === "needs"), ...items.filter((item) => item.state !== "needs")]
}

/** A row's tooltip: the status word, the title, and the age on rows that show one (needs-you rows show Review). */
export function liveTip(item: Pick<LiveItem, "title" | "state" | "age">, word: string) {
  return [word, item.title, ...(item.state === "needs" ? [] : [item.age])].join(" · ")
}

export function liveCounts(items: readonly { state: LiveState }[]) {
  const needs = items.filter((item) => item.state === "needs").length
  return { needs, running: items.length - needs }
}
