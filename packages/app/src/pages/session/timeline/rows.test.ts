import { describe, expect, mock, test } from "bun:test"
import type { AssistantMessage, Part, UserMessage } from "@vectordevai/sdk/v2"
import type { SessionReview } from "@/features/vectorscope/session-reviews-model"
import { runningToolWords } from "../running-tool"
import { editedFiles, mergeEditedFiles } from "./edited-files"

let Timeline: typeof import("./rows").Timeline

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  // Bun loads Solid's server build, where the router and the tooltips' popper cannot load, and the markdown workers'
  // URLs are Vite imports. The rows use none of them.
  mock.module("../../../../../session-ui/src/components/markdown-shiki.worker.ts?worker&url", () => ({ default: "" }))
  mock.module("../../../../../session-ui/src/components/markdown-trial.worker.ts?worker&url", () => ({ default: "" }))
  mock.module("@solidjs/router", () => ({ useLocation: () => ({ pathname: "" }) }))
  mock.module("@vectordevai/ui/tooltip", () => ({ Tooltip: () => undefined, TooltipKeybind: () => undefined }))
  mock.module("@vectordevai/ui/v2/tooltip-v2", () => ({ TooltipV2: () => undefined }))
  Timeline = (await import("./rows")).Timeline
}

const path = (file: string) => file.replace("/repo/", "")
const text = (id: string, start: number) =>
  ({ id, sessionID: "ses", messageID: "a1", type: "text", text: id, time: { start } }) as Part
const tool = (id: string, name: string, start: number, state: Record<string, unknown> = {}) =>
  ({
    id,
    sessionID: "ses",
    messageID: "a1",
    type: "tool",
    tool: name,
    callID: id,
    state: {
      status: "completed",
      input: {},
      output: "",
      title: "",
      metadata: {},
      time: { start, end: start },
      ...state,
    },
  }) as Extract<Part, { type: "tool" }>
const edit = (id: string, start: number, file: string, additions = 1, deletions = 0) =>
  tool(id, "edit", start, {
    input: { filePath: `/repo/${file}` },
    metadata: { filediff: { file: `/repo/${file}`, additions, deletions, patch: "p" } },
  })
const review = (runID: string, startedAt: number): SessionReview => ({
  runID,
  startedAt,
  state: "done",
  findings: 1,
  issues: [],
  agents: 0,
  working: 0,
  recheck: false,
})

function rows(
  parts: Part[],
  input: { reviews?: SessionReview[]; files?: string[]; busy?: boolean; signature?: boolean } = {},
) {
  const user = {
    id: "u1",
    role: "user",
    time: { created: 0 },
    summary: { diffs: (input.files ?? []).map((file) => ({ file, additions: 1, deletions: 0 })) },
  } as unknown as UserMessage
  const reply = { id: "a1", role: "assistant", parentID: "u1", time: { created: 1 } } as unknown as AssistantMessage
  return Timeline.constructMessageRows(
    user,
    (id) => (id === "a1" ? parts : []),
    [reply],
    0,
    false,
    input.busy ? "busy" : "idle",
    !!input.busy,
    input.signature === false ? undefined : { reviews: input.reviews ?? [], path },
  ).map((row) => {
    if (row._tag === "AssistantPart") return row.group.key
    if (row._tag === "Review") return row.runID
    return row._tag
  })
}

describe("the Signature conversation", () => {
  test("a review stands above the work that began after it, and the last one ends the turn", () => {
    expect(
      rows([text("t1", 10), edit("e1", 30, "a.ts"), text("t2", 40)], { reviews: [review("r1", 20), review("r2", 50)] }),
    ).toEqual(["UserMessage", "part:a1:t1", "r1", "edits:e1", "part:a1:t2", "r2"])
  })

  test("the files under a turn are left out only when one card in it names them all", () => {
    const parts = [edit("e1", 10, "a.ts"), edit("e2", 20, "b.ts"), text("t1", 30)]
    expect(rows(parts, { files: ["a.ts", "b.ts"] })).not.toContain("DiffSummary")
    expect(rows(parts, { files: ["a.ts", "b.ts", "c.ts"] })).toContain("DiffSummary")
    expect(rows(parts, { files: ["a.ts", "b.ts"], signature: false })).toContain("DiffSummary")
  })

  test("the written files are looked through once the turn is over, not while it works", () => {
    const read: string[] = []
    const write = (id: string) =>
      tool(id, "write", 10, {
        input: {
          filePath: `/repo/${id}.ts`,
          get content() {
            read.push(id)
            return "one\n"
          },
        },
        metadata: { exists: false, filepath: `/repo/${id}.ts` },
      })
    const parts = [write("a"), write("b")]
    expect(rows(parts, { files: ["a.ts", "b.ts"], busy: true })).toEqual(["UserMessage", "edits:a", "Thinking"])
    expect(read).toEqual([])
    expect(rows(parts, { files: ["a.ts", "b.ts"] })).toEqual(["UserMessage", "edits:a"])
    expect(read).toEqual(["a", "b"])
  })

  test("Thinking shows only while no tool runs; today's design keeps it", () => {
    const running = tool("e1", "edit", 10, { status: "running", input: { filePath: "/repo/a.ts" } })
    expect(rows([running], { busy: true })).not.toContain("Thinking")
    expect(rows([text("t1", 1)], { busy: true })).toContain("Thinking")
    expect(rows([running], { busy: true, signature: false })).toContain("Thinking")
  })
})

describe("a compaction", () => {
  const compaction = { id: "c1", sessionID: "ses", messageID: "u1", type: "compaction", auto: false } as Part
  const dividers = (summary?: Partial<AssistantMessage>) =>
    [false, true].map((signature) =>
      Timeline.constructMessageRows(
        { id: "u1", role: "user", time: { created: 0 } } as unknown as UserMessage,
        (id) => (id === "u1" ? [compaction] : []),
        (summary
          ? [{ id: "a1", role: "assistant", parentID: "u1", summary: true, time: { created: 1 }, ...summary }]
          : []) as AssistantMessage[],
        0,
        false,
        "idle",
        false,
        signature ? { reviews: [], path } : undefined,
      ).flatMap((row) => (row._tag === "TurnDivider" ? [row.label] : [])),
    )

  test("is called done only when it replaced the conversation", () => {
    expect(dividers({ finish: "stop" })).toEqual([["compaction"], ["compaction"]])
    const refused = { name: "UnknownError", data: { message: "The model refused" } } as const
    expect(dividers({ finish: "error", error: refused })).toEqual([[], []])
    expect(dividers({ error: { name: "MessageAbortedError", data: { message: "Aborted" } } })).toEqual([
      ["interrupted"],
      ["interrupted"],
    ])
    // Neither one that waits for its turn nor one whose summary is being written.
    expect(dividers()).toEqual([[], []])
    expect(dividers({})).toEqual([[], []])
  })
})

describe("runningToolWords", () => {
  const words = (name: string, input: Record<string, unknown>, status = "running") =>
    runningToolWords([tool("x", name, 1, { status, input })])

  test("names the verb and what the call works on", () => {
    expect(words("edit", { filePath: "/repo/src/ai-review.ts" })).toEqual({
      key: "vxs.work.editing",
      target: "ai-review.ts",
    })
    expect(words("write", { filePath: "/repo/new.ts" })?.key).toBe("vxs.work.writing")
    expect(words("grep", { pattern: "evidence" })).toEqual({ key: "vxs.work.searching", target: "evidence" })
    expect(words("bash", { command: "bun test\necho done" })?.target).toBe("bun test")
  })

  test("a write named from the session's folder is found where it was recorded", () => {
    const write = tool("w", "write", 1, {
      input: { filePath: "src/a.ts", content: "one\n" },
      metadata: { exists: false, filepath: "/repo/packages/app/src/a.ts" },
    })
    if (write.type !== "tool") throw new Error("Expected a tool")
    expect(editedFiles(write, path)[0]).toMatchObject({ file: "packages/app/src/a.ts", additions: 1 })
  })

  test("an edit beside a later subagent still names itself", () => {
    const parts = [
      tool("a", "edit", 1, { status: "running", input: { filePath: "/repo/a.ts" } }),
      tool("b", "task", 2, { status: "running" }),
    ]
    expect(runningToolWords(parts)?.target).toBe("a.ts")
  })

  test("a call without its input yet has a verb of its own", () => {
    expect(words("edit", {}, "pending")).toEqual({ key: "vxs.work.editing.any", target: "" })
  })

  test("a finished call, a question and a subagent say nothing", () => {
    expect(words("edit", { filePath: "/repo/a.ts" }, "completed")).toBeUndefined()
    expect(words("question", {})).toBeUndefined()
    expect(words("task", {})).toBeUndefined()
  })
})

describe("editedFiles", () => {
  test("adds up the edits of one file and keeps a rewritten file without counts", () => {
    const write = (id: string, exists: boolean) =>
      tool(id, "write", 1, {
        input: { filePath: `/repo/${id}.ts`, content: "one\ntwo\n" },
        metadata: { exists, diagnostics: {}, filepath: `/repo/${id}.ts` },
      })
    const files = [edit("e1", 1, "a.ts", 2, 1), edit("e2", 2, "a.ts", 3, 0), write("new", false), write("old", true)]
    expect(
      mergeEditedFiles(files.flatMap((part) => editedFiles(part, path))).map((file) => [
        file.file,
        file.additions,
        file.deletions,
        file.edits.length,
      ]),
    ).toEqual([
      ["a.ts", 5, 1, 2],
      ["new.ts", 2, 0, 1],
      ["old.ts", undefined, undefined, 1],
    ])
  })
})
