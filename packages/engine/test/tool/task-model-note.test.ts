import { describe, expect, test } from "bun:test"
import { SessionID } from "@/session/schema"
import { rendered } from "@/tool/task"

describe("task result", () => {
  test("says why the child runs on the parent's model, to the parent agent and in the report a batch re-renders", () => {
    const note = "The reviewer agent runs on your model, not its own (openrouter/some-model). Withheld."
    const result = rendered(
      "Review",
      { modelNote: note },
      { sessionID: SessionID.descending(), state: "completed", summary: "Done", text: "All good" },
    )
    expect(result.output).toContain(`<summary>${note}\nDone</summary>`)
    expect(result.report.summary).toBe(`${note}\nDone`)
    // Without a note the result is as it was.
    expect(
      rendered("Review", {}, { sessionID: SessionID.descending(), state: "running", text: "x" }).output,
    ).not.toContain("<summary>")
  })
})
