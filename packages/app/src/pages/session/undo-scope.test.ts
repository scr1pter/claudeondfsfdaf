import { describe, expect, test } from "bun:test"
import { dict } from "@/i18n/en"
import { undoDescriptionKey } from "./undo-scope"

describe("undoDescriptionKey", () => {
  // Undo restores files from snapshots, which Vector takes only in a git folder: elsewhere Rewind code + chat said it
  // restored files it could not restore.
  test("a project that is not a git folder says undo restores messages only", () => {
    expect(dict[undoDescriptionKey({ vcs: undefined })]).toBe(
      "Undo restores messages only: file undo needs a git folder",
    )
  })

  test("a git folder, or a project not loaded yet, keeps the usual wording", () => {
    expect(undoDescriptionKey({ vcs: "git" })).toBe("command.session.undo.description")
    expect(undoDescriptionKey(undefined)).toBe("command.session.undo.description")
  })
})
