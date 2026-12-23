import { describe, expect, test } from "bun:test"
import type { Session } from "@vectordevai/sdk/v2/client"
import { listRows, orderProjects, type TreeSession } from "./model"
import { mergeFolder, mergeOlder, mergeUpdate, readPages } from "./read-sessions"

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

  test("what an event said while the answer was on its way wins", () => {
    const before = kept(session("back"), session("now", { archived: 9 }))
    const patch = mergeFolder(before, "/a", [session("back", { archived: 5 })], new Set(["back", "now"]))
    expect(patch).toEqual({})
    expect(mergeOlder([session("now"), session("x"), session("y", { archived: 2 })], new Set(["now"]))).toEqual(
      kept(session("x")),
    )
  })
})

describe("a session.updated event", () => {
  test("an archived session is kept, and one that is kept follows", () => {
    expect(mergeUpdate({}, session("a", { archived: 5 })).a?.time.archived).toBe(5)
    expect(mergeUpdate(kept(session("a", { archived: 5 })), session("a")).a?.time.archived).toBeUndefined()
    expect(mergeUpdate({}, session("a"), true).a?.id).toBe("a")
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

  test("one just out of the archive is listed however old it is, and not counted as folded away", () => {
    const sessions = [row("old", 40), row("older", 41)]
    expect(listRows(sessions, input)).toMatchObject({ rows: [], more: 2 })
    const list = listRows(sessions, { ...input, restored: new Set(["older"]) })
    expect(list.rows.map((item) => item.id)).toEqual(["older"])
    expect(list.more).toBe(1)
  })

  test("they do not move their repository up", () => {
    const projects = [
      { name: "a", sessions: [row("a1", 3)] },
      { name: "b", sessions: [row("b1", 5), row("b2", 0, { archived: true })] },
    ]
    expect(orderProjects(projects, "recent").map((item) => item.name)).toEqual(["a", "b"])
  })
})
