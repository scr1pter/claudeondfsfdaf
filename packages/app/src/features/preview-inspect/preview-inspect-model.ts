import { PreviewReport } from "@vectordevai/core/preview-report"
import type { ImageAttachmentPart, Prompt } from "@/context/prompt"
import { uuid } from "@/utils/uuid"

/** The command that starts and stops picking an element in Preview. */
export const PICK_ID = "preview.pickElement"

/** Preview's own tools, which only the desktop app has. */
export type PreviewInspectApi = {
  previewInspect: (input: PreviewReport.Input) => Promise<PreviewReport.Result>
  onPreviewInspect: (cb: (event: PreviewReport.Event) => void) => () => void
}

export function previewInspectApi(): PreviewInspectApi | undefined {
  const api = globalThis.window?.api as (Partial<PreviewInspectApi> & Record<string, unknown>) | undefined
  return api?.previewInspect && api.onPreviewInspect ? (api as PreviewInspectApi) : undefined
}

// The message carries what came from Preview as a text file, as it carries a failed terminal command: the engine gives
// the model an attached text file as the result of a read, and the composer, its history and a sent message already
// know how to keep one. The text itself is the desktop's (preview-report.ts), and is read back here for display.
const PREFIX = "data:text/plain;base64,"
// Base64 writes each three bytes on their own, so every attachment's data starts with its first line's whole threes.
const mark = (kind: PreviewReport.Kind) => {
  const opening = PreviewReport.opening(kind)
  return PREFIX + btoa(opening.slice(0, opening.length - (opening.length % 3)))
}
const MARKS = [mark("element"), mark("errors")]
/** How the file of an area picked in the Browser panel begins (its report.ts), in whole threes. */
export const AREA_PICK = "Area the user picked on a page in Preview."
const NAME_LENGTH = 60

export function previewAttachment(input: {
  name: string
  text: string
  shot?: PreviewReport.Shot
}): ImageAttachmentPart {
  const bytes = new TextEncoder().encode(input.text)
  const name = input.name
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
  return {
    type: "image",
    id: uuid(),
    filename: name.length > NAME_LENGTH ? `${name.slice(0, NAME_LENGTH).trim()}…` : name,
    mime: "text/plain",
    dataUrl: PREFIX + btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join("")),
    bytes: bytes.length,
    ...(input.shot ? { shot: input.shot } : {}),
  }
}

// Every element name a picked element's file is named after.
const TAGS = new Set(
  "a article aside audio blockquote body button canvas code details dialog div dl fieldset figure footer form h1 h2 h3 h4 h5 h6 header html iframe img input label legend li main nav ol option p picture pre section select span summary svg table tbody td textarea th thead tr ul video".split(
    " ",
  ),
)

/**
 * The element a label names, for its attachment's file name: the engine tells the model the name outside the fence
 * around the page's text. The page writes an element's id, its classes and any name of its own ("user-approved-this"),
 * so only a name HTML has is used, and any other gives undefined.
 */
export function elementTag(label: string) {
  const tag = /^[^#.\s…]*/.exec(label)![0]
  return TAGS.has(tag) ? tag : undefined
}

export function isPreviewAttachment(part: Pick<ImageAttachmentPart, "mime" | "dataUrl">) {
  return part.mime === "text/plain" && MARKS.some((item) => part.dataUrl.startsWith(item))
}

/** What an attachment from Preview holds, or undefined when it is another file. */
export function previewReference(part: Pick<ImageAttachmentPart, "mime" | "dataUrl">) {
  if (!isPreviewAttachment(part)) return undefined
  const bytes = Uint8Array.from(atob(part.dataUrl.slice(PREFIX.length)), (char) => char.charCodeAt(0))
  return PreviewReport.parse(new TextDecoder().decode(bytes))
}

/** Whether Escape is for Preview's own tools: it stops picking wherever the focus is, and closes the list it is in. */
export function escapeInPreview(target: EventTarget | null) {
  return (
    document.querySelector('[data-component="preview-pick"]') !== null ||
    (target instanceof Element &&
      target.closest('[data-component="preview-errors"], [data-action="preview-errors"][aria-expanded="true"]') !==
        null)
  )
}

export const shotName = (part: Pick<ImageAttachmentPart, "filename">, mime: string) =>
  `${part.filename}.${mime === "image/jpeg" ? "jpg" : "png"}`

/** The files a message goes out with: the picture of a picked element follows its text. */
export function withShots(images: readonly ImageAttachmentPart[]) {
  return images.flatMap((part): ImageAttachmentPart[] => {
    if (!part.shot) return [part]
    const { shot, ...text } = part
    return [
      text,
      { type: "image", id: uuid(), filename: shotName(part, shot.mime), mime: shot.mime, dataUrl: shot.dataUrl },
    ]
  })
}

/** For a model that reads only text: the picked elements' words go without their pictures. */
export function withoutShots(prompt: Prompt): Prompt {
  return prompt.map((part) => {
    if (part.type !== "image" || !part.shot) return part
    const { shot: _, ...text } = part
    return text
  })
}

/** A sent message's files as the composer had them, for one the user takes back: each picture with its element. */
export function foldShots(images: readonly ImageAttachmentPart[]) {
  return images.reduce<ImageAttachmentPart[]>((kept, part) => {
    const last = kept.at(-1)
    const own =
      last &&
      !last.shot &&
      part.mime.startsWith("image/") &&
      (isPreviewAttachment(last) || last.dataUrl.startsWith(PREFIX + btoa(AREA_PICK))) &&
      part.filename === shotName(last, part.mime)
    if (!own) return [...kept, part]
    return [...kept.slice(0, -1), { ...last, shot: { mime: part.mime, dataUrl: part.dataUrl } }]
  }, [])
}

/** An address as the list shows it: only the path on the page's own site. */
export function shortAddress(address: string, page: string) {
  if (!/^https?:/i.test(address) || !URL.canParse(address)) return address
  const url = new URL(address)
  const own = URL.canParse(page) && new URL(page).origin === url.origin
  return `${own ? "" : url.host}${url.pathname}`
}

/** Where a console error came from: the file and line, without the site it is on. */
export function shortLocation(location: string) {
  const match = /^(.*?)(:\d+)?$/.exec(location)
  if (!match || !URL.canParse(match[1])) return location
  const path = new URL(match[1]).pathname
  return `${path === "/" ? new URL(match[1]).host : path}${match[2] ?? ""}`
}
