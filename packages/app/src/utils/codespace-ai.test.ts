import { describe, expect, test } from "bun:test"
import {
  answerCutOff,
  answerText,
  applyExactReplacements,
  boundInlineCompletionContext,
  collectPatchFiles,
  isCodespaceEditRequest,
  parseCodespaceProposal,
  parseCodespaceProposalText,
  sanitizeInlineCompletion,
} from "./codespace-ai"

describe("Codespace AI", () => {
  test("bounds autocomplete context around the cursor", () => {
    const result = boundInlineCompletionContext(
      { path: "src/app.ts", language: "typescript", prefix: "123456", suffix: "abcdef", cursorLine: 4 },
      { prefix: 4, suffix: 3 },
    )
    expect(result?.prefix).toBe("3456")
    expect(result?.suffix).toBe("abc")
  })

  test("gives autocomplete nothing of a file that holds secrets by its name", () => {
    const sent = (path: string) =>
      boundInlineCompletionContext({ path, language: "plaintext", prefix: "TOKEN=1", suffix: "", cursorLine: 1 })
    for (const path of [".env", "apps/web/.env.local", "/repo/certs/server.pem", "server.key", ".ssh/config", "/home/me/.aws/credentials"])
      expect([path, sent(path)]).toEqual([path, undefined])
    for (const path of [".env.example", "src/env.ts", "notes.txt"]) expect(sent(path)?.prefix).toBe("TOKEN=1")
  })

  test("cleans fenced completions and rejects duplicated suffixes", () => {
    expect(sanitizeInlineCompletion("```ts\nreturn true\n```", "")).toBe("return true")
    expect(sanitizeInlineCompletion("return true", "return true\n}")).toBeUndefined()
  })

  test("reads an answer's words without the thinking around them", () => {
    expect(
      answerText([
        { type: "step-start" },
        { type: "reasoning", text: "The user wants a rename." },
        { type: "text", text: "  const b = 1\n" },
        { type: "step-finish" },
      ]),
    ).toBe("  const b = 1\n")
    expect(answerText([{ type: "reasoning", text: "Only thinking" }])).toBe("")
    expect(answerText(undefined)).toBe("")
  })

  test("knows an answer that was cut off, and takes one whose provider never says how it ended", () => {
    expect(["length", "content-filter", "tool-calls", "error"].filter(answerCutOff)).toHaveLength(4)
    expect(["stop", "end_turn", "unknown", undefined].filter(answerCutOff)).toEqual([])
  })

  test("applies only unambiguous exact replacements", () => {
    expect(applyExactReplacements("const ready = false", [{ oldText: "false", newText: "true" }])).toEqual({
      content: "const ready = true",
      applied: 1,
      errors: [],
    })
    expect(applyExactReplacements("x x", [{ oldText: "x", newText: "y" }]).errors).toHaveLength(1)
  })

  test("parses safe proposals and rejects paths outside the workspace", () => {
    const result = parseCodespaceProposal({
      summary: "Update the app",
      changes: [
        {
          path: "src/app.ts",
          mode: "edit",
          explanation: "Enable the feature",
          risk: "low",
          content: "",
          replacements: [{ oldText: "false", newText: "true" }],
        },
        {
          path: "../secret",
          mode: "create",
          explanation: "Unsafe",
          risk: "high",
          content: "secret",
          replacements: [],
        },
      ],
    })
    expect(result?.changes).toHaveLength(1)
    expect(result?.changes[0]?.path).toBe("src/app.ts")
  })

  test("parses review proposals returned as fenced model text", () => {
    const result = parseCodespaceProposalText(`\`\`\`json
{
  "summary": "Enable the feature",
  "changes": [{
    "path": "src/app.ts",
    "mode": "edit",
    "explanation": "Turn it on",
    "risk": "low",
    "content": "",
    "replacements": [{ "oldText": "false", "newText": "true" }]
  }]
}
\`\`\``)
    expect(result?.summary).toBe("Enable the feature")
    expect(result?.changes[0]?.path).toBe("src/app.ts")
    expect(parseCodespaceProposalText("not json")).toBeUndefined()
  })

  test("collects changed files from engine patch parts", () => {
    expect(collectPatchFiles({ parts: [{ type: "patch", files: ["src/a.ts", "src/b.ts", "../outside"] }] })).toEqual([
      "src/a.ts",
      "src/b.ts",
    ])
  })

  test("distinguishes editor questions from edit requests", () => {
    expect(isCodespaceEditRequest("Explain this file")).toBeFalse()
    expect(isCodespaceEditRequest("Could you review this code for risks?")).toBeFalse()
    expect(isCodespaceEditRequest("Fix the errors in this file")).toBeTrue()
    expect(isCodespaceEditRequest("Can you explain the bug and fix it?")).toBeTrue()
  })
})
