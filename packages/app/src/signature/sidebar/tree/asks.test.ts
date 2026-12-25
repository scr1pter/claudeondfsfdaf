import { expect, test } from "bun:test"
import type { Part, PermissionRequest, QuestionRequest } from "@vectordevai/sdk/v2/client"
import { PermissionV1 } from "@vectordevai/core/v1/permission"
import type { useLanguage } from "@/context/language"
import { research } from "../../i18n/research"
import { tree } from "../../i18n/tree"
import { askLine, failedLine, failLine } from "./asks"

const words = { ...tree, ...research }
const language = {
  t: ((key: keyof typeof words, params?: Record<string, string>) =>
    words[key].replace(/\{\{(\w+)\}\}/g, (_, name: string) => params?.[name] ?? "")) as ReturnType<
    typeof useLanguage
  >["t"],
}
const ask = (permission: string, patterns: string[], more: Partial<PermissionRequest> = {}): PermissionRequest => ({
  id: "per_a",
  sessionID: "ses_a",
  permission,
  patterns,
  always: [],
  metadata: {},
  ...more,
})
const line = (request?: PermissionRequest) => askLine(language, request, undefined, {})

test("a row says what its session wants", () => {
  expect(line()).toBeUndefined()
  expect(line(ask("bash", ["pnpm install"]))).toBe("Wants to run pnpm install")
  expect(line(ask("edit", ["src/app.tsx"]))).toBe("Wants to edit src/app.tsx")
  expect(line(ask("prompt_source", [".vector/agents/review.md"]))).toBe("Wants to edit .vector/agents/review.md")
  expect(line(ask("edit", ["a.ts", "b.ts"]))).toBe("Waits for your permission")
  expect(
    line(
      ask("browser_external", ["https://vectordev.ai"], {
        always: ["https://vectordev.ai"],
        metadata: { action: "open_tab" },
      }),
    ),
  ).toBe("Wants to open vectordev.ai")
  expect(
    line(
      ask("browser_interact", ["https://vectordev.ai"], {
        always: ["https://vectordev.ai"],
        metadata: { action: "click" },
      }),
    ),
  ).toBe("Wants to click and type on vectordev.ai")
  expect(
    line(
      ask("browser_interact", ["https://vectordev.ai"], {
        always: ["https://vectordev.ai"],
        metadata: { action: "screenshot" },
      }),
    ),
  ).toBe("Wants to read vectordev.ai")
  expect(line(ask("computer_app", ["Notes"]))).toBe("Waits for your permission")
})

test("a waiting research plan is no plain question", () => {
  const question: QuestionRequest = {
    id: "que_a",
    sessionID: "ses_a",
    questions: [],
    tool: { messageID: "msg_a", callID: "call_a" },
  }
  const part = (tool: string, metadata: Record<string, unknown>) =>
    ({
      id: "prt_a",
      sessionID: "ses_a",
      messageID: "msg_a",
      type: "tool",
      callID: "call_a",
      tool,
      state: { status: "running", input: {}, metadata, time: { start: 0 } },
    }) satisfies Part
  const plan = {
    question: "What does Codium cost?",
    subquestions: ["Which plans are there?"],
    scope: "web",
    depth: "focused",
  }
  expect(askLine(language, undefined, question, {})).toBe("Has a question")
  expect(askLine(language, undefined, question, { msg_a: [part("question", { plan })] })).toBe("Has a question")
  expect(askLine(language, undefined, question, { msg_a: [part("research_plan", { plan })] })).toBe(
    "Research plan waiting",
  )
})

test("a row says what failed, and a turn that ended on the person's own Deny did not fail", () => {
  const failed = (message?: string) => failLine(language, { name: "UnknownError", data: { message } })
  expect(failLine(language, undefined)).toBeUndefined()
  expect(failed("The model did not answer")).toBe("The model did not answer")
  expect(failed()).toBe(tree["vxs.tree.row.failed"])
  expect(failed(new PermissionV1.RejectedError().message)).toBeUndefined()
})

test("the newest failure counts, whatever was denied before or after it", () => {
  const item = (message: string) => ({
    type: "error" as const,
    time: 1,
    viewed: false,
    error: { name: "UnknownError" as const, data: { message } },
  })
  const denied = item(new PermissionV1.RejectedError().message)
  const ended = item("The last reply broke off").error
  expect(failedLine(language, [denied, item("First"), item("Second"), denied])).toBe("Second")
  expect(failedLine(language, [denied], ended)).toBe("The last reply broke off")
  expect(failedLine(language, [denied], denied.error)).toBeUndefined()
  expect(failedLine(language, [{ type: "turn-complete", time: 1, viewed: false }])).toBeUndefined()
})
