import { describe, expect, test } from "bun:test"
import { Artifact } from "@vectordevai/schema/artifact"
import { SessionArtifacts } from "@vectordevai/core/session/artifacts"
import { Schema } from "effect"

const root = "/work/app"
const ids = (() => {
  const state = { next: 0 }
  return () => `prt_${++state.next}`
})()

function row(tool: string, input: Partial<SessionArtifacts.PartRow>): SessionArtifacts.PartRow {
  const id = input.id ?? ids()
  return { id, messageID: `msg_${id}`, sessionID: "ses_a", tool, input: {}, metadata: {}, title: "", at: 1, image: false, ...input }
}
const write = (filepath: unknown, exists: unknown = false, extra: Partial<SessionArtifacts.PartRow> = {}) =>
  row("write", { metadata: { filepath, exists }, ...extra })
const edit = (file: unknown, extra: Partial<SessionArtifacts.PartRow> = {}) =>
  row("edit", { metadata: { filediff: { file } }, ...extra })
const patch = (files: unknown, extra: Partial<SessionArtifacts.PartRow> = {}) =>
  row("apply_patch", { metadata: { files }, ...extra })
const shot = (url: unknown, extra: Partial<SessionArtifacts.PartRow> = {}) =>
  row("browser", { input: { action: "screenshot" }, metadata: { url }, title: "screenshot — Plans", image: true, ...extra })
const report = (metadata: Record<string, unknown>, extra: Partial<SessionArtifacts.PartRow> = {}) =>
  row("research_report", { metadata, title: "What people ask", ...extra })
const collect = (rows: SessionArtifacts.PartRow[], parent?: Record<string, string>) =>
  SessionArtifacts.collect(rows, { root, parent })
const brief = (items: Artifact.Info[]) => items.map((item) => [item.kind, item.id])

describe("what counts", () => {
  test.each([
    ["index.html", "page"],
    ["old.HTM", "page"],
    ["notes.md", "document"],
    ["notes.txt", "document"],
    ["notes.pdf", "document"],
    ["map.svg", "diagram"],
    ["map.mmd", "diagram"],
    ["map.mermaid", "diagram"],
    ["map.dot", "diagram"],
    ["a.png", "screenshot"],
    ["a.jpg", "screenshot"],
    ["a.jpeg", "screenshot"],
    ["a.webp", "screenshot"],
    ["a.gif", "screenshot"],
  ])("a created %s is a %s", (name, kind) => {
    expect(brief(collect([write(`${root}/out/${name}`)]))).toEqual([[kind as Artifact.Kind, `file:ses_a:out/${name}`]])
    expect(brief(collect([patch([{ filePath: `${root}/${name}`, type: "add" }])]))).toEqual([
      [kind as Artifact.Kind, `file:ses_a:${name}`],
    ])
  })

  test("code, edited, read and overwritten files do not count", () => {
    expect(
      collect([
        write(`${root}/src/a.ts`),
        write(`${root}/Makefile`),
        write(`${root}/README.md`, true),
        edit(`${root}/README.md`),
        patch([{ filePath: `${root}/docs/a.md`, type: "update" }]),
        row("read", { metadata: { filepath: `${root}/a.md`, exists: false } }),
        row("bash", { metadata: { filepath: `${root}/a.md`, exists: false } }),
      ]),
    ).toEqual([])
  })

  test("Vector's own files, packages and paths outside the project do not count", () => {
    expect(
      collect([
        write(`${root}/.vector/plans/1.md`),
        write(`${root}/web/.vector/a.html`),
        write(`${root}/web/node_modules/x/a.md`),
        write("/work/other/a.md"),
        write("/work/app-two/a.md"),
        write(`${root}/../other/a.md`),
        write("../a.md"),
        write(root),
      ]),
    ).toEqual([])
  })

  test("a local page and its screenshot both count, an outside page only as a screenshot", () => {
    const items = collect([
      shot("http://localhost:4321/codium?token=secret#top", { id: "one", at: 5 }),
      shot("https://example.com/x?key=secret", { id: "two", at: 6 }),
    ])
    expect(items.map((item) => item.id).toSorted()).toEqual([
      "page:ses_a:http://localhost:4321/codium",
      "shot:one",
      "shot:two",
    ])
    expect(JSON.stringify(items)).not.toContain("secret")
    expect(items.find((item) => item.kind === "page")).toMatchObject({
      title: "Plans",
      detail: "localhost:4321/codium",
      source: { type: "url", url: "http://localhost:4321/codium", shotPartID: "one" },
    })
  })

  test("user names and other schemes never leave an address", () => {
    const items = collect([shot("http://me:pass@localhost:1/", { id: "a" }), shot("file:///etc/passwd", { id: "b" })])
    expect(JSON.stringify(items)).not.toContain("pass")
    expect(items.map((item) => item.id).toSorted()).toEqual(["page:ses_a:http://localhost:1/", "shot:a", "shot:b"])
  })

  test("browser actions without a picture and computer use never count", () => {
    expect(
      collect([
        row("browser", { input: { action: "click" }, metadata: { url: "http://localhost" }, image: true }),
        shot("http://localhost", { image: false }),
        row("computer", { input: { action: "screenshot" }, image: true }),
      ]),
    ).toEqual([])
  })

  test("a report counts once it is saved", () => {
    expect(collect([report({ runID: "r1", refused: true }), report({}), report({ runID: "r1" })])).toEqual([])
    expect(collect([report({ runID: "r1", version: 1 })])[0]).toMatchObject({
      id: "report:r1",
      kind: "report",
      title: "What people ask",
      source: { type: "report", runID: "r1", version: 1 },
    })
  })
})

describe("what later calls change", () => {
  test("a file the edit tool created counts, and one it changed does not", () => {
    const items = SessionArtifacts.collect(
      [
        row("edit", { metadata: { filediff: { file: `${root}/new.md` }, exists: false }, at: 1 }),
        row("edit", { metadata: { filediff: { file: `${root}/old.md` }, exists: true }, at: 2 }),
        edit(`${root}/new.md`, { at: 3 }),
      ],
      { root },
    )
    expect(items.map((item) => [item.title, item.created, item.updated])).toEqual([["new.md", 1, 3]])
  })

  test("a rewrite, an edit and a patch keep one row and make it newer", () => {
    const items = collect([
      write(`${root}/a.md`, false, { at: 1 }),
      write(`${root}/a.md`, true, { at: 2 }),
      edit(`${root}/a.md`, { at: 3 }),
      patch([{ filePath: `${root}/a.md`, type: "update" }], { id: "last", at: 4 }),
    ])
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ created: 1, updated: 4, partID: "last", messageID: "msg_last" })
  })

  test("a move carries the row to the new path and type", () => {
    expect(
      collect([
        write(`${root}/a.md`, false, { at: 1 }),
        patch([{ filePath: `${root}/a.md`, movePath: `${root}/b/c.html`, type: "move" }], { at: 2 }),
      ]),
    ).toMatchObject([{ id: "file:ses_a:b/c.html", kind: "page", created: 1, updated: 2 }])
    // Created under another type first, then moved.
    expect(
      brief(
        collect([
          write(`${root}/a.tmp`),
          patch([{ filePath: `${root}/a.tmp`, movePath: `${root}/a.md`, type: "move" }]),
        ]),
      ),
    ).toEqual([["document", "file:ses_a:a.md"]])
    // A file the session did not create, or one that leaves the project.
    expect(collect([patch([{ filePath: `${root}/x.md`, movePath: `${root}/y.md`, type: "move" }])])).toEqual([])
    expect(
      collect([write(`${root}/a.md`), patch([{ filePath: `${root}/a.md`, movePath: "/tmp/a.md", type: "move" }])]),
    ).toEqual([])
  })

  test("a delete removes the row and a new write brings it back", () => {
    const gone = [write(`${root}/a.md`, false, { at: 1 }), patch([{ filePath: `${root}/a.md`, type: "delete" }])]
    expect(collect(gone)).toEqual([])
    expect(collect([...gone, write(`${root}/a.md`, false, { at: 9 })])).toMatchObject([{ created: 9 }])
  })

  test("the newest screenshot of a page and the highest version of a report win", () => {
    const items = collect([
      shot("http://localhost:1/", { id: "one", at: 1 }),
      shot("http://localhost:1/?again", { id: "two", at: 2 }),
      report({ runID: "r", version: 2 }, { at: 3, title: "Two" }),
      report({ runID: "r", version: 1 }, { at: 4, title: "One" }),
    ])
    expect(items.filter((item) => item.kind === "page")).toMatchObject([
      { created: 1, updated: 2, source: { shotPartID: "two" } },
    ])
    expect(items.filter((item) => item.kind === "report")).toMatchObject([{ title: "Two", source: { version: 2 } }])
  })
})

describe("sessions", () => {
  test("a helper's files count under its parent, its screenshots do not", () => {
    const rows = [
      write(`${root}/a.md`, false, { sessionID: "ses_child" }),
      shot("http://localhost:1/", { sessionID: "ses_child" }),
      edit(`${root}/a.md`, { at: 7 }),
    ]
    expect(collect(rows, { ses_child: "ses_a" })).toMatchObject([{ id: "file:ses_a:a.md", sessionID: "ses_a", updated: 7 }])
  })

  test("two sessions that create the same path have a row each", () => {
    expect(
      collect([write(`${root}/a.md`), write(`${root}/a.md`, false, { sessionID: "ses_b" })]).map((item) => item.id),
    ).toEqual(["file:ses_a:a.md", "file:ses_b:a.md"])
  })
})

test("Windows paths compare without case and come out with forward slashes", () => {
  expect(
    SessionArtifacts.collect([write("c:\\Work\\App\\docs\\a.md"), write("D:\\Work\\App\\b.md")], { root: "C:\\work\\app" }),
  ).toMatchObject([{ source: { type: "file", path: "docs/a.md" } }])
  // On other systems a backslash is part of the name.
  expect(collect([write(`${root}/a\\b.md`)])).toMatchObject([{ title: "a\\b.md" }])
})

test("malformed rows are skipped", () => {
  expect(
    collect([
      write(undefined),
      write(42),
      write(""),
      write(`${root}/a.md`, "no"),
      write(`${root}/a\0.md`),
      edit(null),
      row("edit", { metadata: { filediff: null } }),
      patch(null),
      patch("x"),
      patch([null, 1, {}, { type: "add" }, { type: "move", filePath: `${root}/a.md` }]),
      report({ runID: 1, version: 1 }),
      report({ runID: "r", version: "1" }),
      report({ runID: "r", version: 1.5 }),
      row("toString", {}),
    ]),
  ).toEqual([])
  expect(collect([shot("not a url", { id: "x" })])).toMatchObject([{ id: "shot:x", source: { type: "part" } }])
})

test("ids are the same after a reload, and every row fits the schema", () => {
  const rows = [
    write(`${root}/a.md`),
    shot("http://localhost:1/a"),
    report({ runID: "r", version: 1 }),
    patch([{ filePath: `${root}/b.svg`, type: "add" }]),
  ]
  const items = collect(rows)
  expect(collect(structuredClone(rows))).toEqual(items)
  expect(items).toHaveLength(5)
  expect(Schema.decodeUnknownSync(Schema.Array(Artifact.Info))(JSON.parse(JSON.stringify(items)))).toEqual(items)
})
