import { describe, expect, test } from "bun:test"
import { Hands } from "@vectordevai/schema/hands"
import { selectionFromLines, type SelectedLineRange } from "@/context/file/types"
import type { Prompt } from "@/context/prompt"
import { parseCommentNote } from "@/utils/comment-note"
import { buildRequestParts, typedMention, withSyntheticText } from "./build-request-parts"

describe("buildRequestParts", () => {
  test("plain text mentions do not create computer markers without a pill", () => {
    const text = `Use @${Hands.MENTION} and @Numbers`
    const built = buildRequestParts({
      prompt: [{ type: "text", content: text, start: 0, end: text.length }],
      context: [],
      images: [],
      text,
      messageID: "msg_plain_computer",
      sessionID: "ses_computer",
      sessionDirectory: "/repo",
    })
    expect(built.requestParts).toEqual([{ id: built.requestParts[0].id, type: "text", text }])
    expect(built.optimisticParts).toHaveLength(1)
  })

  test("a feature pill adds exactly one empty synthetic marker after the typed text", () => {
    const content = `@${Hands.MENTION}`
    const built = buildRequestParts({
      prompt: [{ type: "computer", content, start: 0, end: content.length }],
      context: [],
      images: [],
      text: content,
      messageID: "msg_feature_computer",
      sessionID: "ses_computer",
      sessionDirectory: "/repo",
    })
    expect(built.requestParts).toEqual([
      { id: built.requestParts[0].id, type: "text", text: content },
      {
        id: built.requestParts[1].id,
        type: "text",
        text: "",
        synthetic: true,
        metadata: { [Hands.MARKER]: { kind: "feature" } },
      },
    ])
    expect(built.optimisticParts[1]).toMatchObject({
      ...built.requestParts[1],
      sessionID: "ses_computer",
      messageID: "msg_feature_computer",
    })
  })

  test("an app pill preserves its opaque identity and only hint metadata in the optimistic marker", () => {
    const app = { key: "app:windows:exe:microsoft|excel|excel.exe", name: "Excel" }
    const built = buildRequestParts({
      prompt: [{ type: "computer", content: "@Excel", start: 0, end: 6, app }],
      context: [],
      images: [],
      text: "@Excel",
      messageID: "msg_app_computer",
      sessionID: "ses_computer",
      sessionDirectory: "/repo",
    })
    expect(built.requestParts).toHaveLength(2)
    expect(built.requestParts[1]).toEqual({
      id: built.requestParts[1].id,
      type: "text",
      text: "",
      synthetic: true,
      metadata: { [Hands.MARKER]: { kind: "app", key: app.key, name: "Excel" } },
    })
    const marker = built.optimisticParts[1]
    expect(marker.type).toBe("text")
    if (marker.type !== "text") throw new Error("Expected an optimistic computer marker")
    expect(marker.metadata).toEqual({ [Hands.MARKER]: { kind: "app", key: app.key, name: "Excel" } })
    expect(marker).toMatchObject({
      id: built.requestParts[1].id,
      sessionID: "ses_computer",
      messageID: "msg_app_computer",
    })
    app.name = "Changed after building"
    expect(marker.metadata).toEqual({ [Hands.MARKER]: { kind: "app", key: app.key, name: "Excel" } })
  })

  test("multiple computer pills keep their order and one marker each before other attachments", () => {
    const built = buildRequestParts({
      prompt: [
        { type: "computer", content: `@${Hands.MENTION}`, start: 0, end: 6 },
        { type: "file", path: "notes.txt", content: "@notes.txt", start: 7, end: 17 },
        {
          type: "computer",
          content: "@Numbers",
          start: 18,
          end: 26,
          app: { key: "app:macos:com.apple.numbers", name: "Numbers" },
        },
        { type: "agent", name: "planner", content: "@planner", start: 27, end: 35 },
        { type: "computer", content: `@${Hands.MENTION}`, start: 36, end: 42 },
      ],
      context: [],
      images: [
        { type: "image", id: "shot", filename: "shot.png", mime: "image/png", dataUrl: "data:image/png;base64,AAA" },
      ],
      text: `@${Hands.MENTION} @notes.txt @Numbers @planner @${Hands.MENTION}`,
      messageID: "msg_many_computer",
      sessionID: "ses_computer",
      sessionDirectory: "/repo",
    })
    expect(built.requestParts.map((part) => part.type)).toEqual([
      "text",
      "text",
      "text",
      "text",
      "file",
      "agent",
      "file",
    ])
    const metadata = built.requestParts.slice(1, 4).map((part) => part.type === "text" && part.metadata)
    expect(metadata).toEqual([
      { [Hands.MARKER]: { kind: "feature" } },
      { [Hands.MARKER]: { kind: "app", key: "app:macos:com.apple.numbers", name: "Numbers" } },
      { [Hands.MARKER]: { kind: "feature" } },
    ])
    expect(new Set(built.requestParts.map((part) => part.id)).size).toBe(built.requestParts.length)
    expect(built.optimisticParts.slice(1, 4).map((part) => part.type === "text" && part.metadata)).toEqual(metadata)
  })

  test("held synthetic IDs remain between typed text and computer markers without replacing optimistic IDs", () => {
    const built = buildRequestParts({
      prompt: [
        { type: "text", content: "Use ", start: 0, end: 4 },
        { type: "computer", content: `@${Hands.MENTION}`, start: 4, end: 10 },
        {
          type: "computer",
          content: "@Numbers",
          start: 11,
          end: 19,
          app: { key: "app:macos:com.apple.numbers", name: "Numbers" },
        },
      ],
      context: [],
      images: [
        { type: "image", id: "shot", filename: "shot.png", mime: "image/png", dataUrl: "data:image/png;base64,AAA" },
      ],
      text: `Use @${Hands.MENTION} @Numbers`,
      messageID: "msg_synthetic_computer",
      sessionID: "ses_computer",
      sessionDirectory: "/repo",
      syntheticSlots: 2,
    })
    const request = withSyntheticText(built, ["Hidden policy", " ", "Desktop context"])
    expect(built.syntheticIDs).toHaveLength(2)
    expect(request.map((part) => part.id)).toEqual([
      built.requestParts[0].id,
      ...built.syntheticIDs,
      ...built.requestParts.slice(1).map((part) => part.id),
    ])
    expect(request.map((part) => part.id)).toEqual(request.map((part) => part.id).sort())
    expect(request.slice(1, 3).map((part) => part.type === "text" && part.text)).toEqual([
      "Hidden policy",
      "Desktop context",
    ])
    expect(request.slice(3)).toEqual(built.requestParts.slice(1))
    expect(request.filter((part) => !built.syntheticIDs.includes(part.id)).map((part) => part.id)).toEqual(
      built.optimisticParts.map((part) => part.id),
    )
    expect(built.optimisticParts.slice(1, 3).map((part) => part.type === "text" && part.metadata)).toEqual(
      request.slice(3, 5).map((part) => part.type === "text" && part.metadata),
    )
  })

  test("builds typed request and optimistic parts without cast path", () => {
    const prompt: Prompt = [
      { type: "text", content: "hello", start: 0, end: 5 },
      {
        type: "file",
        path: "src/foo.ts",
        content: "@src/foo.ts",
        start: 5,
        end: 16,
        selection: { startLine: 4, startChar: 1, endLine: 6, endChar: 1 },
      },
      { type: "agent", name: "planner", content: "@planner", start: 16, end: 24 },
    ]

    const result = buildRequestParts({
      prompt,
      context: [{ key: "ctx:1", type: "file", path: "src/bar.ts", comment: "check this" }],
      images: [
        { type: "image", id: "img_1", filename: "a.png", mime: "image/png", dataUrl: "data:image/png;base64,AAA" },
      ],
      text: "hello @src/foo.ts @planner",
      messageID: "msg_1",
      sessionID: "ses_1",
      sessionDirectory: "/repo",
    })

    expect(result.requestParts[0]?.type).toBe("text")
    expect(result.requestParts.some((part) => part.type === "agent")).toBe(true)
    expect(
      result.requestParts.some((part) => part.type === "file" && part.url.startsWith("file:///repo/src/foo.ts")),
    ).toBe(true)
    expect(result.requestParts.some((part) => part.type === "text" && part.synthetic)).toBe(true)
    expect(
      result.requestParts.some(
        (part) =>
          part.type === "text" &&
          part.synthetic &&
          part.metadata?.vectorComment &&
          (part.metadata.vectorComment as { comment?: string }).comment === "check this",
      ),
    ).toBe(true)

    expect(result.optimisticParts).toHaveLength(result.requestParts.length)
    expect(result.optimisticParts.every((part) => part.sessionID === "ses_1" && part.messageID === "msg_1")).toBe(true)
  })

  test("marks documents the user chose to remember, office files always, images and Send anyway never", () => {
    const pdf = "data:application/pdf;base64,JVBERi0="
    const docx = "data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,UEsDBA=="
    const result = buildRequestParts({
      prompt: [{ type: "text", content: "read these", start: 0, end: 10 }],
      context: [],
      images: [
        { type: "image", id: "a", filename: "spec.pdf", mime: "application/pdf", dataUrl: pdf, remember: "instead" },
        {
          type: "image",
          id: "b",
          filename: "notes.md",
          mime: "text/plain",
          dataUrl: "data:text/plain;base64,IyBh",
          remember: "keep",
        },
        {
          type: "image",
          id: "c",
          filename: "plan.docx",
          mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          dataUrl: docx,
        },
        { type: "image", id: "d", filename: "big.pdf", mime: "application/pdf", dataUrl: pdf, remember: "send" },
        {
          type: "image",
          id: "e",
          filename: "shot.png",
          mime: "image/png",
          dataUrl: "data:image/png;base64,AAA",
          remember: "keep",
        },
      ],
      text: "read these",
      messageID: "msg_1",
      sessionID: "ses_1",
      sessionDirectory: "/repo",
    })
    const parts = result.requestParts.slice(1)
    const markers = parts.flatMap((part, index) =>
      part.type === "text" ? [{ index, value: part.metadata?.["vector.memory.remember"], text: part.text }] : [],
    )
    expect(markers.map((item) => item.value)).toEqual([
      { mode: "instead", part: parts[0]!.id },
      { mode: "keep", part: parts[2]!.id },
      { mode: "instead", part: parts[4]!.id },
    ])
    expect(markers.every((item) => item.text === "")).toBe(true)
    // Each marker follows the file it names, and every attachment is still a file part.
    expect(markers.map((item) => item.index)).toEqual([1, 3, 5])
    expect(parts.filter((part) => part.type === "file")).toHaveLength(5)
    expect(result.optimisticParts).toHaveLength(result.requestParts.length)
  })

  test("keeps multiple uploaded attachments in order", () => {
    const result = buildRequestParts({
      prompt: [{ type: "text", content: "check these", start: 0, end: 11 }],
      context: [],
      images: [
        { type: "image", id: "img_1", filename: "a.png", mime: "image/png", dataUrl: "data:image/png;base64,AAA" },
        {
          type: "image",
          id: "img_2",
          filename: "b.pdf",
          mime: "application/pdf",
          dataUrl: "data:application/pdf;base64,BBB",
        },
      ],
      text: "check these",
      messageID: "msg_multi",
      sessionID: "ses_multi",
      sessionDirectory: "/repo",
    })

    const files = result.requestParts.filter((part) => part.type === "file" && part.url.startsWith("data:"))

    expect(files).toHaveLength(2)
    expect(files.map((part) => (part.type === "file" ? part.filename : ""))).toEqual(["a.png", "b.pdf"])
  })

  test("tells this computer's own engine where an attached file lies, and any other server its name only", () => {
    const sourcePath = "C:\\Users\\Luke\\AppData\\Roaming\\ai.vector.desktop.beta\\vector.global.dat"
    const sent = (paths?: boolean, takenBack = false) =>
      buildRequestParts({
        prompt: [],
        context: [],
        images: [
          {
            type: "image",
            id: "img_external",
            // Undo and the history give a message back as this computer's engine kept it: the path is the name.
            ...(takenBack ? { filename: sourcePath } : { filename: "vector.global.dat", sourcePath }),
            mime: "text/plain",
            dataUrl: "data:text/plain;base64,AAA",
          },
        ],
        text: "inspect this",
        messageID: "msg_external",
        sessionID: "ses_external",
        sessionDirectory: "C:\\Repos\\sst\\vector",
        paths,
      })

    for (const takenBack of [false, true]) {
      const name = (paths?: boolean) =>
        sent(paths, takenBack).requestParts.find((part) => part.type === "file")?.filename
      expect(name(true)).toBe(sourcePath)
      expect(name(false)).toBe("vector.global.dat")
      expect(JSON.stringify(sent(undefined, takenBack))).not.toContain("Luke")
    }
  })

  test("preserves reference aliases as directory file parts", () => {
    const result = buildRequestParts({
      prompt: [
        {
          type: "file",
          path: "/repo/../docs",
          content: "@docs",
          start: 0,
          end: 5,
          mime: "application/x-directory",
          filename: "docs",
        },
      ],
      context: [],
      images: [],
      text: "@docs",
      messageID: "msg_reference",
      sessionID: "ses_reference",
      sessionDirectory: "/repo/app",
    })

    const filePart = result.requestParts.find((part) => part.type === "file")
    expect(filePart).toBeDefined()
    if (filePart?.type === "file") {
      expect(filePart.mime).toBe("application/x-directory")
      expect(filePart.filename).toBe("docs")
      expect(filePart.url).toBe("file:///repo/../docs")
      expect(filePart.source?.type).toBe("file")
      if (filePart.source?.type === "file") {
        expect(filePart.source.path).toBe("/repo/../docs")
        expect(filePart.source.text.value).toBe("@docs")
      }
    }
  })

  test("deduplicates context files when prompt already includes same path", () => {
    const prompt: Prompt = [{ type: "file", path: "src/foo.ts", content: "@src/foo.ts", start: 0, end: 11 }]

    const result = buildRequestParts({
      prompt,
      context: [
        { key: "ctx:dup", type: "file", path: "src/foo.ts" },
        { key: "ctx:comment", type: "file", path: "src/foo.ts", comment: "focus here" },
      ],
      images: [],
      text: "@src/foo.ts",
      messageID: "msg_2",
      sessionID: "ses_2",
      sessionDirectory: "/repo",
    })

    const fooFiles = result.requestParts.filter(
      (part) => part.type === "file" && part.url.startsWith("file:///repo/src/foo.ts"),
    )
    const synthetic = result.requestParts.filter((part) => part.type === "text" && part.synthetic)

    expect(fooFiles).toHaveLength(2)
    expect(synthetic).toHaveLength(1)
  })

  test("adds file parts for @mentions inside comment text", () => {
    const result = buildRequestParts({
      prompt: [{ type: "text", content: "look", start: 0, end: 4 }],
      context: [
        {
          key: "ctx:comment-mention",
          type: "file",
          path: "src/review.ts",
          comment: "Compare with @src/shared.ts and @src/review.ts.",
        },
      ],
      images: [],
      text: "look",
      messageID: "msg_comment_mentions",
      sessionID: "ses_comment_mentions",
      sessionDirectory: "/repo",
    })

    const files = result.requestParts.filter((part) => part.type === "file")
    expect(files).toHaveLength(2)
    expect(files.some((part) => part.type === "file" && part.url === "file:///repo/src/review.ts")).toBe(true)
    expect(files.some((part) => part.type === "file" && part.url === "file:///repo/src/shared.ts")).toBe(true)
  })

  test("sends a comment on a plan step as a note that names the step, and no file", () => {
    const plan = { step: "step-3", number: 3, title: "Show a note on the finding card" }
    const result = buildRequestParts({
      prompt: [{ type: "text", content: "look", start: 0, end: 4 }],
      context: [{ key: "ctx:plan", type: "file", path: "Plan · Step 3", comment: "Use @src/words.ts", plan }],
      images: [],
      text: "look",
      messageID: "msg_plan_comment",
      sessionID: "ses_plan_comment",
      sessionDirectory: "/repo",
    })
    expect(result.requestParts.filter((part) => part.type === "file" && part.url.includes("Plan"))).toEqual([])
    const note = result.requestParts.find((part) => part.type === "text" && part.synthetic)
    expect(note).toMatchObject({ metadata: { vectorComment: { comment: "Use @src/words.ts", plan } } })
    expect(note?.type === "text" && note.text).toContain(
      'step 3 of the plan (id step-3, "Show a note on the finding card")',
    )
  })

  test("handles Windows paths correctly (simulated on macOS)", () => {
    const prompt: Prompt = [{ type: "file", path: "src\\foo.ts", content: "@src\\foo.ts", start: 0, end: 11 }]

    const result = buildRequestParts({
      prompt,
      context: [],
      images: [],
      text: "@src\\foo.ts",
      messageID: "msg_win_1",
      sessionID: "ses_win_1",
      sessionDirectory: "D:\\projects\\myapp", // Windows path
    })

    // Should create valid file URLs
    const filePart = result.requestParts.find((part) => part.type === "file")
    expect(filePart).toBeDefined()
    if (filePart?.type === "file") {
      // URL should be parseable
      expect(() => new URL(filePart.url)).not.toThrow()
      // Should not have encoded backslashes in wrong place
      expect(filePart.url).not.toContain("%5C")
      // Should have normalized to forward slashes
      expect(filePart.url).toContain("/src/foo.ts")
    }
  })

  test("handles Windows absolute path with special characters", () => {
    const prompt: Prompt = [{ type: "file", path: "file#name.txt", content: "@file#name.txt", start: 0, end: 14 }]

    const result = buildRequestParts({
      prompt,
      context: [],
      images: [],
      text: "@file#name.txt",
      messageID: "msg_win_2",
      sessionID: "ses_win_2",
      sessionDirectory: "C:\\Users\\test\\Documents", // Windows path
    })

    const filePart = result.requestParts.find((part) => part.type === "file")
    expect(filePart).toBeDefined()
    if (filePart?.type === "file") {
      // URL should be parseable
      expect(() => new URL(filePart.url)).not.toThrow()
      // Special chars should be encoded
      expect(filePart.url).toContain("file%23name.txt")
      // Should have Windows drive letter properly encoded
      expect(filePart.url).toMatch(/file:\/\/\/[A-Z]:/)
    }
  })

  test("handles Linux absolute paths correctly", () => {
    const prompt: Prompt = [{ type: "file", path: "src/app.ts", content: "@src/app.ts", start: 0, end: 10 }]

    const result = buildRequestParts({
      prompt,
      context: [],
      images: [],
      text: "@src/app.ts",
      messageID: "msg_linux_1",
      sessionID: "ses_linux_1",
      sessionDirectory: "/home/user/project",
    })

    const filePart = result.requestParts.find((part) => part.type === "file")
    expect(filePart).toBeDefined()
    if (filePart?.type === "file") {
      // URL should be parseable
      expect(() => new URL(filePart.url)).not.toThrow()
      // Should be a normal Unix path
      expect(filePart.url).toBe("file:///home/user/project/src/app.ts")
    }
  })

  test("handles macOS paths correctly", () => {
    const prompt: Prompt = [{ type: "file", path: "README.md", content: "@README.md", start: 0, end: 9 }]

    const result = buildRequestParts({
      prompt,
      context: [],
      images: [],
      text: "@README.md",
      messageID: "msg_mac_1",
      sessionID: "ses_mac_1",
      sessionDirectory: "/Users/kelvin/Projects/vector",
    })

    const filePart = result.requestParts.find((part) => part.type === "file")
    expect(filePart).toBeDefined()
    if (filePart?.type === "file") {
      // URL should be parseable
      expect(() => new URL(filePart.url)).not.toThrow()
      // Should be a normal Unix path
      expect(filePart.url).toBe("file:///Users/kelvin/Projects/vector/README.md")
    }
  })

  test("handles context files with Windows paths", () => {
    const prompt: Prompt = []

    const result = buildRequestParts({
      prompt,
      context: [
        { key: "ctx:1", type: "file", path: "src\\utils\\helper.ts" },
        { key: "ctx:2", type: "file", path: "test\\unit.test.ts", comment: "check tests" },
      ],
      images: [],
      text: "test",
      messageID: "msg_win_ctx",
      sessionID: "ses_win_ctx",
      sessionDirectory: "D:\\workspace\\app",
    })

    const fileParts = result.requestParts.filter((part) => part.type === "file")
    expect(fileParts).toHaveLength(2)

    // All file URLs should be valid
    fileParts.forEach((part) => {
      if (part.type === "file") {
        expect(() => new URL(part.url)).not.toThrow()
        expect(part.url).not.toContain("%5C") // No encoded backslashes
      }
    })
  })

  test("handles absolute Windows paths (user manually specifies full path)", () => {
    const prompt: Prompt = [
      { type: "file", path: "D:\\other\\project\\file.ts", content: "@D:\\other\\project\\file.ts", start: 0, end: 25 },
    ]

    const result = buildRequestParts({
      prompt,
      context: [],
      images: [],
      text: "@D:\\other\\project\\file.ts",
      messageID: "msg_abs",
      sessionID: "ses_abs",
      sessionDirectory: "C:\\current\\project",
    })

    const filePart = result.requestParts.find((part) => part.type === "file")
    expect(filePart).toBeDefined()
    if (filePart?.type === "file") {
      // Should handle absolute path that differs from sessionDirectory
      expect(() => new URL(filePart.url)).not.toThrow()
      expect(filePart.url).toContain("/D:/other/project/file.ts")
    }
  })

  test("handles selection with query parameters on Windows", () => {
    const prompt: Prompt = [
      {
        type: "file",
        path: "src\\App.tsx",
        content: "@src\\App.tsx",
        start: 0,
        end: 11,
        selection: { startLine: 10, startChar: 0, endLine: 20, endChar: 5 },
      },
    ]

    const result = buildRequestParts({
      prompt,
      context: [],
      images: [],
      text: "@src\\App.tsx",
      messageID: "msg_sel",
      sessionID: "ses_sel",
      sessionDirectory: "C:\\project",
    })

    const filePart = result.requestParts.find((part) => part.type === "file")
    expect(filePart).toBeDefined()
    if (filePart?.type === "file") {
      // Should have query parameters
      expect(filePart.url).toContain("?start=10&end=20")
      // Should be valid URL
      expect(() => new URL(filePart.url)).not.toThrow()
      // Query params should parse correctly
      const url = new URL(filePart.url)
      expect(url.searchParams.get("start")).toBe("10")
      expect(url.searchParams.get("end")).toBe("20")
    }
  })

  test("handles file paths with dots and special segments on Windows", () => {
    const prompt: Prompt = [
      { type: "file", path: "..\\..\\shared\\util.ts", content: "@..\\..\\shared\\util.ts", start: 0, end: 21 },
    ]

    const result = buildRequestParts({
      prompt,
      context: [],
      images: [],
      text: "@..\\..\\shared\\util.ts",
      messageID: "msg_dots",
      sessionID: "ses_dots",
      sessionDirectory: "C:\\projects\\myapp\\src",
    })

    const filePart = result.requestParts.find((part) => part.type === "file")
    expect(filePart).toBeDefined()
    if (filePart?.type === "file") {
      // Should be valid URL
      expect(() => new URL(filePart.url)).not.toThrow()
      // Should preserve .. segments (backend normalizes)
      expect(filePart.url).toContain("/..")
    }
  })

  test("adds hidden task intelligence without changing visible prompt text", () => {
    const built = buildRequestParts({
      prompt: [{ type: "text", content: "Fix the login", start: 0, end: 13 }],
      context: [],
      images: [],
      text: "Fix the login",
      syntheticSlots: 1,
      messageID: "msg_intelligence",
      sessionID: "ses_intelligence",
      sessionDirectory: "/repo",
    })
    const result = withSyntheticText(built, [
      "<vector_task_intelligence>Inspect auth.ts first.</vector_task_intelligence>",
    ])

    expect(result[0]).toMatchObject({ type: "text", text: "Fix the login" })
    expect(result[1]).toMatchObject({
      type: "text",
      synthetic: true,
      text: "<vector_task_intelligence>Inspect auth.ts first.</vector_task_intelligence>",
    })
  })

  test("lines asked to be redone carry their diff to the agent and their label to the timeline", () => {
    const selection = { startLine: 3, startChar: 0, endLine: 4, endChar: 0 }
    const diff = "@@ -3,1 +3,2 @@\n-old\n+```ts\n+new"
    const built = buildRequestParts({
      prompt: [{ type: "text", content: "make it shorter", start: 0, end: 15 }],
      context: [
        { key: "ctx:redo", type: "file", path: "src/a.ts", selection, comment: "Redo this part", diff },
        { key: "ctx:note", type: "file", path: "src/a.ts", selection, comment: "Why this?" },
      ],
      images: [],
      text: "make it shorter",
      messageID: "msg_redo",
      sessionID: "ses_redo",
      sessionDirectory: "/repo",
    })
    const [typed, redo, file, note] = built.requestParts
    expect(typed).toMatchObject({ type: "text", text: "make it shorter" })
    expect(redo).toMatchObject({
      type: "text",
      synthetic: true,
      metadata: { vectorComment: { path: "src/a.ts", selection, comment: "Redo this part" } },
    })
    const said = redo.type === "text" ? redo.text : ""
    expect(said).toContain("at lines 3 through 4 of src/a.ts. ")
    // Fenced by more backticks than the code itself has.
    expect(said).toEndWith(`\n\`\`\`\`diff\n${diff}\n\`\`\`\``)
    expect(file).toMatchObject({ type: "file", url: "file:///repo/src/a.ts?start=3&end=4" })
    expect(note).toMatchObject({ type: "text", text: expect.stringContaining("following comment regarding") })
  })

  test("a comment on the old side of a diff says its lines are numbered as before the change", () => {
    const sent = (range: SelectedLineRange) => {
      const parts = buildRequestParts({
        prompt: [{ type: "text", content: "look", start: 0, end: 4 }],
        context: [
          {
            key: "ctx:old",
            type: "file",
            path: "src/a.ts",
            selection: selectionFromLines(range),
            comment: "Why?",
            preview: "the removed text",
          },
        ],
        images: [],
        text: "look",
        messageID: "msg_old_side",
        sessionID: "ses_old_side",
        sessionDirectory: "/repo",
      }).requestParts
      return {
        note: parts.flatMap((part) => (part.type === "text" && part.synthetic ? [part.text] : [])),
        files: parts.flatMap((part) => (part.type === "file" ? [part.url] : [])),
      }
    }

    const plain = "The user made the following comment regarding line 2 of src/a.ts: Why?"
    expect(sent({ start: 2, end: 2 }).note).toEqual([plain])
    expect(sent({ start: 2, end: 2, side: "additions" }).note).toEqual([plain])

    const old = sent({ start: 4, end: 2, side: "deletions" })
    expect(old.note).toEqual([
      "The user made the following comment regarding lines 2 through 4 of src/a.ts as it was before the change, on the side of the diff that shows removed lines; what is attached is the file as it is now and can differ: Why?",
    ])
    expect(old.files).toEqual(["file:///repo/src/a.ts?start=2&end=4"])
    // The transcript reads the file's name back from the note when the message came without its metadata.
    expect(parseCommentNote(old.note[0])).toMatchObject({ path: "src/a.ts", comment: "Why?" })
    expect(parseCommentNote(plain)).toMatchObject({ path: "src/a.ts", comment: "Why?" })
  })

  test("adds instructions after the build without changing the ids already shown", () => {
    const built = buildRequestParts({
      prompt: [{ type: "text", content: "what is this", start: 0, end: 12 }],
      context: [],
      images: [
        { type: "image", id: "img_1", filename: "image.png", mime: "image/png", dataUrl: "data:image/png;base64,AAA" },
      ],
      text: "what is this",
      syntheticSlots: 2,
      messageID: "msg_slots",
      sessionID: "ses_slots",
      sessionDirectory: "/repo",
    })
    const shown = built.optimisticParts.map((part) => part.id)

    const sent = withSyntheticText(built, ["first note", "  ", "second note"])

    expect(sent.filter((part) => !(part.type === "text" && part.synthetic)).map((part) => part.id)).toEqual(shown)
    expect(sent.map((part) => (part.type === "text" && part.synthetic ? part.text : part.type))).toEqual([
      "text",
      "first note",
      "second note",
      "file",
    ])
    // Stored parts are ordered by id, so the notes have to sort between the text and the image.
    const ids = sent.map((part) => part.id)
    expect(ids).toEqual([...ids].sort())
    expect(withSyntheticText(built, [])).toBe(built.requestParts)
  })
})

describe("typedMention", () => {
  test("is an @ at the start of a word, with what stands behind it", () => {
    expect(typedMention("@")).toEqual({ query: "", start: 0 })
    expect(typedMention("see @src/a.ts")).toEqual({ query: "src/a.ts", start: 4 })
    expect(typedMention("two\n(@types/react@18")).toEqual({ query: "types/react@18", start: 5 })
    expect(typedMention("ask sam@example.com about @model")).toEqual({ query: "model", start: 26 })
    expect(typedMention("看看@模型")).toEqual({ query: "模型", start: 2 })
    expect(typedMention("see @src/a.ts now")).toBeUndefined()
  })

  test("is none inside an address, a version or a page's path", () => {
    for (const text of [
      "clone git@github.com:acme/app.git",
      "write to sam@example.com",
      "pin react@18.2.0",
      "read https://example.com/@sam/post",
      "first.last+list@",
      "josé@example.com",
    ])
      expect(typedMention(text), text).toBeUndefined()
  })
})
