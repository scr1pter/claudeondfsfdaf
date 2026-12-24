import { expect, test } from "bun:test"
import { createInlineEditorController } from "@/pages/layout/inline-editor"

test("the keys that accept or drop a word of an input method neither save nor close a name", () => {
  const editor = createInlineEditorController()
  const saved: string[] = []
  const press = (key: string, isComposing: boolean) =>
    editor.editorKeyDown(new KeyboardEvent("keydown", { key, isComposing }), (next) => saved.push(next))
  editor.openEditor("project:1", "東京")
  press("Enter", true)
  press("Escape", true)
  expect(saved).toEqual([])
  expect(editor.editorOpen("project:1")).toBe(true)
  press("Enter", false)
  expect(saved).toEqual(["東京"])
  expect(editor.editorOpen("project:1")).toBe(false)
})
