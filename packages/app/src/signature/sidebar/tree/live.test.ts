import { describe, expect, test } from "bun:test"
import { orderLive, summarizeLive, type LiveSource } from "../../data/live-order"
import {
  drawLive,
  LIVE_HELPERS,
  liveIDs,
  liveMore,
  liveRows,
  navRows,
  sameDrawn,
  type LiveDrawn,
  type TreeLists,
} from "./live"
import { groupRows, listRows, projectCounts, rowLabel, rowTip, type RowInput, type TreeSession } from "./model"

const NOW = Date.parse("2026-12-09T10:00:00.000Z")
const minutes = (count: number) => NOW - count * 60_000
const session = (id: string, started: number, ago: number, rest: Partial<TreeSession> = {}): TreeSession => ({
  id,
  title: id,
  created: minutes(started),
  updated: minutes(ago),
  href: `/repo/session/${id}`,
  directory: "/repo",
  ...rest,
})

// The Chat board's two open repositories, and the Cloud computer's session.
const vector = [
  session("recheck", 180, 12, { working: true }),
  session("swarm2", 170, 2, { parentID: "recheck", working: true, additions: 142, deletions: 18, files: 2 }),
  session("review", 160, 12, { parentID: "recheck", files: 1 }),
  session("warn", 240, 5, { additions: 318, deletions: 32, files: 2 }),
  session("packaging", 300, 120, { failed: "Checks failed · 3" }),
  ...Array.from({ length: 7 }, (_, index) => session(`older${index}`, 1530 + index * 90, 1500 + index * 90)),
]
const codium = [session("p8", 32, 2, { asks: "Wants to run pnpm install" })]
const cloud = [session("repro", 40, 4, { working: true, href: undefined, directory: undefined })]
const all = [...vector, ...codium, ...cloud]
const input: RowInput = { now: NOW, selected: "warn", view: { line: "attention" }, word: (state) => state }

/** The feeds the app has: every session that works or waits, a review and the cloud run. */
const feed = (sessions: readonly TreeSession[], rest: LiveSource[] = []) =>
  orderLive(
    [
      ...sessions
        .filter((item) => !item.parentID && !item.archived && (item.working || item.asks))
        .map(
          (item): LiveSource => ({
            key: item.id === "repro" ? "cloud-1" : item.id,
            session: item.id,
            title: item.title,
            state: item.asks ? "needs" : "running",
            kind: item.id === "repro" ? "cloud" : undefined,
            created: item.created,
            updated: item.updated,
            href: item.href ?? "/place/agent-dashboard",
          }),
        ),
      ...rest,
    ],
    NOW,
  )
const scope: LiveSource = {
  key: "scope",
  title: "Vectorscope review · PR #2184",
  state: "running",
  kind: "scope",
  href: "/place/vectorscope",
  created: minutes(41),
  updated: minutes(1),
}
/** `lists`: the sessions as the tree lists them, when that is not in one list. */
const draw = (
  sessions: readonly TreeSession[],
  rest: LiveSource[] = [scope],
  over: Partial<RowInput> = {},
  lists: TreeLists = [sessions],
) => {
  const items = feed(sessions, rest)
  const drawn = drawLive(summarizeLive(items), lists, { ...input, ...over })
  return { items, drawn, rows: liveRows(drawn, items, lists, { ...input, ...over, second: drawn.second }) }
}
const helpers = (states: Partial<TreeSession>[]) => [
  session("root", 200, 1, { working: true }),
  ...states.map((state, index) => session(`h${index}`, 100 - index, 1, { parentID: "root", ...state })),
]

describe("what Live draws", () => {
  test("a mark gives a row its glyph and second line, after what needs you or failed", () => {
    const sessions = [
      session("run", 60, 1, { working: true, mark: { kind: "hands", line2: "Typing in Notes" } }),
      session("ask", 50, 1, { asks: "Wants to run pnpm install", mark: { kind: "hands", line2: "Fixing CI" } }),
      session("plan", 40, 1, { mark: { line2: "Plan ready for you" } }),
      session("gone", 30, 1, { archived: true, mark: { line2: "Plan ready for you" } }),
    ]
    const { rows, drawn } = draw(sessions, [])
    expect(rows.map((item) => [item.key, item.row.live?.kind, item.row.line2])).toEqual([
      ["ask", "hands", "Wants to run pnpm install"],
      ["run", "hands", "Typing in Notes"],
    ])
    // In the list below too, at the height Live's hold has counted; a source's own kind wins over the mark's.
    const listed = listRows(sessions, {
      ...input,
      live: liveIDs(rows),
      second: drawn.second,
      archived: true,
    })
    expect(listed.rows.map((row) => [row.id, row.line2])).toEqual([
      ["plan", "Plan ready for you"],
      ["gone", undefined],
    ])
    const cloudRow = draw([{ ...cloud[0]!, mark: { kind: "hands" } }], []).rows[0]!
    expect(cloudRow.row.live?.kind).toBe("cloud")
  })

  test("each item on its session's own row, needs-you first, with its helpers beneath it", () => {
    const { rows } = draw(all)
    expect(rows.map((item) => [item.key, ...item.helpers.map((row) => row.id)])).toEqual([
      ["p8"],
      ["recheck", "swarm2", "review"],
      ["scope"],
      ["cloud-1"],
    ])
    const [p8, recheck, review, repro] = rows
    expect(p8!.row).toMatchObject({ state: "needs", line2: "Wants to run pnpm install", live: { review: true }, time: "" })
    expect(recheck!.row).toMatchObject({ id: "recheck", state: "running", time: "12m", directory: "/repo" })
    expect(recheck!.helpers.map((row) => [row.level, row.pos, row.state, row.diff?.add])).toEqual([
      [1, "first", "running", "+142"],
      [1, "last", "ready", undefined],
    ])
    expect(repro!.row).toMatchObject({ id: "repro", live: { kind: "cloud", review: false }, time: "4m" })
    // The review is no session: it keeps its row, with no menu and nothing to leave the list.
    expect(review).toMatchObject({ session: false, helpers: [], row: { id: "scope", live: { kind: "scope" }, time: "1m" } })
    expect(review!.row.directory).toBeUndefined()
    expect([...liveIDs(rows)]).toEqual(["p8", "recheck", "swarm2", "review", "repro"])
  })

  test("the open session keeps its highlight, and shows its time where the list shows its diff", () => {
    const sessions = vector.map((item) => (item.id === "warn" ? { ...item, working: true } : item))
    const warn = draw(sessions).rows.find((item) => item.key === "warn")!
    expect(warn.row).toMatchObject({ selected: true, emphasis: true, time: "5m" })
    expect(warn.row.diff).toBeUndefined()
    expect(rowTip(warn.row, "Running")).toBe("Running · warn · 5m")
    expect(rowLabel(draw(all).rows[0]!.row, "Needs you", "unread")).toBe("p8, Needs you: Wants to run pnpm install")
  })

  test("a session whose helper needs you needs you too; the helper's row says what for", () => {
    const sessions = helpers([{ asks: "Wants to run ls", working: true }])
    const items = orderLive(
      [{ key: "root", session: "root", title: "root", state: "needs", created: 0, updated: 0, href: "/root" }],
      NOW,
    )
    const [root] = liveRows(drawLive(summarizeLive(items), [sessions], input), items, [sessions], input)
    expect(root!.row).toMatchObject({ state: "needs", emphasis: true, live: { review: true } })
    expect(root!.row.line2).toBeUndefined()
    expect(root!.helpers[0]).toMatchObject({ state: "needs", line2: "Wants to run ls" })
  })

  test("four items are drawn; the ones under +N more stay in their project", () => {
    const running = ["a", "b", "c", "d", "e", "f"].map((id, index) => session(id, 60 - index, 1, { working: true }))
    const { drawn, items, rows } = draw(running, [])
    expect(rows.map((item) => item.key)).toEqual(["a", "b", "c", "d"])
    expect(liveMore(drawn, items)).toBe(2)
    const list = listRows(running, { ...input, live: liveIDs(rows) })
    expect(list.rows.map((row) => row.id)).toEqual(["f", "e"])
    expect(list.live).toEqual(["d", "c", "b", "a"])
  })

  test("a helper that has an item of its own is drawn there, not under its parent", () => {
    const sessions = helpers([{ working: true }, { working: true }])
    const own: LiveSource = { ...scope, key: "agent-1", session: "h0", kind: "cloud", created: minutes(500) }
    const { rows } = draw(sessions, [own])
    expect(rows.map((item) => [item.row.id, ...item.helpers.map((row) => `${row.id}:${row.pos}`)])).toEqual([
      ["h0"],
      ["root", "h1:only"],
    ])
    // Its parent not in Live: it leaves the parent's row in the list as well.
    const idle = sessions.map((item) => (item.id === "root" ? { ...item, working: false } : item))
    const live = liveIDs(draw(idle, [own]).rows)
    expect(listRows(idle, { ...input, live }).rows.map((row) => `${row.id}:${row.pos ?? ""}`)).toEqual(["root:", "h1:only"])
  })

  test("a helper that works in another project stays there; grouped by Status or Recent it is under its parent", () => {
    const parent = helpers([{ working: true }])
    const other = [session("away", 5, 1, { parentID: "root", working: true })]
    const sessions = [...parent, ...other]
    const { rows } = draw(sessions, [], {}, [parent, other])
    expect(rows[0]!.helpers.map((row) => row.id)).toEqual(["h0"])
    const live = liveIDs(rows)
    expect(listRows(other, { ...input, live })).toMatchObject({ rows: [{ id: "away", level: 0 }], live: [] })
    // Those list one host's sessions together.
    const grouped = draw(sessions, []).rows
    expect(grouped[0]!.helpers.map((row) => row.id)).toEqual(["h0", "away"])
    expect(groupRows(sessions, { ...input, live: liveIDs(grouped), group: "status" })).toEqual([
      { key: "running", rows: [], count: 1, live: ["root"] },
    ])
  })

  test("an item whose session the sidebar does not have is drawn from the feed alone", () => {
    const { rows } = draw([], [{ ...scope, session: "elsewhere", href: "/x" }])
    expect(rows).toMatchObject([{ session: false, row: { title: scope.title, href: "/x" } }])
    expect(liveIDs(rows).size).toBe(0)
  })
})

describe("helpers under a Live row", () => {
  test("three are drawn, and all of them up to there", () => {
    const { rows } = draw(helpers([{}, {}, {}]), [])
    expect(rows[0]).toMatchObject({ more: 0 })
    expect(rows[0]!.helpers.map((row) => row.id)).toEqual(["h0", "h1", "h2"])
    expect(LIVE_HELPERS).toBe(3)
  })

  test("with more, those that run, need you or failed come before finished ones, in the order they were started", () => {
    const { rows } = draw(helpers([{ files: 1 }, { working: true }, { files: 1 }, { failed: "x" }, { asks: "y" }]), [])
    expect(rows[0]!.helpers.map((row) => `${row.id}:${row.pos}`)).toEqual(["h1:first", "h3:mid", "h4:last"])
    expect(rows[0]!.more).toBe(2)
  })

  test("one that needs you is drawn even when four others run", () => {
    const { rows } = draw(helpers([{ working: true }, { working: true }, { working: true }, { working: true }, { asks: "y" }]), [])
    expect(rows[0]!.helpers.map((row) => row.id)).toEqual(["h0", "h1", "h4"])
  })

  test("the open session is among them", () => {
    const sessions = helpers([{ working: true }, { working: true }, { working: true }, {}])
    expect(draw(sessions, [], { selected: "h3" }).rows[0]!.helpers.map((row) => row.id)).toEqual(["h0", "h1", "h3"])
  })
})

describe("a session is drawn once", () => {
  const everywhere = (sessions: readonly TreeSession[], open = true) => {
    const live = open ? draw(sessions).rows : []
    const ids = liveIDs(live)
    return [
      ...live.flatMap((item) => (item.session ? [item.row.id, ...item.helpers.map((row) => row.id)] : [])),
      ...listRows(sessions, { ...input, live: ids }).rows.map((row) => row.id),
    ]
  }

  test("in Live while it runs, at its own place when it stops, and there with the strip collapsed", () => {
    const listed = listRows(vector, input).rows.map((row) => row.id)
    expect(everywhere(vector)).toEqual(["recheck", "swarm2", "review", "warn", "packaging"])
    expect(everywhere(vector, false)).toEqual(listed)
    const stopped = vector.map((item) => ({ ...item, working: false }))
    expect(everywhere(stopped)).toEqual(listed)
  })

  test("the project's number, its diamond and Show N more do not change", () => {
    const live = liveIDs(draw(all).rows)
    expect(listRows(vector, { ...input, live })).toMatchObject({ live: ["recheck"], more: listRows(vector, input).more })
    expect(projectCounts(vector)).toEqual({ active: 3, needs: 0, running: 2 })
    // Every row of this one is in Live and nothing is folded away: "1 in Live".
    expect(listRows(codium, { ...input, live })).toEqual({ rows: [], live: ["p8"], more: 0 })
  })

  test("an older session Live still draws after it has finished is not counted under Show N more", () => {
    const live = new Set(["older3"])
    expect(listRows(vector, { ...input, live })).toMatchObject({ live: ["older3"], more: listRows(vector, input).more - 1 })
  })

  test("grouped by Status or Recent too: a section keeps its count and says which are in Live", () => {
    const live = liveIDs(draw(all).rows)
    const status = groupRows([...vector, ...codium], { ...input, live, group: "status" })
    expect(status.map((section) => [section.key, section.count, section.live, ...section.rows.map((row) => row.id)])).toEqual([
      ["needs", 1, ["p8"]],
      ["running", 1, ["recheck"]],
      ["failed", 1, [], "packaging"],
      ["ready", 1, [], "warn"],
      ["done", 7, [], ...Array.from({ length: 7 }, (_, index) => `older${index}`)],
    ])
    const rows = groupRows([...vector, ...codium], { ...input, live, group: "recent" }).flatMap((section) => section.rows)
    expect(rows.some((row) => live.has(row.id))).toBe(false)
  })

  test("previous and next session: Live's rows with their helpers, then the list; the review is no stop", () => {
    const { rows } = draw(all)
    const list = listRows(vector, { ...input, live: liveIDs(rows) }).rows
    const order = navRows(rows, list)
    // The cloud session has no page here.
    expect(order.map((item) => item.key)).toEqual(["p8", "recheck", "swarm2", "review", "warn", "packaging"])
    expect(order.find((item) => item.active)?.key).toBe("warn")
  })
})

describe("rows held under the pointer", () => {
  const { drawn, items } = draw(all)
  const held: RowInput = { ...input, second: drawn.second }

  test("a session that has finished since keeps its row and shows its own status", () => {
    const sessions = all.map((item) => (item.id === "recheck" ? { ...item, working: false, files: 2, additions: 9 } : item))
    const rows = liveRows(drawn, feed(sessions, [scope]), [sessions], held)
    expect(rows.map((item) => item.key)).toEqual(["p8", "recheck", "scope", "cloud-1"])
    expect(rows[1]!.row).toMatchObject({ state: "ready", diff: { add: "+9" } })
    expect(rows[1]!.row.live).toBeUndefined()
    // Still in Live, so not in its project as well.
    expect(listRows(sessions.slice(0, vector.length), { ...input, live: liveIDs(rows) }).rows[0]!.id).toBe("warn")
  })

  test("one that was archived is gone, and a review that ended is no longer running", () => {
    const sessions = all.filter((item) => item.id !== "p8")
    const rows = liveRows(drawn, feed(sessions), [sessions], held)
    expect(rows.map((item) => [item.key, item.row.state])).toEqual([
      ["recheck", "running"],
      ["scope", "done"],
      ["cloud-1", "running"],
    ])
    expect(rows[1]!.row).toMatchObject({ title: scope.title, time: "" })
  })

  test("one that now needs you says so at once, on the row it has; its second line waits", () => {
    const sessions = all.map((item) => (item.id === "repro" ? { ...item, asks: "Wants to run ls" } : item))
    const now = feed(sessions, [scope])
    const rows = liveRows(drawn, now, [sessions], held)
    expect(rows.map((item) => item.key)).toEqual(["p8", "recheck", "scope", "cloud-1"])
    expect(rows[3]!.row).toMatchObject({ state: "needs", live: { review: true } })
    expect(rows[3]!.row.line2).toBeUndefined()
    const next = drawLive(summarizeLive(now), [sessions], input)
    expect(sameDrawn(drawn, next)).toBe(false)
    const after = liveRows(next, now, [sessions], { ...input, second: next.second })
    expect(after.map((item) => item.row.line2)).toEqual(["Wants to run ls", "Wants to run pnpm install", undefined, undefined])
  })

  test("a second line that has nothing left to say gives the status, and goes when the rows may move", () => {
    const sessions = all.map((item) => (item.id === "p8" ? { ...item, asks: undefined, working: true } : item))
    const now = feed(sessions, [scope])
    expect(liveRows(drawn, now, [sessions], held)[0]!.row).toMatchObject({ id: "p8", state: "running", line2: "running" })
    expect(drawLive(summarizeLive(now), [sessions], input).second.has("p8")).toBe(false)
    // In the list as well: a row there that fails, or has been read, keeps its height too.
    const list = vector.map((item) =>
      item.id === "packaging" ? { ...item, failed: undefined } : item.id === "warn" ? { ...item, failed: "Stopped" } : item,
    )
    const lines = (row: RowInput) => listRows(list, row).rows.map((row) => [row.id, row.state, row.line2])
    expect(lines(held).slice(3)).toEqual([["warn", "failed", undefined], ["packaging", "done", "done"]])
    expect(lines(input).slice(3)).toEqual([["warn", "failed", "Stopped"], ["packaging", "done", undefined]])
  })

  test("a new helper waits, and so does the +N more line it would bring", () => {
    const one = helpers([{ working: true }])
    const { drawn, items } = draw(one, [])
    const two = [...one, session("h1", 50, 1, { parentID: "root", working: true })]
    expect(liveRows(drawn, items, [two], input)[0]).toMatchObject({ helpers: [{ id: "h0", pos: "only" }], more: 0 })
    const next = drawLive(summarizeLive(items), [two], input)
    expect(sameDrawn(drawn, next)).toBe(false)
    expect(liveRows(next, items, [two], input)[0]!.helpers.map((row) => row.id)).toEqual(["h0", "h1"])

    const three = helpers([{ working: true }, { working: true }, { working: true }])
    const full = draw(three, []).drawn
    const four = [...three, session("h3", 50, 1, { parentID: "root", working: true })]
    expect(liveRows(full, items, [four], input)[0]).toMatchObject({ helpers: { length: 3 }, more: 0 })
    expect(sameDrawn(full, drawLive(summarizeLive(items), [four], input))).toBe(false)
  })

  test("a helper that was archived is gone; one that has been read keeps its row", () => {
    const old = session("old", 90, 60 * 30, { parentID: "root", unread: true })
    const before = [...helpers([{ working: true }]), old]
    const { drawn, items } = draw(before, [])
    expect(drawn.rows[0]!.helpers).toEqual(["h0", "old"])
    const after = before.filter((item) => item.id !== "h0").map((item) => (item === old ? { ...item, unread: false } : item))
    expect(liveRows(drawn, items, [after], input)[0]!.helpers.map((row) => `${row.id}:${row.pos}`)).toEqual(["old:only"])
  })

  test("the helpers drawn stay when a hidden one would come first; one more than fits is counted", () => {
    const before = helpers([{ working: true }, { working: true }, { working: true }, { files: 1 }])
    const { drawn, items } = draw(before, [])
    const after = [
      ...before.map((item) => (item.id === "h1" ? { ...item, working: false } : item.id === "h3" ? { ...item, working: true } : item)),
      session("h4", 1, 1, { parentID: "root", working: true }),
    ]
    const [root] = liveRows(drawn, items, [after], input)
    expect(root!.helpers.map((row) => `${row.id}:${row.state}`)).toEqual(["h0:running", "h1:done", "h2:running"])
    expect(root!.more).toBe(2)
    expect(drawLive(summarizeLive(items), [after], input).rows[0]!.helpers).toEqual(["h0", "h2", "h3"])
  })

  test("+N more counts what is not drawn, and the line neither comes nor goes while it is held", () => {
    expect(liveMore(drawn, items)).toBe(0)
    expect(liveMore(drawn, [...items, { ...items[1]!, key: "new", session: "new" }])).toBe(0)
    const six: LiveDrawn = { ...drawn, more: 2 }
    expect(liveMore(six, [...items, { ...items[1]!, key: "new", session: "new" }])).toBe(1)
    expect(liveMore(six, items)).toBe(2)
  })

  test("a change of status, title or count alone is not a change of rows", () => {
    expect(sameDrawn(drawn, { ...drawn, rows: drawn.rows.map((row) => ({ ...row, item: { ...row.item, title: "x" } })) })).toBe(true)
    expect(sameDrawn({ ...drawn, more: 1 }, { ...drawn, more: 3 })).toBe(true)
    expect(sameDrawn(drawn, { ...drawn, more: 1 })).toBe(false)
    expect(sameDrawn(drawn, { ...drawn, rows: drawn.rows.toReversed() })).toBe(false)
  })
})
