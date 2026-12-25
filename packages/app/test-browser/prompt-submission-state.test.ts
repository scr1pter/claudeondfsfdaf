import { describe, expect, test } from "bun:test"
import { createPromptState, type Prompt } from "@/context/prompt"
import { createPromptSubmissionState } from "@/components/prompt-input/submission-state"

describe("prompt submission state", () => {
  test("keeps failed submission restoration with the prompt where it started", () => {
    const target = createPromptState()
    const submission = createPromptSubmissionState({
      target,
      prompt: [{ type: "text", content: "prompt-A", start: 0, end: 8 }],
      context: [{ key: "file:src/index.ts:undefined:undefined", type: "file", path: "src/index.ts" }],
    })

    expect(submission.restore()).toEqual({
      target,
      prompt: [{ type: "text", content: "prompt-A", start: 0, end: 8 }],
      context: [{ key: "file:src/index.ts:undefined:undefined", type: "file", path: "src/index.ts" }],
    })
  })

  test("moves first-submit restoration and context to the promoted session", () => {
    const draft = createPromptState()
    const session = createPromptState()
    const submission = createPromptSubmissionState({
      target: draft,
      prompt: [{ type: "text", content: "first prompt", start: 0, end: 12 }],
      context: [{ key: "file:src/index.ts:undefined:undefined", type: "file", path: "src/index.ts" }],
    })

    submission.retarget(session)

    expect(submission.restore()).toEqual({
      target: session,
      prompt: [{ type: "text", content: "first prompt", start: 0, end: 12 }],
      context: [{ key: "file:src/index.ts:undefined:undefined", type: "file", path: "src/index.ts" }],
    })
    expect(session.context.items()).toHaveLength(1)
    expect(session.context.items()[0]).toMatchObject({ type: "file", path: "src/index.ts" })
  })

  test("clears the original first-submit prompt after retargeting", () => {
    const workspace = createPromptState()
    const session = createPromptState()
    workspace.set([{ type: "text", content: "first prompt", start: 0, end: 12 }])
    const submission = createPromptSubmissionState({
      target: workspace,
      prompt: workspace.current(),
      context: [],
    })

    submission.retarget(session)
    submission.clear()

    expect(workspace.current()[0]).toMatchObject({ type: "text", content: "" })
    expect(session.current()[0]).toMatchObject({ type: "text", content: "" })
  })

  test("restores in front of what was written after submission, never over it", () => {
    const target = createPromptState()
    target.set([{ type: "text", content: "submitted", start: 0, end: 9 }])
    const submission = createPromptSubmissionState({
      target,
      prompt: target.current(),
      context: [],
    })

    submission.clear()
    target.set([{ type: "text", content: "new draft", start: 0, end: 9 }])

    expect(submission.restore()).toMatchObject({ joined: true })
    expect(submission.restore().prompt.map((part) => ("content" in part ? part.content : ""))).toEqual([
      "submitted",
      "\n",
      "new draft",
    ])
    expect(target.current()[0]).toMatchObject({ type: "text", content: "new draft" })
  })

  // The draft's box stays on screen until the session's page is drawn.
  const started = () => {
    const draft = createPromptState()
    const session = createPromptState()
    draft.set(words("first prompt"))
    const submission = createPromptSubmissionState({ target: draft, prompt: draft.current(), context: [] })
    return { draft, session, submission }
  }

  test("carries what was typed after the first message into the session", () => {
    const { draft, session, submission } = started()
    submission.retarget(session)
    submission.clear()
    draft.set(words("second"), 3)
    submission.carry()

    expect(text(session.current())).toBe("second")
    // The caret stays where the person was typing.
    expect(session.cursor()).toBe(3)
  })

  test("carries it behind a first message that came back", () => {
    const { draft, session, submission } = started()
    submission.retarget(session)
    submission.clear()
    draft.set(words("second"))
    session.set(submission.restore()!.prompt)
    submission.carry()

    expect(
      session
        .current()
        .map((part) => ("content" in part ? part.content : ""))
        .join(""),
    ).toBe("first prompt\nsecond")
  })

  test("a first message that fails later comes back in front of what was carried", () => {
    const { draft, session, submission } = started()
    submission.retarget(session)
    submission.clear()
    draft.set(words("second"))
    submission.carry()

    expect(text(draft.current())).toBe("")
    expect(text(submission.restore().prompt)).toBe("first prompt\nsecond")
    session.set(words("second, changed"))
    expect(text(submission.restore().prompt)).toBe("first prompt\nsecond, changed")
  })

  test("keeps what was typed behind a message on its way, when it is sent and when it comes back", () => {
    const { draft, submission } = started()
    draft.set(words("first prompt and more"))
    submission.clear()
    expect(text(draft.current())).toBe(" and more")
    expect(draft.cursor()).toBe(9)
    expect(text(submission.restore()!.prompt)).toBe("first prompt and more")
  })

  test("carries it into the session, with its pill where it stands now", () => {
    const { draft, session, submission } = started()
    draft.set([
      { type: "text", content: "first promptsee ", start: 0, end: 16 },
      { type: "file", path: "a.ts", content: "@a.ts", start: 16, end: 21 },
    ])
    submission.retarget(session)
    submission.clear()
    submission.carry()
    expect([...session.current()]).toEqual([
      { type: "text", content: "see ", start: 0, end: 4 },
      { type: "file", path: "a.ts", content: "@a.ts", start: 4, end: 9 },
    ])
  })

  test("keeps a sent message that was changed itself: its new words were not sent", () => {
    const { draft, submission } = started()
    draft.set(words("another prompt"))
    submission.clear()
    expect(text(draft.current())).toBe("another prompt")
  })

  test("carries nothing from an empty box, or without a new session", () => {
    const { draft, session, submission } = started()
    submission.carry()
    expect(text(draft.current())).toBe("first prompt")

    submission.retarget(session)
    submission.clear()
    session.set(words("typed in the session"))
    submission.carry()
    expect(text(session.current())).toBe("typed in the session")
  })
})

const text = (prompt: Prompt) => prompt.map((part) => ("content" in part ? part.content : "")).join("")

function words(content: string) {
  return [{ type: "text" as const, content, start: 0, end: content.length }]
}
