import { describe, expect, test } from "bun:test"
import type { Session } from "@vectordevai/sdk/v2/client"
import { groupRows, listRows, orderProjects, projectCounts, railTiles, rowLabel, rowTip, type TreeSession } from "./model"
import { createPointed } from "./pointed"
import { dropActive, mergeFolder, mergeOlder, mergeUpdate, readPages } from "./read-sessions"

const session = (id: string, rest: Partial<Session> & { archived?: number; updated?: number } = {}): Session => {
  const { archived, updated, ...info } = rest
  return {
    id,
    slug: id,
    projectID: "p",
    directory: "/a",
    title: id,
    version: "dev",
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 1, updated: updated ?? 1, ...(archived ? { archived } : {}) },
    ...info,
  }
}
const kept = (...list: Session[]) => Object.fromEntries(list.map((item) => [item.id, item]))
const none = new Set<string>()

/** Answers as the engine does: newest first, only what was updated before the cursor. */
const server = (all: Session[], size: number) => {
  const cursors: (number | undefined)[] = []
  return {
    cursors,
    page: async (cursor?: number) => {
      cursors.push(cursor)
      return all
        .filter((item) => cursor === undefined || item.time.updated < cursor)
        .toSorted((a, b) => b.time.updated - a.time.updated)
        .slice(0, size)
    },
  }
}

describe("reading every page", () => {
  test("stops at the first page that is not full", async () => {
    const all = Array.from({ length: 5 }, (_, index) => session(`s${index}`, { updated: 10 + index }))
    const feed = server(all, 2)
    expect((await readPages(feed.page, 2)).map((item) => item.id).toSorted()).toEqual(["s0", "s1", "s2", "s3", "s4"])
    expect(feed.cursors[0]).toBeUndefined()
  })

  test("sessions updated in the same millisecond as a page's last row are not skipped", async () => {
    const all = [
      session("new", { updated: 30 }),
      session("tieA", { updated: 20 }),
      session("tieB", { updated: 20 }),
      session("old", { updated: 10 }),
    ]
    expect((await readPages(server(all, 2).page, 2)).map((item) => item.id).toSorted()).toEqual([
      "new",
      "old",
      "tieA",
      "tieB",
    ])
  })

  test("a page of nothing but repeats is passed, and an empty server answers nothing", async () => {
    const all = [session("a", { updated: 20 }), session("b", { updated: 20 }), session("old", { updated: 10 })]
    expect((await readPages(server(all, 2).page, 2)).map((item) => item.id)).toEqual(["a", "b", "old"])
    expect(await readPages(server([], 2).page, 2)).toEqual([])
  })
})

describe("a read folder", () => {
  test("keeps its archived root sessions only", () => {
    const rows = [
      session("open"),
      session("gone", { archived: 5 }),
      session("child", { archived: 5, parentID: "gone" }),
      session("helper", { archived: 5, internal: "vectorscope" }),
    ]
    expect(Object.keys(mergeFolder({}, "/a", rows, none))).toEqual(["gone"])
  })

  test("a session that left the archive elsewhere is brought up to date, one deleted elsewhere is dropped", () => {
    const before = kept(session("back", { archived: 5 }), session("deleted", { archived: 5 }), session("other", { archived: 5, directory: "/b" }))
    const patch = mergeFolder(before, "/a", [session("back")], none)
    expect(Object.keys(patch).toSorted()).toEqual(["back", "deleted"])
    expect(patch.back?.time.archived).toBeUndefined()
    expect(patch.deleted).toBeUndefined()
  })

  test("a folder the engine writes another way is the same folder", () => {
    const before = kept(session("deleted", { archived: 5, directory: "C:\\repo" }), session("older", { directory: "C:\\repo" }))
    expect(mergeFolder(before, "C:/repo/", [session("older")], none)).toEqual({ deleted: undefined, older: session("older") })
    expect(mergeOlder(before, "C:/repo/", [], none)).toEqual({ older: undefined })
  })

  test("what an event said while the answer was on its way wins", () => {
    const before = kept(session("back"), session("now", { archived: 9 }))
    const patch = mergeFolder(before, "/a", [session("back", { archived: 5 })], new Set(["back", "now"]))
    expect(patch).toEqual({})
    expect(mergeOlder({}, "/a", [session("now"), session("x"), session("y", { archived: 2 })], new Set(["now"]))).toEqual(
      kept(session("x")),
    )
  })
})

describe("sessions kept that are not archived", () => {
  const before = kept(session("a"), session("b", { directory: "/b" }), session("gone", { archived: 5 }))

  test("a new read of a repository takes their place, and leaves the archived ones", () => {
    expect(mergeOlder(before, "/a", [session("x")], none)).toEqual({ a: undefined, x: session("x") })
    expect(mergeOlder(before, "/a", [], new Set(["a"]))).toEqual({})
  })

  test("a new connection drops them, but for the folders still shown", () => {
    expect(Object.keys(dropActive(before, (directory) => directory !== "/b"))).toEqual(["a"])
  })
})

describe("the row a press was meant for", () => {
  test("a row that slid under a still pointer is not pressed, however long after", () => {
    const pointed = createPointed(() => false)
    pointed.move(5, 5, "a")
    expect(pointed.allows("a", 1)).toBe(true)
    // The browser says the pointer is on "b" now, in the same place.
    pointed.move(5, 5, "b")
    expect(pointed.allows("b", 1)).toBe(false)
    pointed.move(6, 5, "b")
    expect(pointed.allows("b", 1)).toBe(true)
  })

  test("nor one that went into or out of the archive under it; a second press is meant", () => {
    const archived = new Set(["a"])
    const pointed = createPointed((id) => archived.has(id))
    pointed.move(5, 5, "a")
    archived.delete("a")
    expect(pointed.allows("a", 1)).toBe(false)
    expect(pointed.allows("a", 1)).toBe(true)
  })

  test("keys always press, a double click presses once, and scrolling counts as pointing", () => {
    const pointed = createPointed(() => false)
    pointed.move(5, 5, "a")
    expect(pointed.allows("b", 0)).toBe(true)
    expect(pointed.allows("a", 2)).toBe(false)
    pointed.scroll()
    expect(pointed.allows("b", 1)).toBe(true)
  })
})

describe("a session.updated event", () => {
  test("an archived session is kept, and one that is kept follows", () => {
    expect(mergeUpdate({}, session("a", { archived: 5 })).a?.time.archived).toBe(5)
    expect(mergeUpdate(kept(session("a", { archived: 5 })), session("a")).a?.time.archived).toBeUndefined()
    expect(mergeUpdate({}, session("a"), true).a?.id).toBe("a")
  })

  test("the session is kept as a copy: the session store writes later events into the event's own object", () => {
    const info = session("a", { archived: 5 })
    const { a } = mergeUpdate({}, info)
    expect(a).toEqual(info)
    info.time.archived = undefined
    expect(a?.time.archived).toBe(5)
  })

  test("the app's own list has the rest: other sessions, helpers and children are left out", () => {
    expect(mergeUpdate({}, session("a"))).toEqual({})
    expect(mergeUpdate({}, session("a", { archived: 5, parentID: "b" }))).toEqual({})
    expect(mergeUpdate({}, session("a", { archived: 5, internal: "swarm" }))).toEqual({})
  })
})

describe("archived rows in the list", () => {
  const NOW = 1_000_000_000_000
  const row = (id: string, days: number, rest: Partial<TreeSession> = {}): TreeSession => ({
    id,
    title: id,
    created: NOW - days * 86_400_000,
    updated: NOW - days * 86_400_000,
    ...rest,
  })
  const input = { now: NOW, view: { line: "attention" as const } }
  const ids = (sessions: TreeSession[], archived: boolean) => listRows(sessions, { ...input, archived }).rows.map((item) => item.id)

  test("showing them only adds rows: a session whose parent is archived stays listed", () => {
    const sessions = [
      row("open", 0),
      row("parent", 0, { archived: true }),
      row("asks", 0, { parentID: "parent", asks: "Wants to run ls" }),
    ]
    expect(ids(sessions, false).toSorted()).toEqual(["asks", "open"])
    expect(ids(sessions, true)).toEqual([...ids(sessions, false), "parent"])
  })

  test("a helper of an archived session is left out unless it asks for attention or is open", () => {
    const sessions = [
      row("parent", 0, { archived: true }),
      row("ready", 0, { parentID: "parent", archivedAbove: true, files: 2 }),
      row("runs", 0, { parentID: "parent", archivedAbove: true, working: true }),
      // The one above it is left out, so it is a row of its own.
      row("asks", 0, { parentID: "ready", archivedAbove: true, asks: "Wants to run ls" }),
      row("open", 0),
    ]
    expect(ids(sessions, false).toSorted()).toEqual(["asks", "open", "runs"])
    expect(ids(sessions, true)).toEqual([...ids(sessions, false), "parent"])
    const selected = listRows(sessions, { ...input, selected: "ready" })
    expect(selected.rows.map((item) => `${item.level}:${item.id}`).toSorted()).toEqual([
      "0:open",
      "0:ready",
      "0:runs",
      "1:asks",
    ])
    expect(selected.more).toBe(0)
    // Ready to review, but left out: the repository does not count it.
    expect(projectCounts([sessions[0]!, sessions[1]!])).toEqual({ active: 0, needs: 0, running: 0 })
    expect(projectCounts(sessions)).toEqual({ active: 2, needs: 1, running: 1 })
  })

  test("one just out of the archive is listed however old it is, and not counted as folded away", () => {
    const sessions = [row("old", 40), row("older", 41)]
    expect(listRows(sessions, input)).toMatchObject({ rows: [], more: 2 })
    const list = listRows(sessions, { ...input, restored: new Set(["older"]) })
    expect(list.rows.map((item) => item.id)).toEqual(["older"])
    expect(list.more).toBe(1)
  })

  test("one that works or waits is listed with the switch off too, and says so; otherwise it looks archived", () => {
    const sessions = [
      row("runs", 0, { archived: true, working: true, additions: 4, deletions: 2, unread: true }),
      row("asks", 0.1, { archived: true, asks: "Wants to run ls" }),
      row("gone", 0.2, { archived: true, unread: true }),
      row("open", 0.3),
    ]
    const list = listRows(sessions, input)
    expect(list.rows.map((item) => item.id)).toEqual(["open", "runs", "asks"])
    expect(list.more).toBe(0)
    expect(list.rows[1]).toMatchObject({ state: "running", archived: true, unread: false, emphasis: false })
    expect(list.rows[1]?.diff).toBeUndefined()
    expect(list.rows[2]).toMatchObject({ state: "needs", archived: true, emphasis: false, line2: "Wants to run ls" })
    expect(rowLabel(list.rows[2]!, "Needs you", "unread", "Archived")).toBe("asks, Needs you: Wants to run ls, Archived")
    expect(rowTip(list.rows[1]!, "Running", "Archived")).toBe("runs · Running · Archived · now")
    const gone = listRows(sessions, { ...input, archived: true }).rows[3]!
    expect(rowLabel(gone, "Archived", "unread", "Archived")).toBe("gone, Archived")
    expect(projectCounts(sessions)).toEqual({ active: 2, needs: 1, running: 1 })
    expect(railTiles([{ name: "a", sessions }]).map((tile) => `${tile.kind}:${tile.id}`)).toEqual([
      "needs:asks",
      "running:runs",
    ])
  })

  test("Live has the one it draws, which leaves the list", () => {
    const sessions = [
      row("runs", 0, { archived: true, working: true }),
      // It is in Live for its helper, which waits.
      row("idle", 0.1, { archived: true }),
      row("open", 0.2),
    ]
    const live = new Set(["runs", "idle"])
    expect(listRows(sessions, { ...input, live })).toMatchObject({ rows: [{ id: "open" }], live: ["runs", "idle"], more: 0 })
    const sections = (archived: boolean) =>
      groupRows(sessions, { ...input, live, archived, group: "status" }).map((item) => `${item.key}:${item.count}`)
    // No section named Archived while the switch is off.
    expect(sections(false)).toEqual(["running:1", "done:1"])
    expect(sections(true)).toEqual(["running:1", "done:1", "archived:1"])
  })

  test("they do not move their repository up", () => {
    const projects = [
      { name: "a", sessions: [row("a1", 3)] },
      { name: "b", sessions: [row("b1", 5), row("b2", 0, { archived: true })] },
    ]
    expect(orderProjects(projects, "recent").map((item) => item.name)).toEqual(["a", "b"])
  })
})
