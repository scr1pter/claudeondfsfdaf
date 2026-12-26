import { onCleanup, onMount } from "solid-js"
import { makeEventListener } from "@solid-primitives/event-listener"
import { showToast } from "@/utils/toast"
import { type ContentPart, type ImageAttachmentPart, type usePrompt } from "@/context/prompt"
import { useLanguage } from "@/context/language"
import { uuid } from "@/utils/uuid"
import { getCursorPosition } from "./editor-dom"
import { attachmentMime } from "./files"
import { prepareImageForModel } from "./image-processing"
import { normalizePaste, pasteCaption, pasteMode } from "./paste"
import { documentKind, prose } from "./remember"

function dataUrl(file: Blob, mime: string) {
  return new Promise<string>((resolve) => {
    const reader = new FileReader()
    reader.addEventListener("error", () => resolve(""))
    reader.addEventListener("load", () => {
      const value = typeof reader.result === "string" ? reader.result : ""
      const idx = value.indexOf(",")
      if (idx === -1) {
        resolve(value)
        return
      }
      resolve(`data:${mime};base64,${value.slice(idx + 1)}`)
    })
    reader.readAsDataURL(file)
  })
}

type PromptTarget = Pick<ReturnType<ReturnType<typeof usePrompt>["capture"]>, "current" | "cursor" | "set">
type AttachmentTarget = { prompt: PromptTarget; cursor: number | undefined }

// Files that are read and turned into what a model takes, before they show in the box they go to.
const coming = new WeakMap<object, Set<Promise<boolean>>>()
/** Once the files on their way into this box are there: whether all of them came. Undefined when none is on its way. */
export const filesComing = (box: object): Promise<boolean> | undefined => {
  const files = coming.get(box)
  if (!files?.size) return
  // More can be added while the first ones are read.
  return Promise.all(files).then(async (came) => came.every(Boolean) && (await (filesComing(box) ?? true)))
}

type PromptAttachmentsCoreInput = {
  capture: () => PromptTarget
  editor: () => HTMLDivElement | undefined
  focusEditor?: () => void
  addPart?: (part: ContentPart) => boolean
  warn?: () => void
  imageError?: (error: unknown) => void
  readClipboardImage?: () => Promise<File | null>
  getPathForFile?: (file: File) => string
  /** Long pasted prose, which the composer offers to remember. */
  onProse?: (text: string) => void
}

type PromptAttachmentsInput = {
  prompt: ReturnType<typeof usePrompt>
  editor: () => HTMLDivElement | undefined
  isDialogActive: () => boolean
  setDraggingType: (type: "image" | "@mention" | null) => void
  focusEditor: () => void
  addPart: (part: ContentPart) => boolean
  readClipboardImage?: () => Promise<File | null>
  getPathForFile?: (file: File) => string
  onProse?: (text: string) => void
  /** Why a file did not come, for a message that waits for it. True when that message says it. */
  refused?: (why: string) => boolean
}

export function createPromptAttachmentsCore(input: PromptAttachmentsCoreInput) {
  const capture = (): AttachmentTarget | undefined => {
    const prompt = input.capture()
    const editor = input.editor()
    if (!editor) return undefined
    return { prompt, cursor: prompt.cursor() ?? getCursorPosition(editor) }
  }

  /** Noted from the paste or the drop on, so that Enter waits for it. */
  const track = <T>(target: AttachmentTarget | undefined, work: Promise<T>, came: (value: T) => boolean) => {
    if (!target) return work
    const files = coming.get(target.prompt) ?? new Set()
    coming.set(target.prompt, files)
    const file: Promise<boolean> = work.then(came, () => false).finally(() => files.delete(file))
    files.add(file)
    return work
  }

  // `seen` holds the prepared data URLs already attached by the same paste.
  const add = async (file: File, toast = true, target = capture(), seen?: Set<string>) => {
    if (!target) return false
    const mime = await attachmentMime(file)
    if (!mime) {
      if (toast) input.warn?.()
      return false
    }

    const prepared = await prepareImageForModel(file, mime).catch((error) => {
      input.imageError?.(error)
      return undefined
    })
    if (!prepared) return false

    const url = await dataUrl(prepared.blob, prepared.mime)
    if (!url) return false
    if (seen?.has(url)) return true
    seen?.add(url)

    const attachment: ImageAttachmentPart = {
      type: "image",
      id: uuid(),
      filename: file.name,
      sourcePath: input.getPathForFile?.(file) || undefined,
      mime: prepared.mime,
      dataUrl: url,
      bytes: file.size,
      // Models cannot read office files as they are, so these are remembered instead of sent, with Undo.
      ...(documentKind({ filename: file.name, mime: prepared.mime }) === "office"
        ? { remember: "instead" as const }
        : {}),
    }
    target.prompt.set([...target.prompt.current(), attachment], target.prompt.cursor() ?? target.cursor)
    return true
  }

  const addAttachment = (file: File) => {
    const target = capture()
    return track(target, add(file, true, target), (ok) => ok)
  }

  const addAttachments = (files: File[], toast = true, target = capture(), seen?: Set<string>) => {
    const work = async () => {
      const added: boolean[] = []
      for (const file of files) added.push(await add(file, false, target, seen))
      if (!added.includes(true) && files.length > 0 && toast) input.warn?.()
      return added
    }
    return track(target, work(), (added) => !added.includes(false)).then((added) => added.includes(true))
  }

  const addClipboardAttachment = (pending: Promise<File | null>, target = capture()) => {
    const work = async () => {
      const file = await pending
      // Nothing there: no file that could be missing from the message.
      if (!file) return undefined
      return add(file, true, target)
    }
    return track(target, work(), (added) => added !== false).then((added) => added === true)
  }

  const removeAttachment = (id: string) => {
    const target = input.capture()
    const current = target.current()
    const next = current.filter((part) => part.type !== "image" || part.id !== id)
    target.set(next, target.cursor())
  }

  const updateAttachment = (id: string, patch: Partial<Pick<ImageAttachmentPart, "remember" | "probe">>) => {
    const target = input.capture()
    const next = target
      .current()
      .map((part) => (part.type === "image" && part.id === id ? { ...part, ...patch } : part))
    target.set(next, target.cursor())
  }

  const handlePaste = async (event: ClipboardEvent) => {
    const clipboardData = event.clipboardData
    if (!clipboardData) return
    const target = capture()
    if (!target) return

    event.preventDefault()
    event.stopPropagation()

    const files = Array.from(clipboardData.items).flatMap((item) => {
      if (item.kind !== "file") return []
      const file = item.getAsFile()
      return file ? [file] : []
    })
    const plainText = clipboardData.getData("text/plain") ?? ""

    if (files.length > 0) {
      // Text copied together with a picture (a caption, a chart's title) goes in too, unless it only
      // names the pasted files. It goes in first, at the caret, and the attachments follow it.
      const caption = pasteCaption(plainText, files, Array.from(clipboardData.types ?? []))
      if (caption) insertText(caption)
      // One paste can carry the same picture twice, for example in two formats: attach it once.
      // Pasting it again later still adds another copy.
      await addAttachments(files, true, capture() ?? target, new Set())
      return
    }

    // Desktop: Browser clipboard has no images and no text, try platform's native clipboard for images
    if (input.readClipboardImage && !plainText) {
      if (await addClipboardAttachment(input.readClipboardImage(), target)) return
    }

    if (!plainText) return
    insertText(plainText)
  }

  const insertText = (plainText: string) => {
    const text = normalizePaste(plainText)
    if (prose(text)) input.onProse?.(text)

    const put = () => {
      if (input.addPart?.({ type: "text", content: text, start: 0, end: 0 })) return true
      input.focusEditor?.()
      return input.addPart?.({ type: "text", content: text, start: 0, end: 0 }) ?? false
    }

    if (pasteMode(text) === "manual") {
      put()
      return
    }

    const inserted = typeof document.execCommand === "function" && document.execCommand("insertText", false, text)
    if (inserted) return

    put()
  }

  return {
    addAttachment,
    addAttachments,
    addClipboardAttachment,
    removeAttachment,
    updateAttachment,
    handlePaste,
  }
}

// The old code editor has a message box of its own. The chat's stays behind it with the same draft, as narrow as it gets.
const editors = new Set<() => HTMLDivElement | undefined>()
const onScreen = () => [...editors].sort((a, b) => (b()?.offsetWidth ?? 0) - (a()?.offsetWidth ?? 0))[0]

export function createPromptAttachments(input: PromptAttachmentsInput) {
  const language = useLanguage()
  const attachments = createPromptAttachmentsCore({
    ...input,
    capture: input.prompt.capture,
    warn: () => {
      const description = language.t("prompt.toast.pasteUnsupported.description")
      if (input.refused?.(description)) return
      showToast({ title: language.t("prompt.toast.pasteUnsupported.title"), description })
    },
    imageError: (error) => {
      const description =
        error instanceof Error ? error.message : "Try a JPEG, PNG, WebP, GIF, AVIF, HEIC, TIFF, BMP, or SVG image."
      if (input.refused?.(description)) return
      showToast({
        title: "Image couldn't be prepared",
        description,
        variant: "error",
        duration: 8_000,
      })
    },
  })

  const handleGlobalDragOver = (event: DragEvent) => {
    if (input.isDialogActive()) return

    event.preventDefault()
    const hasFiles = event.dataTransfer?.types.includes("Files")
    const hasText = event.dataTransfer?.types.includes("text/plain")
    if (hasFiles) {
      input.setDraggingType("image")
    } else if (hasText) {
      input.setDraggingType("@mention")
    }
  }

  const handleGlobalDragLeave = (event: DragEvent) => {
    if (input.isDialogActive()) return
    if (!event.relatedTarget) {
      input.setDraggingType(null)
    }
  }

  const handleGlobalDrop = async (event: DragEvent) => {
    if (input.isDialogActive()) return

    event.preventDefault()
    input.setDraggingType(null)
    if (onScreen() !== input.editor) return

    const plainText = event.dataTransfer?.getData("text/plain")
    const filePrefix = "file:"
    if (plainText?.startsWith(filePrefix)) {
      const filePath = plainText.slice(filePrefix.length)
      input.focusEditor()
      input.addPart({ type: "file", path: filePath, content: "@" + filePath, start: 0, end: 0 })
      return
    }

    const dropped = event.dataTransfer?.files
    if (!dropped) return

    await attachments.addAttachments(Array.from(dropped))
  }

  editors.add(input.editor)
  onCleanup(() => editors.delete(input.editor))
  onMount(() => {
    makeEventListener(document, "dragover", handleGlobalDragOver)
    makeEventListener(document, "dragleave", handleGlobalDragLeave)
    makeEventListener(document, "drop", handleGlobalDrop)
  })

  return attachments
}
