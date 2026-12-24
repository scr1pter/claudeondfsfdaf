import { describe, expect, test } from "bun:test"
import type { Part, ToolPart } from "@vectordevai/sdk/v2/client"
import type { Research } from "@vectordevai/schema/research"
import {
  elapsed,
  planNote,
  reportBody,
  reportHead,
  reportSummary,
  researchTasks,
  researcherLanes,
  runGroups,
  runMeta,
  runStatus,
  runTitle,
  searchTitles,
  sourceRows,
  uncited,
  type LaneSession,
} from "./research-view"

const part = (id: string, tool: string, state: Record<string, unknown>) =>
  ({
    id,
    messageID: "msg",
    sessionID: "ses",
    type: "tool",
    callID: `call_${id}`,
    tool,
    state: { input: {}, metadata: {}, title: "", output: "", time: { start: 1, end: 2 }, ...state },
  }) as unknown as ToolPart

const researcher = (id: string, metadata: Record<string, unknown>, status = "running") =>
  part(id, "task", {
    status,
    input: { subagent_type: "researcher", description: `Brief ${id}`, prompt: `Research this: Question ${id}?` },
    metadata,
  })

const child = (parts: ToolPart[], over: Partial<LaneSession> = {}): LaneSession => ({
  parts,
  working: true,
  aborted: false,
  finished: false,
  ...over,
})
const read = (id: string, source: string, url = "https://www.github.com/a") =>
  part(id, "research_read", { status: "completed", metadata: { source, url } })

const source = (id: string, over: Partial<Research.Source> = {}): Research.Source => ({
  id,
  url: `https://example.com/${id}`,
  canonical_url: `https://example.com/${id}`,
  title: `Title ${id}`,
  site: "example.com",
  status: "read",
  ...over,
})
const note = (id: string, of: string, over: Partial<Research.Note> = {}): Research.Note => ({
  id,
  subquestion: "1",
  claim: `Claim ${id}`,
  source: of,
  quote: "Quote",
  stance: "supports",
  support: true,
  created_at: 1,
  ...over,
})

describe("researcher lanes", () => {
  test("one researcher reads the page its session is on and counts each source once", () => {
    const tasks = researchTasks(researcher("a", { sessionId: "ses_a" }), ["Question a?"])
    const lanes = researcherLanes(tasks, () => child([read("1", "S1"), read("2", "S1"), read("3", "S2")]))
    expect(lanes).toEqual([
      {
        key: "a:0",
        session: "ses_a",
        name: "Researcher 1",
        state: "reading",
        host: "github.com",
        subquestion: "Question a?",
        sources: 2,
      },
    ])
  })

  test("three researchers from one batch are numbered in launch order, and other agents are left out", () => {
    const batch = part("b", "task", {
      status: "running",
      input: {
        tasks: [
          { subagent_type: "researcher", description: "First" },
          { subagent_type: "explore", description: "Files" },
          { subagent_type: "researcher", description: "Second" },
          { subagent_type: "researcher", description: "Third" },
          { subagent_type: "research-judge", description: "Check" },
        ],
      },
      metadata: {
        taskBatch: 1,
        tasks: [
          { index: 3, status: "queued" },
          { index: 0, sessionId: "ses_1", status: "running" },
          { index: 2, sessionId: "ses_2", status: "completed" },
        ],
      },
    })
    const tasks = researchTasks(batch)
    expect(tasks.map((task) => task.kind)).toEqual(["researcher", "researcher", "researcher", "judge"])
    const lanes = researcherLanes(tasks, () => child([], { working: false }))
    expect(lanes.map((lane) => [lane.name, lane.subquestion, lane.state])).toEqual([
      ["Researcher 1", "First", "searching"],
      ["Researcher 2", "Second", "done"],
      ["Researcher 3", "Third", "queued"],
    ])
  })

  test("a stopped researcher keeps its number and its count, and shows no site", () => {
    const tasks = [
      ...researchTasks(researcher("a", { sessionId: "ses_a" })),
      ...researchTasks(researcher("b", { sessionId: "ses_b" })),
    ]
    const lanes = researcherLanes(tasks, (id) =>
      id === "ses_a" ? child([read("1", "S1")], { working: false, aborted: true }) : child([]),
    )
    expect(lanes.map((lane) => [lane.name, lane.state, lane.host, lane.sources])).toEqual([
      ["Researcher 1", "stopped", undefined, 1],
      ["Researcher 2", "searching", undefined, 0],
    ])
  })

  test("a background researcher whose call is over still works while its session does", () => {
    const tasks = researchTasks(researcher("a", { sessionId: "ses_a", background: true }, "completed"))
    expect(researcherLanes(tasks, () => child([]))[0]?.state).toBe("searching")
  })

  test("a search after a page means it is searching again", () => {
    const tasks = researchTasks(researcher("a", { sessionId: "ses_a" }))
    const parts = [read("1", "S1"), part("2", "research_search", { status: "running" })]
    expect(researcherLanes(tasks, () => child(parts))[0]?.state).toBe("searching")
  })

  test("a call that is no researcher gives nothing", () => {
    expect(researchTasks(part("x", "task", { status: "running", input: { subagent_type: "explore" } }))).toEqual([])
    expect(researchTasks(read("1", "S1"))).toEqual([])
    expect(researchTasks(undefined)).toEqual([])
  })
})

describe("the runs of a session", () => {
  const plan = (id: string, runID: string, over: Record<string, unknown> = {}) =>
    part(id, "research_plan", {
      status: "completed",
      metadata: { runID, approved: true, answer: "start", plan: { subquestions: ["Question a?"] }, ...over },
    })
  const report = (id: string, metadata: Record<string, unknown>) =>
    part(id, "research_report", { status: "completed", metadata })
  const planOf = (metadata: Record<string, unknown>) => metadata.plan as Research.Plan
  const groups = (parts: ToolPart[]) => runGroups([{ parts }], planOf)

  test("a task belongs to the plan before it, and only work before a report is summed up by it", () => {
    const found = groups([
      researcher("early", {}),
      plan("p1", "run_1"),
      researcher("a", {}),
      plan("p1b", "run_1", { answer: "status" }),
      report("r1", { runID: "run_1", version: 1 }),
      researcher("c", {}),
      plan("p2", "run_2"),
      researcher("b", {}),
    ])
    expect(
      found.map((group) => [group.runID, group.reported, group.tasks.map((task) => [task.partID, task.covered])]),
    ).toEqual([
      ["run_1", true, [["a", true], ["c", false]]],
      ["run_2", false, [["b", false]]],
    ])
    expect(found[0]?.tasks[0]?.subquestion).toBe("Question a?")
  })

  test("the same question planned again goes on in its run with the new plan", () => {
    const again = plan("p2", "run_1", { plan: { subquestions: ["Question b?"] } })
    const found = groups([plan("p1", "run_1"), researcher("a", {}), again, researcher("b", {})])
    expect(found.map((group) => [group.runID, group.planID])).toEqual([["run_1", "p1"]])
    expect(found[0]?.tasks.map((task) => task.subquestion)).toEqual(["Question a?", "Question b?"])
  })

  test("a run planned again after its report is not done", () => {
    const again = plan("p2", "run_1")
    const found = groups([plan("p1", "run_1"), report("r", { runID: "run_1", version: 1 }), again])
    expect([found.length, found[0]?.reported, found[0]?.end]).toEqual([1, false, undefined])
  })

  test("a report that was refused or not saved is no report", () => {
    expect(groups([plan("p", "run_1"), report("r", { runID: "run_1", refused: true })])[0]?.reported).toBe(false)
    expect(groups([plan("p", "run_1"), report("r", {})])[0]?.reported).toBe(false)
    expect(groups([plan("p", "run_1"), report("r", { runID: "run_1", version: 1 })])[0]?.reported).toBe(true)
  })

  test("a stopped turn halts what every step of it started, and going on leaves new work alone", () => {
    const stopped = [
      { parts: [plan("p", "run_1"), researcher("a", {})], turn: "u1" },
      { parts: [researcher("b", {})], turn: "u1", ending: "stopped" as const },
    ]
    const [before] = runGroups(stopped, planOf)
    expect([before?.ending, before?.tasks.map((task) => task.halted)]).toEqual(["stopped", [true, true]])
    const [after] = runGroups([...stopped, { parts: [researcher("c", {})], turn: "u2" }], planOf)
    expect([after?.ending, after?.tasks.map((task) => task.halted)]).toEqual([undefined, [true, true, false]])
  })

  const says = (id: string, over: Record<string, unknown> = {}) =>
    ({ id, messageID: "msg", sessionID: "ses", type: "text", text: "Words", ...over }) as unknown as Part
  const user = (turn: string, ...parts: Part[]) => ({ parts, turn, sent: true })
  const step = (turn: string, ...parts: Part[]) => ({ parts, turn })
  const lead = [user("u1", says("q")), step("u1", plan("p", "run_1"), researcher("a", { sessionId: "ses_a" }))]
  const current = (...after: Parameters<typeof runGroups>[0][number][]) =>
    runGroups([...lead, ...after], planOf)[0]?.current

  test("a run is at work in its own turn, not while another question is answered", () => {
    expect(current()).toBe(true)
    expect(current(step("u1", says("done")))).toBe(true)
    expect(current(step("u1", says("done")), user("u2", says("2+2")))).toBe(false)
    expect(current(step("u1", says("done")), user("u2", says("2+2")), step("u2", says("4")))).toBe(false)
    expect(current({ ...step("u1", researcher("b", {})), ending: "stopped" }, user("u2", says("2+2")))).toBe(false)
    // Going on with it makes the new turn its own.
    expect(current(step("u1", says("done")), user("u2", says("go on")), step("u2", researcher("b", {})))).toBe(true)
  })

  test("a run goes on in the turn its researchers' return starts, and in one that only carries on", () => {
    const over = step("u1", says("I wait"))
    const back = user("u3", says("note", { synthetic: true, metadata: { taskNotification: { taskID: "ses_a" } } }))
    const other = user("u3", says("note", { synthetic: true, metadata: { shellNotification: { shellID: "sh_1" } } }))
    expect(current(over, back, step("u3", says("so")))).toBe(true)
    // Another question was asked while they worked.
    expect(current(over, user("u2", says("2+2")), step("u2", says("4")), back)).toBe(true)
    expect(current(over, user("u2", says("2+2")), step("u2", says("4")), other)).toBe(false)
    // Written while the lead was still at work, or by the engine itself after it had made room.
    expect(current(user("u2", says("look at refunds too")), step("u2", says("yes")))).toBe(true)
    const room = user("u2", { ...says("c"), type: "compaction", auto: true } as Part)
    const on = user("u3", says("continue", { synthetic: true, metadata: { compaction_continue: true } }))
    expect(current(over, room, step("u2", says("summary")), on, step("u3", says("so")))).toBe(true)
    // A note that waited for the next question leaves that question its own.
    const stopped = { ...step("u1", researcher("b", {})), ending: "stopped" as const }
    expect(current(stopped, back, user("u4", says("2+2")))).toBe(false)
  })

  test("a plan that was not approved starts no run", () => {
    expect(groups([plan("p", "run_1", { approved: false, answer: "cancel" })])).toEqual([])
  })

  test("the store's running run is only running while something works", () => {
    const [group] = groups([plan("p", "run_1")])
    const at = (over: Partial<Parameters<typeof runStatus>[0]>) =>
      runStatus({ saved: "running", group, working: false, live: 0, settled: true, ...over })
    expect(at({ working: true })).toBe("running")
    expect(at({})).toBe("failed")
    // Its researchers may just have come back, or no status has been read yet.
    expect(at({ settled: false })).toBe("running")
    expect(at({ settled: false, group: { ...group!, ending: "stopped" } })).toBe("stopped")
    expect(at({ group: { ...group!, ending: "stopped" } })).toBe("stopped")
    expect(at({ group: { ...group!, reported: true } })).toBe("done")
    expect(at({ saved: "done", live: 1 })).toBe("running")
    expect(at({ saved: "done" })).toBe("done")
    expect(at({ group: undefined })).toBe("running")
  })
})

describe("a researcher whose turn is over", () => {
  const state = (task: Record<string, unknown>, own: Partial<LaneSession>) =>
    researcherLanes(
      researchTasks(researcher("a", { sessionId: "ses_a" })).map((item) => ({ ...item, ...task })),
      () => child([], { working: false, ...own }),
    )[0]?.state

  test("is halted with its run unless it was done or works again", () => {
    expect(state({ halted: true }, { aborted: true })).toBe("halted")
    expect(state({ halted: true, status: "done" }, { finished: true })).toBe("done")
    expect(state({ halted: true }, { aborted: true, working: true })).toBe("searching")
  })

  test("is done when its background session came to its end", () => {
    expect(state({}, { finished: true })).toBe("done")
    expect(state({}, { aborted: true })).toBe("stopped")
  })
})

describe("source rows", () => {
  test("keep the store's numbers, count notes and say why a source was skipped", () => {
    const rows = sourceRows({
      sources: [source("S1"), source("S4", { status: "robots" }), source("S5", { title: "" })],
      notes: [note("N1", "S1"), note("N2", "S1"), note("N3", "S5")],
      pending: [],
      stopped: false,
    })
    expect(rows.map((row) => [row.number, row.title, row.meta])).toEqual([
      [1, "Title S1", "read · 2 notes"],
      [4, "Title S4", "blocked by robots.txt"],
      [5, "example.com", "read · 1 note"],
    ])
  })

  test("a page being read comes last without a number, titled by the search that found it", () => {
    const found = part("s", "research_search", {
      status: "completed",
      metadata: { results: [{ url: "https://a.org/x", title: "Plan limits" }, { url: 3 }] },
    })
    const input = {
      sources: [source("S1")],
      notes: [],
      pending: ["https://a.org/x", "https://www.b.org/y"],
      titles: searchTitles([found]),
    }
    const reading = sourceRows({ ...input, stopped: false }).slice(1)
    expect(reading.map((row) => [row.number, row.title, row.domain, row.meta, row.reading])).toEqual([
      [undefined, "Plan limits", "a.org", "reading", true],
      [undefined, "b.org", "b.org", "reading", true],
    ])
    expect(sourceRows({ ...input, stopped: true }).map((row) => [row.meta, row.reading])).toEqual([
      ["read", false],
      ["stopped", false],
      ["stopped", false],
    ])
  })
})

describe("a run in words", () => {
  const sources = [source("S1"), source("S2", { status: "paywalled" }), source("S3", { status: "failed" })]

  test("names a judge only when one judged the notes", () => {
    const summary = (notes: Research.Note[]) => reportSummary({ lanes: 3, sources, notes })
    expect(summary([note("N1", "S1", { verdict: "supported" })])).toBe(
      "3 researchers read 2 sources · a judge checked the notes",
    )
    expect(summary([note("N1", "S1", { verdict: "not-judged" })])).toBe("3 researchers read 2 sources")
    expect(reportSummary({ lanes: 0, sources: [source("S1")], notes: [] })).toBe("Read 1 source")
  })

  test("says who is left, and never counts a researcher that was not there", () => {
    expect(runTitle({ status: "running", live: 3, lanes: 3 })).toBe("Research run · 3 researchers")
    expect(runTitle({ status: "running", live: 1, lanes: 3 })).toBe("Research run · 1 researcher")
    expect(runTitle({ status: "running", live: 0, lanes: 3 })).toBe("Research run · the lead goes on alone")
    expect(runTitle({ status: "running", live: 0, lanes: 0 })).toBe("Research run")
    expect(runTitle({ status: "stopped", live: 0, lanes: 3 })).toBe("Research run · stopped")
    expect(runTitle({ status: "done", live: 0, lanes: 3 })).toBe("Research run · done")
  })

  test("the line under the question", () => {
    const run = { depth: "deep", scope: "web+brain", status: "done" } as const
    expect(runMeta({ run, lanes: 3, judge: true })).toBe("Deep · Web and brain · done · 3 researchers and a judge")
    expect(runMeta({ run: { ...run, depth: "focused", scope: "web" }, lanes: 0, judge: false })).toBe(
      "Focused · Web only · done",
    )
  })
})

describe("a report's head", () => {
  test("is its title and answer, without citations or escapes", () => {
    expect(reportHead("# Heat \\& pumps\n\nBills fall by a third \\[S1 p.12\\][^N1].\n\n## Savings\n\nText")).toEqual({
      title: "Heat & pumps",
      summary: "Bills fall by a third.",
    })
  })

  test("a report without a title or an answer gives none", () => {
    expect(reportHead("Only an answer.\n\n## Savings")).toEqual({ title: "", summary: "Only an answer." })
    expect(reportHead("# Title\n\n## Savings\n\nText")).toEqual({ title: "Title", summary: "" })
    expect(reportHead("")).toEqual({ title: "", summary: "" })
  })

  test("the body drops the title and the store's table of sources, and keeps every other section", () => {
    const text = "# Title\n\nAnswer\n\n## Savings\n\nText\n\n## Sources\n\n| a | b |\n\n## Method\n\n- Searches: 1"
    expect(reportBody(text)).toEqual({ before: "Answer\n\n## Savings\n\nText", after: "## Method\n\n- Searches: 1" })
    expect(reportBody("Answer\n\n## Sources\n\n| a |")).toEqual({ before: "Answer", after: "" })
    expect(reportBody("Answer\n\n## Data Sources\n\nText").after).toBe("")
  })

  test("how long it took is said once, in its largest unit", () => {
    expect([42_000, 540_000, 3_840_000].map(elapsed)).toEqual(["42s", "9m", "1h 04m"])
  })

  test("the tool call's own answer loses its note marks", () => {
    expect(uncited("Bills fall [N3], mostly in winter [N4, N5].")).toBe("Bills fall, mostly in winter.")
  })
})

test("the note to a plan is read out of what the engine tells the model, quotes and lines included", () => {
  const told = (note: string) =>
    `The user replied to the plan instead of starting it: "${note}". Nothing was searched or read. Revise the plan with research_plan.`
  expect(planNote(told('Skip "arxiv.org".\nAdd prices'))).toBe('Skip "arxiv.org".\nAdd prices')
  expect(planNote("The user cancelled this research. Nothing was searched or read.")).toBeUndefined()
})
