import { describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createPromptAttachmentsCore } from "@/components/prompt-input/attachments"
import { createPromptState } from "@/context/prompt"

describe("prompt attachment session ownership", () => {
  test("adds an asynchronously read image to the session where the read started", async () => {
    await createRoot(async (dispose) => {
      const sessions = { A: createPromptState(), B: createPromptState() }
      let active: "A" | "B" = "A"
      const attachments = createPromptAttachmentsCore({
        capture: () => sessions[active].capture(),
        editor: () => document.createElement("div"),
      })
      const pending = attachments.addAttachment(new File([new Uint8Array(1024 * 1024)], "a.png", { type: "image/png" }))

      active = "B"
      await pending

      expect(images(sessions.A)).toHaveLength(1)
      expect(images(sessions.B)).toHaveLength(0)
      dispose()
    })
  })

  test("finishes the captured attachment after the active editor is removed", async () => {
    await createRoot(async (dispose) => {
      const prompt = createPromptState()
      let editor: HTMLDivElement | undefined = document.createElement("div")
      const attachments = createPromptAttachmentsCore({
        capture: prompt.capture,
        editor: () => editor,
      })
      const pending = attachments.addAttachment(new File([new Uint8Array(1024 * 1024)], "a.png", { type: "image/png" }))

      editor = undefined
      await pending

      expect(images(prompt)).toHaveLength(1)
      dispose()
    })
  })

  test("leaves the caret behind what was typed while the picture was read", async () => {
    await createRoot(async (dispose) => {
      const prompt = createPromptState()
      prompt.set([{ type: "text", content: "look", start: 0, end: 4 }], 4)
      const attachments = createPromptAttachmentsCore({
        capture: prompt.capture,
        editor: () => document.createElement("div"),
      })
      const pending = attachments.addAttachment(new File([new Uint8Array(1024 * 1024)], "a.png", { type: "image/png" }))

      prompt.set([{ type: "text", content: "look here", start: 0, end: 9 }], 9)
      await pending

      expect(images(prompt)).toHaveLength(1)
      expect(prompt.cursor()).toBe(9)
      dispose()
    })
  })

  test("keeps every file in a batch on the session where the batch started", async () => {
    await createRoot(async (dispose) => {
      const sessions = { A: createPromptState(), B: createPromptState() }
      let active: "A" | "B" = "A"
      const attachments = createPromptAttachmentsCore({
        capture: () => sessions[active].capture(),
        editor: () => document.createElement("div"),
      })
      const pending = attachments.addAttachments([
        new File([new Uint8Array(1024 * 1024)], "first.png", { type: "image/png" }),
        new File([new Uint8Array(1024 * 1024)], "second.png", { type: "image/png" }),
      ])

      active = "B"
      await pending

      expect(images(sessions.A)).toHaveLength(2)
      expect(images(sessions.B)).toHaveLength(0)
      dispose()
    })
  })

  test("keeps a delayed native clipboard image on the session where paste started", async () => {
    await createRoot(async (dispose) => {
      const sessions = { A: createPromptState(), B: createPromptState() }
      const read = Promise.withResolvers<File | null>()
      let active: "A" | "B" = "A"
      const attachments = createPromptAttachmentsCore({
        capture: () => sessions[active].capture(),
        editor: () => document.createElement("div"),
      })
      const pending = attachments.addClipboardAttachment(read.promise)

      active = "B"
      read.resolve(new File([new Uint8Array(1024 * 1024)], "clipboard.png", { type: "image/png" }))
      await pending

      expect(images(sessions.A)).toHaveLength(1)
      expect(images(sessions.B)).toHaveLength(0)
      dispose()
    })
  })
})

describe("what a message waits for", () => {
  const picture = (name: string) => new File([new Uint8Array(1024)], name, { type: "image/png" })
  const setup = () => {
    const sessions = { A: createPromptState(), B: createPromptState() }
    const page = { session: "A" as "A" | "B" }
    const attachments = createPromptAttachmentsCore({
      capture: () => sessions[page.session].capture(),
      editor: () => document.createElement("div"),
    })
    return { sessions, page, attachments }
  }

  test("every file on its way into this box, and no other one's", async () => {
    await createRoot(async (dispose) => {
      const { sessions, page, attachments } = setup()
      expect(attachments.preparing()).toBeUndefined()
      void attachments.addAttachments([picture("a.png"), picture("b.png")])
      page.session = "B"
      expect(attachments.preparing()).toBeUndefined()
      page.session = "A"
      expect(await attachments.preparing()).toBe(true)
      expect(images(sessions.A)).toHaveLength(2)
      expect(attachments.preparing()).toBeUndefined()
      dispose()
    })
  })

  test("a file that is still on its way when the message box is drawn again", async () => {
    await createRoot(async (dispose) => {
      const box = createPromptState()
      const drawn = () =>
        createPromptAttachmentsCore({ capture: box.capture, editor: () => document.createElement("div") })
      void drawn().addAttachments([picture("a.png")])
      const again = drawn()
      expect(await again.preparing()).toBe(true)
      expect(images(box)).toHaveLength(1)
      void drawn().addAttachments([new File([Uint8Array.of(0, 1, 2)], "a.bin")])
      expect(await again.preparing()).toBe(false)
      dispose()
    })
  })

  test("a file that could not be added is told, and an empty clipboard is none", async () => {
    await createRoot(async (dispose) => {
      const { attachments } = setup()
      void attachments.addAttachments([picture("a.png"), new File([Uint8Array.of(0, 1, 2)], "a.bin")])
      expect(await attachments.preparing()).toBe(false)
      void attachments.addClipboardAttachment(Promise.resolve(null))
      expect(await attachments.preparing()).toBe(true)
      expect(attachments.preparing()).toBeUndefined()
      dispose()
    })
  })
})

describe("prompt paste", () => {
  // A PNG signature plus one byte, so different seeds are different images and equal seeds are the same one.
  const png = (seed: number, name = "image.png", type = "image/png") =>
    new File([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, seed)], name, { type })

  const paste = (files: File[], text = "") =>
    ({
      clipboardData: {
        items: files.map((file) => ({ kind: "file", type: file.type, getAsFile: () => file })),
        types: [...(files.length ? ["Files"] : []), ...(text ? ["text/plain"] : [])],
        getData: (type: string) => (type === "text/plain" ? text : ""),
      },
      preventDefault: () => undefined,
      stopPropagation: () => undefined,
    }) as unknown as ClipboardEvent

  const setup = () => {
    const prompt = createPromptState()
    const typed: string[] = []
    const attachments = createPromptAttachmentsCore({
      capture: prompt.capture,
      editor: () => document.createElement("div"),
      addPart: (part) => {
        if (part.type === "text") typed.push(part.content)
        return true
      },
    })
    return { prompt, typed, attachments }
  }

  test("attaches a picture once when one paste carries it in two formats", async () => {
    await createRoot(async (dispose) => {
      const { prompt, attachments } = setup()

      await attachments.handlePaste(paste([png(1), png(1, "image.tiff", "image/tiff")]))

      expect(images(prompt)).toHaveLength(1)
      dispose()
    })
  })

  test("keeps different pictures from one paste and the same picture pasted again", async () => {
    await createRoot(async (dispose) => {
      const { prompt, attachments } = setup()

      await attachments.handlePaste(paste([png(1), png(2)]))
      await attachments.handlePaste(paste([png(1)]))

      expect(images(prompt)).toHaveLength(3)
      dispose()
    })
  })

  test("inserts the text copied with a picture unless it only names the file", async () => {
    await createRoot(async (dispose) => {
      const { prompt, typed, attachments } = setup()

      await attachments.handlePaste(paste([png(1)], "Q3 revenue\nlook at the red bar"))
      await attachments.handlePaste(paste([png(2, "shot.png")], "shot.png"))

      expect(typed).toEqual(["Q3 revenue\nlook at the red bar"])
      expect(images(prompt)).toHaveLength(2)
      dispose()
    })
  })
})

function images(prompt: ReturnType<typeof createPromptState>) {
  return prompt.current().filter((part) => part.type === "image")
}
