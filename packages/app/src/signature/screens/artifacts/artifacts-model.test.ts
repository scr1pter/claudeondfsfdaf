import { describe, expect, test } from "bun:test"
import type { Artifact } from "@vectordevai/schema/artifact"
import type { Message, Part } from "@vectordevai/sdk/v2/client"
import {
  extension,
  fileName,
  groupItems,
  matches,
  mergeSession,
  partRows,
  sortItems,
  step,
  timeLabel,
  isPlainSvg,
  titleOf,
  undone,
  undoneSince,
} from "./artifacts-model"

const file = (path: string, over: Partial<Artifact.Info> = {}): Artifact.Info => ({
  id: `file:ses_1:${path}`,
  kind: "document",
  title: path,
  detail: path,
  sessionID: "ses_1",
  messageID: "msg_1",
  partID: "prt_1",
  created: 1,
  updated: 1,
  source: { type: "file", path },
  ...over,
})

describe("partRows", () => {
  const message = (id: string) => ({ id }) as Message
  const tool = (id: string, end: number, state: Record<string, unknown> = {}) =>
    ({
      id,
      messageID: "m",
      sessionID: "s",
      type: "tool",
      tool: "write",
      state: { status: "completed", input: {}, metadata: {}, title: "t", time: { start: 0, end }, ...state },
    }) as unknown as Part

  test("keeps completed tool calls only, in time order", () => {
    const parts: Record<string, Part[]> = {
      a: [
        tool("late", 9),
        { id: "x", type: "text", text: "hi" } as unknown as Part,
        tool("run", 1, { status: "running" }),
      ],
      b: [tool("early", 3)],
    }
    expect(partRows([message("a"), message("b")], (id) => parts[id] ?? []).map((row) => row.id)).toEqual([
      "early",
      "late",
    ])
  })

  test("says whether a picture came with it, and never carries the picture", () => {
    const shot = tool("shot", 1, { attachments: [{ mime: "image/png", url: "data:image/png;base64,AAAA" }] })
    const text = tool("text", 2, { attachments: [{ mime: "text/plain", url: "data:," }] })
    const rows = partRows([message("a")], () => [shot, text])
    expect(rows.map((row) => row.image)).toEqual([true, false])
    expect(JSON.stringify(rows)).not.toContain("AAAA")
  })
})

describe("mergeSession", () => {
  const listed = file("notes.md", { source: { type: "file", path: "notes.md", exists: true, size: 12 } })

  test("a live item takes the engine's word on whether the file is there", () => {
    expect(mergeSession([file("notes.md")], [listed], () => true)).toEqual([listed])
  })

  test("but not from before the file was last written", () => {
    const live = file("notes.md", { updated: 5 })
    expect(mergeSession([live], [listed], () => true)).toEqual([live])
  })

  test("what only the engine lists stays, a helper's file too, unless its own message is loaded", () => {
    const older = file("older.md", { messageID: "msg_0" })
    expect(mergeSession([file("notes.md")], [older], (id) => id === "msg_1").map((item) => item.id)).toEqual([
      "file:ses_1:notes.md",
      "file:ses_1:older.md",
    ])
    expect(mergeSession([file("notes.md")], [older], () => true).map((item) => item.id)).toEqual([
      "file:ses_1:notes.md",
    ])
  })
})

test("a session's rows go by kind, then by the time they were made", () => {
  const items = [
    file("report", { kind: "report" }),
    file("b.md", { created: 2 }),
    file("a.md", { created: 1 }),
    file("shot", { kind: "screenshot" }),
    file("page", { kind: "page", created: 9 }),
    file("flow", { kind: "diagram" }),
  ]
  expect(sortItems(items).map((item) => item.title)).toEqual(["page", "shot", "flow", "a.md", "b.md", "report"])
})

test("sessions go by their newest artifact, and take its time", () => {
  const groups = groupItems(
    [
      file("a", { sessionID: "old", updated: 5 }),
      file("b", { sessionID: "new", updated: 2 }),
      file("c", { sessionID: "new", updated: 9 }),
    ],
    (id) => `Session ${id}`,
  )
  expect(groups.map((group) => [group.session.title, group.updated, group.items.length])).toEqual([
    ["Session new", 9, 2],
    ["Session old", 5, 1],
  ])
})

test("the filter reads the shown title, the file name, the detail and the session, and the type", () => {
  const item = file("docs/tablet-notes.md", { detail: "docs/tablet-notes.md" })
  const hit = (text: string, type: "all" | "page" | "document" = "all") =>
    matches(item, "Tablet check", "Codium FAQ", { type, text })
  expect(hit("  TABLET check ")).toBe(true)
  expect(hit("notes.md")).toBe(true)
  expect(hit("codium")).toBe(true)
  expect(hit("nothing")).toBe(false)
  expect(hit("", "document")).toBe(true)
  expect(hit("tablet", "page")).toBe(false)
})

test("times: the clock today, then Yesterday, the day, and the year when it is another one", () => {
  const now = new Date(2026, 11, 23, 12, 0).getTime()
  const label = (...date: [number, number, number, number, number]) =>
    timeLabel(new Date(...date).getTime(), now, "en-US", "Yesterday")
  expect(label(2026, 11, 23, 0, 5)).toBe("00:05")
  expect(label(2026, 11, 23, 14, 30)).toBe("14:30")
  expect(label(2026, 11, 22, 23, 59)).toBe("Yesterday")
  expect(label(2026, 11, 3, 9, 0)).toBe("Dec 3")
  expect(label(2025, 11, 3, 9, 0)).toBe("Dec 3, 2025")
})

test("a download keeps the file's name, or gets one from the title that is safe as a file name", () => {
  expect(fileName(file("docs/notes.md"), "Another title")).toBe("notes.md")
  const shot = file("x", { kind: "screenshot", source: { type: "part" } })
  expect(fileName(shot, "../../etc: Before & after")).toBe("etc-before-after.png")
  expect(fileName(shot, "///")).toBe("screenshot.png")
  expect(extension("a.b/README")).toBe("")
  expect(extension("a/B.SVG")).toBe("svg")
})

test("the pager wraps at both ends", () => {
  expect([step(0, 3, -1), step(2, 3, 1), step(0, 3, 1), step(-1, 3, 1), step(0, 0, 1)]).toEqual([2, 0, 1, 1, 0])
})

test("titles come from a document's first heading or a page's title element", () => {
  expect(titleOf("document", "intro\n\n## The **plan** ##\n# Later")).toBe("The plan")
  expect(titleOf("document", "no heading\n#not one")).toBeUndefined()
  expect(titleOf("page", "<title> Plan cards </title><h1>x</h1>")).toBe("Plan cards")
  expect(titleOf("page", "<h1>x</h1>")).toBeUndefined()
  expect(titleOf("diagram", "# x")).toBeUndefined()
  expect(titleOf("document", "# C#")).toBe("C#")
})

test("a hostile heading takes no time", () => {
  const started = performance.now()
  expect(titleOf("document", `# a${" ".repeat(200_000)}b`)).toBe("a")
  expect(performance.now() - started).toBeLessThan(200)
})

test("only a diagram that cannot repeat its parts is drawn in the app's own window", () => {
  expect(isPlainSvg('<?xml version="1.0"?><svg><!-- a --><g><path d="M0 0"/></g><text>a</text></svg>')).toBe(true)
  expect(isPlainSvg('<svg><g id="a"/><use href="#a"/></svg>')).toBe(false)
  expect(isPlainSvg('<svg:svg xmlns:svg="x"><svg:use/></svg:svg>')).toBe(false)
  expect(isPlainSvg('<!DOCTYPE svg [<!ENTITY a "b">]><svg>&a;</svg>')).toBe(false)
  expect(isPlainSvg("<svg><marker/></svg>")).toBe(false)
  expect(isPlainSvg("<svg><foreignObject/></svg>")).toBe(false)
})

test("nor one that reaches the same through CSS, attributes, escapes or sheer number", () => {
  const svg = (inside: string, attributes = "") => `<svg ${attributes}>${inside}</svg>`
  expect(isPlainSvg(svg('<rect fill="url(#fade)"/><text>Q&amp;A</text>'))).toBe(true)
  for (const hostile of [
    svg("<style>g{filter:blur(90px)}</style><g/>"),
    svg('<g style="background:url(data:image/svg+xml;base64,AA)"/>'),
    svg('<g STYLE="x"/>'),
    svg("<g/>", 'mask="url(#a)"'),
    svg('<rect fill="url(data:image/svg+xml,x)"/>'),
    svg('<rect fil&#x6c;="x"/>'),
    svg('<path stroke-dasharray=".01"/>'),
    `<?xml-stylesheet href="data:text/css,g{}"?>${svg("<g/>")}`,
    svg("<g>".repeat(30) + "</g>".repeat(30)),
    svg("<rect/>".repeat(5_000)),
    svg(" ".repeat(200_000)),
  ])
    expect(isPlainSvg(hostile)).toBe(false)
})

test("a page's title is found without parsing the page", () => {
  const started = performance.now()
  expect(titleOf("page", `<title>Q&amp;A</title>${"<b></p>".repeat(50_000)}`)).toBe("Q&A")
  expect(titleOf("page", "<a><b>".repeat(50_000))).toBeUndefined()
  expect(titleOf("page", "<title ".repeat(50_000))).toBeUndefined()
  expect(performance.now() - started).toBeLessThan(200)
})

test("an undo takes its message and everything after it, or part of the message", () => {
  const row = (messageID: string, id: string) =>
    ({ id, messageID, sessionID: "s", tool: "write", input: {}, metadata: {}, title: "", at: 1, image: false }) as const
  const rows = [row("m1", "p1"), row("m2", "p2"), row("m2", "p3"), row("m3", "p4")]
  const left = (revert?: { messageID: string; partID?: string }) =>
    rows.filter((item) => !undone(item, revert)).map((item) => item.id)
  expect(left()).toEqual(["p1", "p2", "p3", "p4"])
  expect(left({ messageID: "m2" })).toEqual(["p1"])
  expect(left({ messageID: "m2", partID: "p3" })).toEqual(["p1", "p2"])
})

// By time: the message that started it is the parent conversation's, and two conversations' IDs say nothing together.
test("a helper's work since its last start goes with the call that started it", () => {
  const call = (id: string, messageID: string) => ({ id, messageID, type: "tool", callID: `call-${id}` }) as Part
  const helper = (parentID: string, parentMessageID: string, callID: string, startedAt: number) => ({
    parentID,
    metadata: { subagent: { parentMessageID, callID, startedAt } },
  })
  const parts: Record<string, Part[]> = { m2: [call("p1", "m2"), call("p2", "m2")], m5: [call("p5", "m5")] }
  const since = (
    id: string,
    revert?: { messageID: string; partID?: string },
    messages: Record<string, string[]> = { root: ["m1", "m2"], late: ["m4", "m5"] },
  ) => {
    const sessions: Record<string, ReturnType<Parameters<typeof undoneSince>[1]["session"]>> = {
      root: { parentID: "elsewhere", revert },
      early: helper("root", "m2", "call-p1", 21),
      late: helper("root", "m2", "call-p2", 22),
      below: helper("late", "m5", "call-p5", 50),
      plain: { parentID: "root" },
    }
    return undoneSince(id, {
      root: "root",
      session: (key) => sessions[key],
      messages: (key) => (messages[key] ?? []).map((message) => ({ id: message })),
      parts: (messageID) => parts[messageID] ?? [],
    })
  }
  const each = (...input: [Parameters<typeof since>[1]?, Parameters<typeof since>[2]?]) =>
    ["root", "early", "late", "below", "plain"].map((id) => since(id, ...input))
  expect(each()).toEqual([undefined, undefined, undefined, undefined, undefined])
  expect(each({ messageID: "m3" })).toEqual([undefined, undefined, undefined, undefined, undefined])
  expect(each({ messageID: "m1" })).toEqual([undefined, 21, 22, 50, undefined])
  expect(each({ messageID: "m2", partID: "p2" })).toEqual([undefined, undefined, 22, 50, undefined])
  // Removed by the next prompt, or not loaded yet.
  expect(each(undefined, { root: ["m1", "m9"] })).toEqual([undefined, 21, 22, 50, undefined])
  expect(each(undefined, { root: ["m3", "m9"] })).toEqual([undefined, undefined, undefined, undefined, undefined])
  parts.m2 = [call("p1", "m2")]
  expect(each()).toEqual([undefined, undefined, 22, 50, undefined])
})
