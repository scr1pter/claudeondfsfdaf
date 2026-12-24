import { describe, expect, test } from "bun:test"
import type { ComputerPart, Prompt } from "@/context/prompt"
import { Hands } from "@vectordevai/schema/hands"
import {
  canNavigateHistoryAtCursor,
  clonePromptParts,
  normalizePromptHistoryEntry,
  navigatePromptHistory,
  prependHistoryEntry,
  promptLength,
  type PromptHistoryComment,
} from "./history"

const DEFAULT_PROMPT: Prompt = [{ type: "text", content: "", start: 0, end: 0 }]

const text = (value: string): Prompt => [{ type: "text", content: value, start: 0, end: value.length }]
const comment = (id: string, value = "note"): PromptHistoryComment => ({
  id,
  path: "src/a.ts",
  selection: { start: 2, end: 4 },
  comment: value,
  time: 1,
  origin: "review",
  preview: "const a = 1",
})

describe("prompt-input history", () => {
  test("prependHistoryEntry skips empty prompt and deduplicates consecutive entries", () => {
    const first = prependHistoryEntry([], DEFAULT_PROMPT)
    expect(first).toEqual([])

    const commentsOnly = prependHistoryEntry([], DEFAULT_PROMPT, [comment("c1")])
    expect(commentsOnly).toHaveLength(1)

    const withOne = prependHistoryEntry([], text("hello"))
    expect(withOne).toHaveLength(1)

    const deduped = prependHistoryEntry(withOne, text("hello"))
    expect(deduped).toBe(withOne)

    const dedupedComments = prependHistoryEntry(commentsOnly, DEFAULT_PROMPT, [comment("c1")])
    expect(dedupedComments).toBe(commentsOnly)
  })

  test("navigatePromptHistory restores saved prompt when moving down from newest", () => {
    const entries = [text("third"), text("second"), text("first")]
    const up = navigatePromptHistory({
      direction: "up",
      entries,
      historyIndex: -1,
      currentPrompt: text("draft"),
      currentComments: [comment("draft")],
      savedPrompt: null,
    })
    expect(up.handled).toBe(true)
    if (!up.handled) throw new Error("expected handled")
    expect(up.historyIndex).toBe(0)
    expect(up.cursor).toBe("start")
    expect(up.entry.comments).toEqual([])

    const down = navigatePromptHistory({
      direction: "down",
      entries,
      historyIndex: up.historyIndex,
      currentPrompt: text("ignored"),
      currentComments: [],
      savedPrompt: up.savedPrompt,
    })
    expect(down.handled).toBe(true)
    if (!down.handled) throw new Error("expected handled")
    expect(down.historyIndex).toBe(-1)
    expect(down.entry.prompt[0]?.type === "text" ? down.entry.prompt[0].content : "").toBe("draft")
    expect(down.entry.comments).toEqual([comment("draft")])
  })

  test("navigatePromptHistory keeps entry comments when moving through history", () => {
    const entries = [
      {
        prompt: text("with comment"),
        comments: [comment("c1")],
      },
    ]

    const up = navigatePromptHistory({
      direction: "up",
      entries,
      historyIndex: -1,
      currentPrompt: text("draft"),
      currentComments: [],
      savedPrompt: null,
    })

    expect(up.handled).toBe(true)
    if (!up.handled) throw new Error("expected handled")
    expect(up.entry.prompt[0]?.type === "text" ? up.entry.prompt[0].content : "").toBe("with comment")
    expect(up.entry.comments).toEqual([comment("c1")])
  })

  test("a request to redo lines is told apart by its diff and keeps it", () => {
    const redo = { ...comment("redo"), diff: "@@ -1,1 +1,1 @@\n-a\n+b" }
    const entries = prependHistoryEntry([], text("again"), [redo])
    expect(normalizePromptHistoryEntry(entries[0]).comments).toEqual([redo])
    expect(prependHistoryEntry(entries, text("again"), [redo])).toBe(entries)
    expect(prependHistoryEntry(entries, text("again"), [{ ...redo, diff: "@@ -1,1 +1,1 @@\n-a\n+c" }])).toHaveLength(2)
  })

  test("normalizePromptHistoryEntry supports legacy prompt arrays", () => {
    const entry = normalizePromptHistoryEntry(text("legacy"))
    expect(entry.prompt[0]?.type === "text" ? entry.prompt[0].content : "").toBe("legacy")
    expect(entry.comments).toEqual([])
  })

  test("helpers clone prompt and count text content length", () => {
    const original: Prompt = [
      { type: "text", content: "one", start: 0, end: 3 },
      {
        type: "file",
        path: "src/a.ts",
        content: "@src/a.ts",
        start: 3,
        end: 12,
        selection: { startLine: 1, startChar: 1, endLine: 2, endChar: 1 },
      },
      { type: "image", id: "1", filename: "img.png", mime: "image/png", dataUrl: "data:image/png;base64,abc" },
    ]
    const copy = clonePromptParts(original)
    expect(copy).not.toBe(original)
    expect(promptLength(copy)).toBe(12)
    if (copy[1]?.type !== "file") throw new Error("expected file")
    copy[1].selection!.startLine = 9
    if (original[1]?.type !== "file") throw new Error("expected file")
    expect(original[1].selection?.startLine).toBe(1)
  })

  test("canNavigateHistoryAtCursor only allows prompt boundaries", () => {
    const value = "a\nb\nc"

    expect(canNavigateHistoryAtCursor("up", value, 0)).toBe(false)
    expect(canNavigateHistoryAtCursor("down", value, 0)).toBe(false)

    expect(canNavigateHistoryAtCursor("up", value, 2)).toBe(false)
    expect(canNavigateHistoryAtCursor("down", value, 2)).toBe(false)

    expect(canNavigateHistoryAtCursor("up", value, 5)).toBe(false)
    expect(canNavigateHistoryAtCursor("down", value, 5)).toBe(true)

    expect(canNavigateHistoryAtCursor("up", "abc", 0)).toBe(false)
    expect(canNavigateHistoryAtCursor("down", "abc", 3)).toBe(true)
    expect(canNavigateHistoryAtCursor("up", "abc", 1)).toBe(false)
    expect(canNavigateHistoryAtCursor("down", "abc", 1)).toBe(false)

    expect(canNavigateHistoryAtCursor("up", "", 0)).toBe(true)
    expect(canNavigateHistoryAtCursor("down", "", 0)).toBe(true)

    expect(canNavigateHistoryAtCursor("up", "abc", 0, true)).toBe(true)
    expect(canNavigateHistoryAtCursor("up", "abc", 3, true)).toBe(true)
    expect(canNavigateHistoryAtCursor("down", "abc", 0, true)).toBe(true)
    expect(canNavigateHistoryAtCursor("down", "abc", 3, true)).toBe(true)
    expect(canNavigateHistoryAtCursor("up", "abc", 1, true)).toBe(false)
    expect(canNavigateHistoryAtCursor("down", "abc", 1, true)).toBe(false)
  })

  test("up is not offered while a picture or a comment waits in the box without words", () => {
    expect(canNavigateHistoryAtCursor("up", "", 0, false, true)).toBe(false)
    expect(canNavigateHistoryAtCursor("up", "", 0, false, false)).toBe(true)
    // A message that came from the history can hold them: on from there as before.
    expect(canNavigateHistoryAtCursor("up", "", 0, true, true)).toBe(true)
    expect(canNavigateHistoryAtCursor("down", "", 0, true, true)).toBe(true)
  })

  test("computer history clones app identities and restores them without sharing mutable names", () => {
    const part: ComputerPart = {
      type: "computer",
      content: "@Notes",
      start: 0,
      end: 6,
      app: { key: "app:macos:com.apple.notes", name: "Notes" },
    }
    const entries = prependHistoryEntry([], [part])
    part.app!.name = "Changed original"
    const normalized = normalizePromptHistoryEntry(entries[0])
    expect(normalized.prompt[0]).toMatchObject({ app: { name: "Notes" } })
    if (normalized.prompt[0]?.type !== "computer") throw new Error("expected computer pill")
    normalized.prompt[0].app!.key = "app:macos:other"
    expect(normalizePromptHistoryEntry(entries[0]).prompt[0]).toMatchObject({
      app: { key: "app:macos:com.apple.notes" },
    })
    const restored = navigatePromptHistory({
      direction: "up",
      entries,
      historyIndex: -1,
      currentPrompt: [part],
      currentComments: [],
      savedPrompt: null,
    })
    if (!restored.handled) throw new Error("expected restored history")
    expect(restored.entry.prompt[0]).toMatchObject({ type: "computer", app: { name: "Notes" } })
    expect(restored.savedPrompt?.prompt[0]).toMatchObject({ app: { name: "Changed original" } })
    part.app!.name = "Changed again"
    expect(restored.savedPrompt?.prompt[0]).toMatchObject({ app: { name: "Changed original" } })
  })

  test("computer history deduplicates only the same feature or app identity and display content", () => {
    const content = `@${Hands.MENTION}`
    const feature: ComputerPart = { type: "computer", content, start: 0, end: content.length }
    const entries = prependHistoryEntry([], [feature])
    expect(prependHistoryEntry(entries, [{ ...feature }])).toBe(entries)
    const app: ComputerPart = { ...feature, app: { key: "app:macos:one", name: "One" } }
    const withApp = prependHistoryEntry(entries, [app])
    expect(withApp).toHaveLength(2)
    expect(prependHistoryEntry(withApp, [{ ...app, app: { ...app.app! } }])).toBe(withApp)
    for (const different of [
      { ...app, content: "@Different display" },
      { ...app, app: { ...app.app!, key: "app:macos:two" } },
      { ...app, app: { ...app.app!, name: "Renamed" } },
    ])
      expect(prependHistoryEntry(withApp, [different])).toHaveLength(3)
    expect(promptLength([feature, app])).toBe(content.length * 2)
  })
})
