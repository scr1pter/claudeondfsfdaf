// The sidebar tree's rules (FRAME 3.6-3.8, 3.12; SIG 4.2 F), kept apart from the hook so they run without the app
// around them: a row's status, its meta and second line, which rows a project lists and how many it folds away, the
// project counts, a collapsed host's counts, the pinned list, the child connectors, the other groupings and the rail's
// attention tiles. What the Live strip draws of these rows is in live.ts.
import type { LiveMark } from "../../data/live-marks"
import type { LiveItem } from "../../data/live-order"
import { parsePinKey } from "../../frame/pinned-store"

export type RowState = "running" | "needs" | "failed" | "ready" | "queued" | "done" | "archived"

/** What the tree knows about one session. Times are in ms. */
export type TreeSession = {
  id: string
  title: string
  parentID?: string
  created: number
  updated: number
  archived?: boolean
  /** A session it helps is archived. Such a helper is listed only while it asks for attention or is open. */
  archivedAbove?: boolean
  additions?: number
  deletions?: number
  /** Files the session changed. A finished session that changed something is ready to review. */
  files?: number
  working?: boolean
  /** What it waits for ("Wants to run pnpm install"); the row's second line. */
  asks?: string
  /** An error not seen yet; its message is the row's second line. */
  failed?: string
  /** What another part of the app says about it (data/live-marks.ts). */
  mark?: LiveMark
  /** Waits for its turn or its scheduled time. */
  queued?: boolean
  unread?: boolean
  /** Marked as unread by the person, who can do that on the open session too. */
  marked?: boolean
  /** Meta text that is not an age (a scheduled time, "6:00"). */
  time?: string
  href?: string
  /** The checkout it works in. Rows without one (the dev sample) have no actions. */
  directory?: string
}

export type TreeRow = {
  id: string
  title: string
  state: RowState
  level: 0 | 1
  /** Where a child sits among its siblings; decides the connector's trunk. */
  pos?: "first" | "mid" | "last" | "only"
  line2?: string
  unread: boolean
  selected: boolean
  /** Its session is archived, whatever its status: the title is quiet, without the diff or the unread dot. */
  archived?: boolean
  /** Selected, needs you, failed or unread: the title reads in the strong colour. */
  emphasis: boolean
  diff?: { add: string; del: string }
  time: string
  href?: string
  /** In place of an address, on an item of the Live strip that has none. */
  open?: () => void
  directory?: string
  /** On an item's own row in the Live strip: its kind glyph and time or, on a row that needs you, Review. */
  live?: { kind?: LiveItem["kind"] | LiveMark["kind"]; review: boolean }
}

export type ViewOptions = {
  group: "project" | "status" | "recent"
  sort: "manual" | "recent"
  line: "attention" | "all"
  density: "compact" | "default" | "comfortable"
  archived: boolean
}

export const defaultView = (): ViewOptions => ({
  group: "project",
  sort: "manual",
  line: "attention",
  density: "default",
  archived: false,
})

/** A project lists what is live plus its most recent rows from the last day; the rest folds under "Show N more". */
export const RECENT_MS = 24 * 60 * 60_000
export const RECENT_ROWS = 6

const MINUS = "−"

/** An archived session that waits for the user or works says so, as any other. */
export function rowState(session: TreeSession): RowState {
  if (session.asks) return "needs"
  if (session.working) return "running"
  if (session.archived) return "archived"
  if (session.failed) return "failed"
  if (session.queued) return "queued"
  if ((session.files ?? 0) > 0) return "ready"
  return "done"
}

/** "now", "12m", "3h", "6d", then weeks: "1w". */
export function rowAge(from: number, now: number) {
  const minutes = Math.floor(Math.max(0, now - from) / 60_000)
  if (minutes < 1) return "now"
  if (minutes < 60) return `${minutes}m`
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`
  const days = Math.floor(minutes / (60 * 24))
  if (days < 7) return `${days}d`
  return `${Math.floor(days / 7)}w`
}

/** A row's own height by density: one line, or two when it has a second line. */
export function rowHeight(density: ViewOptions["density"], lines: 1 | 2) {
  if (density === "compact") return lines === 2 ? 44 : 28
  if (density === "comfortable") return lines === 2 ? 56 : 36
  return lines === 2 ? 48 : 32
}

/** How far down a child's row its connector turns: 6 px over the middle of the first line (tree.css draws the turn). */
export function elbow(density: ViewOptions["density"]) {
  if (density === "compact") return 8
  return density === "comfortable" ? 12 : 10
}

/**
 * The trunk of a child's connector, in px from the row's top: it starts 8 px above the first child (to reach the
 * parent's glyph) and stops at the elbow of the last one.
 */
export function connector(pos: TreeRow["pos"], height: number, turn: number) {
  const top = pos === "first" || pos === "only" ? -8 : 0
  const end = pos === "last" || pos === "only" ? turn : height
  return { top, height: end - top }
}

const isAttention = (state: RowState, unread: boolean) =>
  state === "running" || state === "needs" || state === "failed" || unread

export type RowInput = {
  now: number
  selected?: string
  view: Pick<ViewOptions, "line">
  word?: (state: RowState) => string
  /** The sessions the Live strip draws (live.ts): they are drawn nowhere else. */
  live?: ReadonlySet<string>
  /** The sessions whose row has a second line for now (hold.ts): no row grows or shrinks under the pointer. */
  second?: ReadonlySet<string>
}

/** A row's second line: what the session waits for, what failed, or else what its mark says. */
export function secondLine(session: TreeSession, state = rowState(session)) {
  return (state === "needs" ? session.asks : state === "failed" ? session.failed : undefined) ?? session.mark?.line2
}

export function toRow(session: TreeSession, level: 0 | 1, input: RowInput, state = rowState(session)): TreeRow {
  const selected = session.id === input.selected
  // What ends in the open session is read there. A mark of the person's own shows at once.
  const unread = !session.archived && (session.marked === true || (!selected && session.unread === true))
  const changed = (session.additions ?? 0) + (session.deletions ?? 0) > 0
  const says = secondLine(session, state)
  const two = state !== "archived" && (input.view.line === "all" || (input.second?.has(session.id) ?? !!says))
  return {
    id: session.id,
    title: session.title,
    state,
    level,
    line2: two ? (says ?? input.word?.(state) ?? state) : undefined,
    unread,
    selected,
    archived: session.archived,
    emphasis: !session.archived && (selected || state === "needs" || state === "failed" || unread),
    diff:
      changed && !session.archived
        ? { add: `+${session.additions ?? 0}`, del: `${MINUS}${session.deletions ?? 0}` }
        : undefined,
    time: session.time ?? rowAge(session.updated, input.now),
    href: session.href,
    directory: session.directory,
  }
}

const newestFirst = (a: TreeSession, b: TreeSession) =>
  b.created - a.created || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
const oldestFirst = (a: TreeSession, b: TreeSession) => -newestFirst(a, b)

/**
 * The sessions with no parent among these. An archived parent lists nothing under it, so it does not count as one, and
 * its helpers are left out: they have no Archive of their own. One that asks for attention or is open is not.
 */
function rootsOf(sessions: readonly TreeSession[], selected?: string) {
  const kept = sessions.filter(
    (item) => !item.archivedAbove || item.id === selected || isAttention(rowState(item), item.unread === true),
  )
  const ids = new Set(kept.filter((item) => !item.archived).map((item) => item.id))
  return kept.filter((item) => !item.parentID || !ids.has(item.parentID))
}

/** Every session under `rootID` (children of children included), oldest first, without the branches in `skip`. */
function descendants(sessions: readonly TreeSession[], rootID: string, skip?: ReadonlySet<string>) {
  const found: TreeSession[] = []
  const seen = new Set([rootID])
  const walk = (parentID: string) =>
    sessions
      .filter((item) => item.parentID === parentID && !seen.has(item.id) && !skip?.has(item.id))
      .forEach((item) => {
        seen.add(item.id)
        found.push(item)
        walk(item.id)
      })
  walk(rootID)
  return found.sort(oldestFirst)
}

/** The sessions listed under a parent's row, oldest first. */
export function childrenOf(sessions: readonly TreeSession[], parentID: string, input: RowInput) {
  return descendants(sessions, parentID, input.live).filter((item) => {
    if (item.archived) return false
    if (item.id === input.selected) return true
    return rowState(item) !== "done" || item.unread === true || input.now - item.updated <= RECENT_MS
  })
}

/** A parent's children as rows, each with its place among them. */
export function childRows(children: readonly TreeSession[], input: RowInput) {
  return children.map((child, index): TreeRow => {
    const first = index === 0
    const last = index === children.length - 1
    return { ...toRow(child, 1, input), pos: first && last ? "only" : first ? "first" : last ? "last" : "mid" }
  })
}

export type ListInput = RowInput & {
  /** "Show N more" was pressed: every row is listed. */
  all?: boolean
  archived?: boolean
  /** Just out of the archive: listed however old they are, so none seems lost under "Show N more". */
  restored?: Pick<ReadonlySet<string>, "has">
  /** The rows of Pinned: the open one is lit there, so it needs no row here (Chat 012). */
  pinned?: ReadonlySet<string>
}

/**
 * The rows one project lists, in the order they were started (newest first, so a row keeps its place while it works),
 * each parent followed by its children; which of its root sessions the Live strip draws in their place; and how many
 * are folded away.
 */
export function listRows(sessions: readonly TreeSession[], input: ListInput) {
  const roots = rootsOf(sessions, input.selected).sort(newestFirst)
  const open = roots.filter((item) => !item.archived)
  const recent = new Set(
    open
      .filter((item) => input.now - item.updated <= RECENT_MS)
      .sort((a, b) => b.updated - a.updated)
      .slice(0, RECENT_ROWS)
      .map((item) => item.id),
  )
  const listed = open.filter((root) => {
    if (
      input.all ||
      input.restored?.has(root.id) ||
      recent.has(root.id) ||
      (root.id === input.selected && !input.pinned?.has(root.id)) ||
      input.live?.has(root.id)
    )
      return true
    if (isAttention(rowState(root), root.unread === true)) return true
    return descendants(sessions, root.id).some(
      (item) => !item.archived && (item.id === input.selected || isAttention(rowState(item), item.unread === true)),
    )
  })
  const left = listed.filter((root) => !input.live?.has(root.id))
  // One that works or waits is listed also with "Show archived" off, and one that Live draws has left the list.
  const shelved = roots.filter(
    (item) => item.archived && (input.archived || rowState(item) !== "archived" || input.live?.has(item.id)),
  )
  return {
    rows: [
      ...left.flatMap((root) => [toRow(root, 0, input), ...childRows(childrenOf(sessions, root.id, input), input)]),
      ...shelved.filter((root) => !input.live?.has(root.id)).map((root) => toRow(root, 0, input)),
    ],
    live: [...listed, ...shelved].filter((root) => input.live?.has(root.id)).map((root) => root.id),
    more: open.length - listed.length,
  }
}

/** A project's meta: the root sessions that are not done, and whether any session in it needs the user. */
export function projectCounts(sessions: readonly TreeSession[]) {
  return {
    active: rootsOf(sessions).filter((item) => !["done", "archived"].includes(rowState(item))).length,
    needs: sessions.filter((item) => rowState(item) === "needs").length,
    running: sessions.filter((item) => rowState(item) === "running").length,
  }
}

/**
 * A collapsed host's counts (Chat 228): what needs the user, and what is in motion there (running, waiting for the
 * user or for its turn), children included.
 */
export function hostCounts(sessions: readonly TreeSession[]) {
  const states = sessions.map(rowState)
  return {
    needs: states.filter((state) => state === "needs").length,
    active: states.filter((state) => state === "running" || state === "needs" || state === "queued").length,
  }
}

/**
 * The sessions pinned on these servers, in pin order, each once. A pin is kept under the name its route gave the server
 * (components/session/session-actions.ts): the route's own segment on a server route, "local" on a folder route. So
 * one server answers to several names, and a session pinned under two of them is still one row.
 */
export function pinnedSessions<T extends { names: readonly string[] }>(keys: readonly string[], servers: readonly T[]) {
  const pins = keys.flatMap((key) => {
    const pin = parsePinKey(key)
    const server = pin && servers.find((item) => item.names.includes(pin.server))
    return server ? [{ server, session: pin.session }] : []
  })
  return pins.filter(
    (pin, index) => pins.findIndex((item) => item.server === pin.server && item.session === pin.session) === index,
  )
}

/** "Sort projects": the order the user gave them, or the one with the latest activity first. */
export function orderProjects<T extends { sessions: readonly TreeSession[] }>(
  projects: readonly T[],
  sort: ViewOptions["sort"],
) {
  if (sort === "manual") return [...projects]
  const latest = (project: T) =>
    project.sessions.reduce((value, item) => (item.archived ? value : Math.max(value, item.updated)), 0)
  return projects
    .map((project, index) => ({ project, index, latest: latest(project) }))
    .sort((a, b) => b.latest - a.latest || a.index - b.index)
    .map((item) => item.project)
}

export const STATUS_ORDER: RowState[] = ["needs", "running", "failed", "ready", "queued", "done", "archived"]
export type RecentBucket = "today" | "yesterday" | "week" | "older"
export const RECENT_ORDER: RecentBucket[] = ["today", "yesterday", "week", "older"]

export function recentBucket(updated: number, now: number): RecentBucket {
  const day = 24 * 60 * 60_000
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  if (updated >= midnight) return "today"
  if (updated >= midnight - day) return "yesterday"
  if (updated >= midnight - 6 * day) return "week"
  return "older"
}

/**
 * "Group by" Status or Recent: one host's rows in sections, each with its count and which of its sessions the Live
 * strip draws in their place. Children stay under their parent.
 */
export function groupRows(sessions: readonly TreeSession[], input: ListInput & { group: "status" | "recent" }) {
  const byID = new Map(sessions.map((item) => [item.id, item]))
  const keyOf = (session: TreeSession) =>
    input.group === "status" ? rowState(session) : recentBucket(session.updated, input.now)
  const sections = new Map<string, TreeRow[]>()
  listRows(sessions, { ...input, all: true }).rows.reduce<string | undefined>((parent, row) => {
    const key = row.level === 1 && parent ? parent : keyOf(byID.get(row.id)!)
    sections.set(key, [...(sections.get(key) ?? []), row])
    return key
  }, undefined)
  const moved = rootsOf(sessions, input.selected).filter(
    (item) => input.live?.has(item.id) && (input.archived || rowState(item) !== "archived"),
  )
  const order: readonly string[] = input.group === "status" ? STATUS_ORDER : RECENT_ORDER
  return order.flatMap((key) => {
    const rows = sections.get(key) ?? []
    const live = moved.filter((item) => keyOf(item) === key).map((item) => item.id)
    const count = rows.filter((row) => row.level === 0).length + live.length
    return count ? [{ key, rows, count, live }] : []
  })
}

export type RailTile = {
  id: string
  title: string
  project: string
  kind: "needs" | "running" | "unread"
  href?: string
}

/** The rail's attention tiles: what needs you first, then what runs, then what is unread; tree order inside each. */
export function railTiles(projects: readonly { name: string; sessions: readonly TreeSession[] }[]): RailTile[] {
  const rank = { needs: 0, running: 1, unread: 2 }
  return projects
    .flatMap((project) =>
      listRows(project.sessions, { now: 0, all: true, view: { line: "attention" } }).rows.flatMap((row): RailTile[] => {
        const session = project.sessions.find((item) => item.id === row.id)
        const kind =
          row.state === "needs" ? "needs" : row.state === "running" ? "running" : session?.unread ? "unread" : undefined
        return kind ? [{ id: row.id, title: row.title, project: project.name, kind, href: row.href }] : []
      }),
    )
    .map((tile, index) => ({ tile, index }))
    .sort((a, b) => rank[a.tile.kind] - rank[b.tile.kind] || a.index - b.index)
    .map((item) => item.tile)
}

/** The id of the session a path shows (`/<dir>/session/<id>` or a server route ending the same way). */
export function sessionInPath(pathname: string) {
  return /\/session\/([^/?#]+)/.exec(pathname)?.[1]
}

/** The session an isolated agent works for, while the agent's own page is open. */
export function sessionOfAgent(
  at: { pathname: string; search: string },
  records: readonly { id: string; parentSessionId?: string }[],
) {
  const page = /^\/(?:place\/agent-dashboard|parallel-workspaces)\/([^/?#]+)\/?$/.exec(at.pathname)?.[1]
  if (!page) return undefined
  return (
    new URLSearchParams(at.search).get("parentSession") ??
    records.find((record) => encodeURIComponent(record.id) === page || record.id === page)?.parentSessionId
  )
}

/** An archived row that has another status: its title only looks quiet, so the word is added to what is read out. */
const alsoArchived = (row: TreeRow) => row.archived === true && row.state !== "archived"

/**
 * "Recheck keyboard focus, Running", "Fix Codium P8 CI, Needs you: Wants to run pnpm install, unread", "Trim the update
 * logs, Running, Archived".
 */
export function rowLabel(row: TreeRow, word: string, unread: string, archived = "") {
  return [
    `${row.title}, ${word}${row.line2 && row.line2 !== word ? `: ${row.line2}` : ""}`,
    ...(row.unread ? [unread] : []),
    ...(alsoArchived(row) && archived ? [archived] : []),
  ].join(", ")
}

/** The row's tooltip: title, status, second line, meta. An item's row in Live puts its status first. */
export function rowTip(row: TreeRow, word: string, archived = "") {
  const also = alsoArchived(row) && archived ? [archived] : []
  if (row.live) return [word, row.title, ...also, ...(row.time ? [row.time] : [])].join(" · ")
  const meta = row.diff ? `${row.diff.add} ${row.diff.del}` : row.time
  return [
    row.title,
    word,
    ...(row.line2 && row.line2 !== word ? [row.line2] : []),
    ...also,
    ...(meta ? [meta] : []),
  ].join(" · ")
}
