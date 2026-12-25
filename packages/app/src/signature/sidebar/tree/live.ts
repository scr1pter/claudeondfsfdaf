// What the Live strip draws of the tree (FRAME 3.4): its items, each on its session's own row with that session's
// helpers beneath it. A session is listed once: `liveIDs` is what the project groups, Pinned and the other groupings
// leave out (model.ts), so its row is in Live or at its own place, never in both and never in neither. Kept apart
// from the hook so the rules run without the app around them.
import type { LiveItem, summarizeLive } from "../../data/live-order"
import type { NavTarget } from "../../frame/nav-order"
import {
  childRows,
  childrenOf,
  rowState,
  secondLine,
  toRow,
  type RowInput,
  type RowState,
  type TreeRow,
  type TreeSession,
} from "./model"

/** A row in Live lists this many helpers, then "+N more". */
export const LIVE_HELPERS = 3

/** The sessions as the tree lists them: a list per project, or per host under "Group by" Status or Recent. */
export type TreeLists = readonly (readonly TreeSession[])[]

/**
 * Which rows Live draws: its items, the helpers under each, and how many of both are left over. Also which sessions
 * have a second line, wherever their row is. All that decides a row's place or height; hold.ts keeps it still.
 */
export type LiveDrawn = {
  rows: { item: LiveItem; helpers: string[]; more: number }[]
  more: number
  second: ReadonlySet<string>
}

export type LiveRow = {
  key: string
  /** It is a session's own row: it has left the list below, and previous and next session stop on it. */
  session: boolean
  row: TreeRow
  helpers: TreeRow[]
  /** Helpers that are not drawn. */
  more: number
}

/** Which helpers come first when there are more than fit: what needs you, runs or failed, then what waits, then the rest. */
const RANK: Record<RowState, number> = { needs: 1, running: 2, failed: 2, queued: 3, ready: 4, done: 4, archived: 4 }

/** The helpers drawn, in the order they were started: the open one, then by rank. */
function pickHelpers(helpers: readonly TreeSession[], selected?: string) {
  const rank = (item: TreeSession) => (item.id === selected ? 0 : RANK[rowState(item)])
  const kept = new Set([...helpers].sort((a, b) => rank(a) - rank(b)).slice(0, LIVE_HELPERS))
  return helpers.filter((item) => kept.has(item))
}

/** The sessions the items stand for; one that is another's helper is drawn as its own item only. */
const ownRows = (items: readonly LiveItem[]) => new Set(items.flatMap((item) => (item.session ? [item.session] : [])))

/** The list a session is in. Its helpers are the ones the tree would list under it, so none of another project's. */
const listOf = (lists: TreeLists, id?: string) =>
  (id ? lists.find((list) => list.some((session) => session.id === id)) : undefined) ?? []

/** What Live draws now: the strip's items (data/live-order.ts) and the helpers under each. */
export function drawLive(
  summary: Pick<ReturnType<typeof summarizeLive>, "shown" | "more">,
  lists: TreeLists,
  input: RowInput,
): LiveDrawn {
  const live = ownRows(summary.shown)
  return {
    more: summary.more,
    rows: summary.shown.map((item) => {
      const all = item.session ? childrenOf(listOf(lists, item.session), item.session, { ...input, live }) : []
      const helpers = pickHelpers(all, input.selected).map((helper) => helper.id)
      return { item, helpers, more: all.length - helpers.length }
    }),
    second: new Set(lists.flatMap((list) => list.filter((item) => secondLine(item)).map((item) => item.id))),
  }
}

/** The same rows in the same order and at the same height, and each "+N more" there or not there. */
export function sameDrawn(a: LiveDrawn, b: LiveDrawn) {
  const shape = (drawn: LiveDrawn) =>
    JSON.stringify([
      drawn.more > 0,
      drawn.rows.map((row) => [row.item.key, row.helpers, row.more > 0]),
      [...drawn.second].sort(),
    ])
  return shape(a) === shape(b)
}

/** N of a "+N more" line. The line itself stays, or stays away, for as long as the rows are held. */
const leftOver = (drawn: number, now: number) => (drawn ? now || drawn : 0)

/**
 * The rows of `drawn` with what is true of them now. `drawn` can lag behind while the pointer holds it still: a
 * session that has finished since shows its own status, and one that was archived is gone.
 */
export function liveRows(drawn: LiveDrawn, items: readonly LiveItem[], lists: TreeLists, input: RowInput): LiveRow[] {
  const live = ownRows(drawn.rows.map((row) => row.item))
  return drawn.rows.flatMap(({ item: held, helpers, more }): LiveRow[] => {
    const item = items.find((item) => item.key === held.key)
    const list = listOf(lists, held.session)
    const session = list.find((session) => session.id === held.session)
    const own = item && {
      time: item.time,
      diff: undefined,
      live: { kind: item.kind ?? session?.mark?.kind, review: item.review },
    }
    if (!session) {
      if (!item && held.session) return []
      const state = item?.state ?? "done"
      return [
        {
          key: held.key,
          session: false,
          row: {
            id: held.key,
            title: item?.title ?? held.title,
            state,
            level: 0,
            unread: false,
            selected: false,
            emphasis: state === "needs",
            time: "",
            href: (item ?? held).href,
            open: (item ?? held).open,
            ...own,
          },
          helpers: [],
          more: 0,
        },
      ]
    }
    const shown = helpers.flatMap((id) => list.filter((helper) => helper.id === id && !helper.archived))
    const left = childrenOf(list, session.id, { ...input, live }).filter((helper) => !helpers.includes(helper.id))
    return [
      {
        key: held.key,
        session: true,
        // A helper that needs you makes its parent's item need you.
        row: { ...toRow(session, 0, input, item?.state), ...own },
        helpers: childRows(shown, input),
        more: leftOver(more, left.length),
      },
    ]
  })
}

/** N of the strip's own "+N more": the items not drawn. */
export function liveMore(drawn: LiveDrawn, items: readonly LiveItem[]) {
  const keys = new Set(drawn.rows.map((row) => row.item.key))
  return leftOver(drawn.more, items.filter((item) => !keys.has(item.key)).length)
}

/** Previous and next session: Live's sessions with their helpers, then the list's rows, as they are drawn. */
export function navRows(live: readonly LiveRow[], listed: readonly TreeRow[]): NavTarget[] {
  return [...live.filter((item) => item.session).flatMap((item) => [item.row, ...item.helpers]), ...listed].flatMap(
    (row) => (row.href ? [{ key: row.id, href: row.href, active: row.selected }] : []),
  )
}

/** The sessions Live draws, top to bottom, helpers included. Their rows are drawn nowhere else in the sidebar. */
export function liveIDs(rows: readonly LiveRow[]): ReadonlySet<string> {
  return new Set(rows.filter((item) => item.session).flatMap((item) => [item.row.id, ...item.helpers.map((row) => row.id)]))
}
