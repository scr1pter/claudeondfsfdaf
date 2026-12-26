import { describe, expect, test } from "bun:test"
import {
  connector,
  groupRows,
  hostCounts,
  listRows,
  orderProjects,
  pinnedSessions,
  projectCounts,
  railTiles,
  rowAge,
  rowHeight,
  rowLabel,
  rowState,
  rowTip,
  sessionInPath,
  sessionOfAgent,
  type TreeSession,
} from "./model"

const NOW = Date.parse("2026-12-09T10:00:00.000Z")
const minutes = (count: number) => NOW - count * 60_000
const session = (id: string, started: number, ago: number, rest: Partial<TreeSession> = {}): TreeSession => ({
  id,
  title: id,
  created: minutes(started),
  updated: minutes(ago),
  ...rest,
})

// The More board's vector repository: five rows listed, two of them under a parent, seven older ones folded away.
const vector = [
  session("sim", 61, 60, { files: 1 }),
  session("recheck", 180, 12, { working: true }),
  session("swarm2", 170, 2, { parentID: "recheck", working: true, additions: 142, deletions: 18, files: 2 }),
  session("review", 160, 12, { parentID: "recheck", files: 1 }),
  session("warn", 240, 5, { additions: 318, deletions: 32, files: 2 }),
  session("packaging", 300, 120, { failed: "Checks failed · 3" }),
  session("installer", 360, 180, { unread: true }),
  ...Array.from({ length: 7 }, (_, index) => session(`older${index}`, 1530 + index * 90, 1500 + index * 90)),
]
const view = { line: "attention" as const }

describe("row status", () => {
  test("what waits for the user wins, then running, failed, queued, ready, done", () => {
    expect(rowState(session("a", 1, 1, { asks: "Wants to run ls", working: true }))).toBe("needs")
    expect(rowState(session("a", 1, 1, { working: true, failed: "x" }))).toBe("running")
    expect(rowState(session("a", 1, 1, { failed: "x", files: 3 }))).toBe("failed")
    expect(rowState(session("a", 1, 1, { queued: true }))).toBe("queued")
    expect(rowState(session("a", 1, 1, { files: 1 }))).toBe("ready")
    expect(rowState(session("a", 1, 1))).toBe("done")
    // Archived or not, a session that works or waits says so.
    expect(rowState(session("a", 1, 1, { archived: true, working: true }))).toBe("running")
    expect(rowState(session("a", 1, 1, { archived: true, failed: "x", files: 3, queued: true }))).toBe("archived")
  })

  test("ages read now, minutes, hours, days, weeks", () => {
    expect([0, 12, 60, 180, 1500, 6 * 1440, 8 * 1440].map((ago) => rowAge(minutes(ago), NOW))).toEqual([
      "now",
      "12m",
      "1h",
      "3h",
      "1d",
      "6d",
      "1w",
    ])
  })
})

describe("the rows a repository lists", () => {
  test("newest started first, each parent followed by its children, oldest child first", () => {
    const list = listRows(vector, { now: NOW, selected: "warn", view })
    expect(list.rows.map((row) => `${row.level}:${row.id}`)).toEqual([
      "0:sim",
      "0:recheck",
      "1:swarm2",
      "1:review",
      "0:warn",
      "0:packaging",
      "0:installer",
    ])
    expect(list.rows.filter((row) => row.level === 1).map((row) => row.pos)).toEqual(["first", "last"])
  })

  test("what is neither live nor from the last day folds under Show N more", () => {
    expect(listRows(vector, { now: NOW, view }).more).toBe(7)
    const all = listRows(vector, { now: NOW, view, all: true })
    expect(all.more).toBe(0)
    expect(all.rows.filter((row) => row.level === 0)).toHaveLength(12)
  })

  test("a repository with only old sessions lists none of them", () => {
    const old = Array.from({ length: 5 }, (_, index) => session(`h${index}`, 2100 + index, 2000 + index, { files: 1 }))
    const list = listRows(old, { now: NOW, view })
    expect(list.rows).toEqual([])
    expect(list.more).toBe(5)
  })

  test("an old row stays listed while it runs, is unread, is open or has a child that needs the user", () => {
    const old = [
      session("run", 5000, 4000, { working: true }),
      session("unread", 5001, 4000, { unread: true }),
      session("open", 5002, 4000),
      session("parent", 5003, 4000),
      session("child", 4999, 4000, { parentID: "parent", asks: "Wants to run ls" }),
      session("gone", 5004, 4000),
    ]
    const list = listRows(old, { now: NOW, selected: "open", view })
    expect(list.rows.map((row) => row.id)).toEqual(["run", "unread", "open", "parent", "child"])
    expect(list.more).toBe(1)
  })

  test("a pinned one that is open is lit in Pinned, not here a second time", () => {
    const old = [session("run", 5000, 4000, { working: true }), session("pinned", 5002, 4000)]
    const list = listRows(old, { now: NOW, selected: "pinned", pinned: new Set(["pinned"]), view })
    expect(list.rows.map((row) => row.id)).toEqual(["run"])
    expect(list.more).toBe(1)
  })

  test("meta is the diff when the session changed lines, otherwise its age; the second line is for attention", () => {
    const rows = listRows(vector, { now: NOW, selected: "warn", view }).rows
    const by = (id: string) => rows.find((row) => row.id === id)!
    expect(by("warn").diff).toEqual({ add: "+318", del: "−32" })
    expect(by("sim").diff).toBeUndefined()
    expect(by("sim").time).toBe("1h")
    expect(by("packaging").line2).toBe("Checks failed · 3")
    expect(by("recheck").line2).toBeUndefined()
    expect(by("installer").unread).toBe(true)
    expect(by("installer").emphasis).toBe(true)
    expect(by("warn").selected).toBe(true)
  })

  test("Second line: All rows gives every row its status word", () => {
    const rows = listRows(vector, { now: NOW, view: { line: "all" }, word: (state) => state.toUpperCase() }).rows
    expect(rows.find((row) => row.id === "recheck")?.line2).toBe("RUNNING")
    expect(rows.find((row) => row.id === "packaging")?.line2).toBe("Checks failed · 3")
  })

  test("archived sessions are listed last, and only when asked for", () => {
    const sessions = [...vector, session("rel113", 9000, 8640, { archived: true })]
    expect(listRows(sessions, { now: NOW, view }).rows.some((row) => row.id === "rel113")).toBe(false)
    const rows = listRows(sessions, { now: NOW, view, archived: true }).rows
    expect(rows.at(-1)).toMatchObject({ id: "rel113", state: "archived", emphasis: false })
  })
})

describe("counts, grouping and order", () => {
  test("a repository counts its root sessions that are not done", () => {
    expect(projectCounts(vector)).toEqual({ active: 4, needs: 0, running: 2 })
    expect(projectCounts([session("p8", 40, 2, { asks: "Wants to run pnpm install" })])).toEqual({
      active: 1,
      needs: 1,
      running: 0,
    })
  })

  test("a collapsed host counts what needs you and what is under way, children included", () => {
    expect(hostCounts(vector)).toEqual({ needs: 0, active: 2 })
    expect(
      hostCounts([
        ...vector,
        session("p8", 20, 10, { asks: "Wants to run pnpm install" }),
        session("queued", 15, 15, { queued: true }),
        session("gone", 10, 1, { working: true, archived: true }),
        session("past", 9, 1, { archived: true }),
      ]),
    ).toEqual({ needs: 1, active: 5 })
  })

  test("a server's pins are read under each of its names, each session once", () => {
    const keys = [
      "aHR0cA::ses_recheck",
      "local::ses_older_0",
      "http://127.0.0.1:4096::ses_recheck",
      "other::ses_x",
      "bad",
    ]
    const here = { names: ["http://127.0.0.1:4096", "aHR0cA", "local"] }
    const other = { names: ["other"] }
    expect(pinnedSessions(keys, [here]).map((pin) => pin.session)).toEqual(["ses_recheck", "ses_older_0"])
    expect(pinnedSessions([...keys, "other::ses_recheck"], [here, other])).toEqual([
      { server: here, session: "ses_recheck" },
      { server: here, session: "ses_older_0" },
      { server: other, session: "ses_x" },
      { server: other, session: "ses_recheck" },
    ])
  })

  test("Group by Status keeps children under their parent's section", () => {
    const sections = groupRows(vector, { group: "status", now: NOW, view })
    expect(sections.map((section) => `${section.key}:${section.count}`)).toEqual([
      "running:1",
      "failed:1",
      "ready:2",
      "done:8",
    ])
    expect(sections[0]!.rows.map((row) => row.id)).toEqual(["recheck", "swarm2", "review"])
  })

  test("Group by Recent sorts rows into days", () => {
    // Noon by the clock of wherever this runs: the sections follow local days.
    const noon = new Date(2026, 11, 9, 12).getTime()
    const hours = (count: number) => noon - count * 3_600_000
    const sessions = [1, 20, 72, 480].map((ago, index) => ({
      id: `s${index}`,
      title: `s${index}`,
      created: hours(ago + 1),
      updated: hours(ago),
    }))
    const sections = groupRows(sessions, { group: "recent", now: noon, view })
    expect(sections.map((section) => `${section.key}:${section.rows.map((row) => row.id)}`)).toEqual([
      "today:s0",
      "yesterday:s1",
      "week:s2",
      "older:s3",
    ])
  })

  test("Sort projects: Manual keeps the order, Recent activity puts the latest first", () => {
    const projects = [
      { name: "a", sessions: [session("a1", 500, 400)] },
      { name: "b", sessions: [session("b1", 50, 3)] },
      { name: "c", sessions: [] },
    ]
    expect(orderProjects(projects, "manual").map((item) => item.name)).toEqual(["a", "b", "c"])
    expect(orderProjects(projects, "recent").map((item) => item.name)).toEqual(["b", "a", "c"])
  })

  test("the rail's tiles: needs you, then running, then unread, in tree order", () => {
    const tiles = railTiles([
      { name: "vector", sessions: vector },
      { name: "vector-codium", sessions: [session("p8", 40, 2, { asks: "Wants to run pnpm install" })] },
    ])
    expect(tiles.map((tile) => `${tile.kind}:${tile.id}`)).toEqual([
      "needs:p8",
      "running:recheck",
      "running:swarm2",
      "unread:installer",
    ])
    expect(tiles[0]!.project).toBe("vector-codium")
  })
})

describe("drawing helpers", () => {
  test("a child's trunk starts above the first child and stops at the last one's elbow", () => {
    expect(connector("first", 32, 10)).toEqual({ top: -8, height: 40 })
    expect(connector("mid", 32, 10)).toEqual({ top: 0, height: 32 })
    expect(connector("last", 48, 10)).toEqual({ top: 0, height: 10 })
    expect(connector("only", 28, 8)).toEqual({ top: -8, height: 16 })
  })

  test("row heights follow the density", () => {
    expect([rowHeight("compact", 1), rowHeight("default", 1), rowHeight("comfortable", 1)]).toEqual([28, 32, 36])
    expect([rowHeight("compact", 2), rowHeight("default", 2), rowHeight("comfortable", 2)]).toEqual([44, 48, 56])
  })

  test("accessible name and tooltip", () => {
    const rows = listRows(vector, { now: NOW, view }).rows
    const packaging = rows.find((row) => row.id === "packaging")!
    const installer = rows.find((row) => row.id === "installer")!
    expect(rowLabel(packaging, "Failed", "unread")).toBe("packaging, Failed: Checks failed · 3")
    expect(rowLabel(installer, "Done", "unread")).toBe("installer, Done, unread")
    expect(rowTip(packaging, "Failed")).toBe("packaging · Failed · Checks failed · 3 · 2h")
  })

  test("the session a path shows", () => {
    expect(sessionInPath("/L1VzZXJz/session/ses_warn")).toBe("ses_warn")
    expect(sessionInPath("/L1VzZXJz/session")).toBeUndefined()
    // An isolated agent's page names the session it works for, or its record does.
    const records = [{ id: "ws_a", parentSessionId: "ses_a" }, { id: "ws_b" }]
    const at = (pathname: string, search = "") => sessionOfAgent({ pathname, search }, records)
    expect(at("/parallel-workspaces/ws_a", "?project=%2Fx&parentSession=ses_of_address")).toBe("ses_of_address")
    expect(at("/place/agent-dashboard/ws_a")).toBe("ses_a")
    expect(at("/place/agent-dashboard/ws_b")).toBeUndefined()
    expect(at("/place/agent-dashboard", "?parentSession=ses_a")).toBeUndefined()
  })
})
