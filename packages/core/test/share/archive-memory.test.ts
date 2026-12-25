import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { SessionV1 } from "@vectordevai/core/v1/session"
import { MemoryWords } from "@vectordevai/core/session/memory-words"

// What an earlier version saved of the repository's memory leaves a session as ids, and so does what the agent wrote to
// memory itself. Everything else stays as it was saved.

const decode = Schema.decodeUnknownSync(SessionV1.Part)
const base = { id: "prt_1", sessionID: "ses_1", messageID: "msg_1" }
const tool = (name: string, input: object, output: string, metadata: object) =>
  decode({
    ...base,
    type: "tool",
    tool: name,
    callID: "call_1",
    state: { status: "completed", input, output, title: name, metadata, time: { start: 1, end: 2 } },
  }) as SessionV1.Part
const outputOf = (part: SessionV1.Part) =>
  part.type === "tool" && part.state.status === "completed" ? part.state : undefined
const ENTRY = "(repository memory)"

describe("memory words in saved parts", () => {
  for (const [name, output, id, status] of [
    ["known", (words: string) => `Already known as m3k2a7: ${words}`, "m3k2a7", "active"],
    [
      "put away",
      (words: string) =>
        `Already in memory as m3k2a7, put away: ${words}. Only the user can bring it back, in Settings > Memory; ask them if it applies again.`,
      "m3k2a7",
      "archived",
    ],
    [
      "waiting",
      (words: string) => `Already in memory as m3k2a7, waiting for the user's review: ${words}`,
      "m3k2a7",
      "proposed",
    ],
    ["promoted", (words: string) => `In use again as m3k2a7: ${words}`, "m3k2a7", "active"],
    ["replaced", (words: string) => `Saved as m9b8c7, replacing m3k2a7: ${words}.`, "m3k2a7", "superseded"],
    [
      "related",
      (words: string) =>
        `Saved as m9b8c7, in use from the next request. Related m3k2a7: ${words}. If this replaces it, use update(m3k2a7) instead.`,
      "m3k2a7",
      "active",
    ],
  ] as const)
    test(`takes out the words of an entry a write named: ${name}`, () => {
      const part = tool("memory", { action: "add" }, output('"Say "kestrel" twice: "yes"."'), { action: "add" })
      const state = outputOf(MemoryWords.saved(part))
      expect(state?.output).toBe(output(`[m3k2a7] ${ENTRY}`))
      expect(state?.metadata[MemoryWords.ENTRIES]).toEqual([{ id, status }])
      // Read again, it stays as it is.
      expect(MemoryWords.saved(MemoryWords.saved(part))).toEqual(MemoryWords.saved(part))
    })

  test("keeps the placeholders of personal memory and documents a search found", () => {
    const part = tool(
      "memory",
      { action: "search", text: "invoices" },
      "[m3k2a7] lesson: Ask kestrel.\n[m9b8c7] (personal memory)\n[r0123456789ab] (document)",
      { action: "search", result: "3" },
    )
    expect(outputOf(MemoryWords.saved(part))?.output).toBe(
      `[m3k2a7] ${ENTRY}\n[m9b8c7] (personal memory)\n[r0123456789ab] (document)`,
    )
  })

  test("leaves everything else as it was saved", () => {
    const parts = [
      tool("memory", { action: "search", text: "x" }, "Nothing in memory matches. Search with other words.", {
        action: "search",
        result: "0",
      }),
      tool("memory", { action: "add", text: "The key is x" }, "That looks like a secret.", {
        action: "add",
        result: "refused",
      }),
      tool("memory", { action: "get", id: "d0123456" }, "[d0123456] Handbook: still being read.", {
        action: "get",
        id: "d0123456",
      }),
      tool("bash", { command: "cat notes" }, 'Already known as m3k2a7: "words"', { action: "add", id: "m3k2a7" }),
      tool("read", { filePath: "a.md" }, "1: Vector's memory for a.ts (rules bind; the rest is advisory):", {}),
      decode({
        ...base,
        type: "text",
        text: "Vector's memory for a.ts (rules bind; the rest is advisory):\n- [m3k2a7] x",
      }),
    ] as SessionV1.Part[]
    for (const part of parts) expect(MemoryWords.leaving(part)).toEqual(part)
  })

  test("keeps the instructions and notes around the memory that came with a file", () => {
    const text = (memory: string) =>
      `1: x\n\n<system-reminder>\nInstructions from: /r/AGENTS.md\nUse tabs.\n\nVector's memory for a.ts (rules bind; the rest is advisory):\n${memory}\n\n[documents linked to a.ts]\n</system-reminder>`
    const part = tool(
      "read",
      { filePath: "a.ts" },
      text("- [m3k2a7] rule (a.ts): Ask kestrel.\n- [m9b8c7] lesson: Twice."),
      {
        loaded: ["/r/AGENTS.md", "memory:m3k2a7,m9b8c7"],
      },
    )
    expect(outputOf(MemoryWords.saved(part))?.output).toBe(text(`- [m3k2a7] ${ENTRY}\n- [m9b8c7] ${ENTRY}`))
  })

  test("what the agent wrote leaves as an id, in its call and in the Learned line", () => {
    const part = (scope: string) =>
      MemoryWords.leaving(
        tool(
          "memory",
          { action: "add", kind: "lesson", scope, text: "Ask kestrel.", quote: "ask kestrel" },
          "Saved as m3k2a7, in use from the next request.",
          { action: "add", result: "added", id: "m3k2a7", learned: { scope, text: "Ask kestrel." } },
        ),
      )
    expect(outputOf(part("repository"))).toMatchObject({
      input: { action: "add", kind: "lesson", scope: "repository", text: `[m3k2a7] ${ENTRY}` },
    })
    // The line says it in words of its own: an id is nothing to read.
    expect(outputOf(part("repository"))?.metadata.learned).toEqual({ scope: "repository" })
    expect(outputOf(part("personal"))?.input.text).toBe("[m3k2a7] (personal memory)")
    expect(JSON.stringify([part("repository"), part("personal")])).not.toContain("kestrel")
  })
})
