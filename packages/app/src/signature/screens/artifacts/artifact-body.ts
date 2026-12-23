// Loads what an artifact shows. Everything here is untrusted: a body is only ever text for the sanitised Markdown and
// source views, or a data URL for an <img>, where an SVG's scripts and outside files cannot run.
import type { Artifact } from "@vectordevai/schema/artifact"
import type { MemoryResearchDetail, Part, VectorClient } from "@vectordevai/sdk/v2/client"
import { captureApi, capturePageInput, toBase64, type CaptureInput, type FileContent } from "./page-assets"
import { extension, isPlainSvg, titleOf } from "./artifacts-model"

export type Body =
  | { type: "image"; url: string }
  | { type: "markdown"; text: string }
  // `reason` says why a page shows its source: this window cannot draw pages, or drawing this one failed.
  | { type: "source"; text: string; reason?: "failed" | "desktop" }
  | { type: "report"; detail: MemoryResearchDetail }
  | { type: "none"; reason: "missing" | "large" | "pdf" | "offline" | "unavailable" }

export const MAX_PREVIEW = 5 * 1024 * 1024
/** Longer Markdown shows as text. */
export const MAX_MARKDOWN = 256 * 1024
const MAX_TAGS = 400
const MAX_MATH = 200

/**
 * Whether the HTML and the mathematics in this Markdown may be drawn in this window. Cleaning HTML takes time that grows
 * with the square of its tags, and a style on one can ask for effects that take the window minutes. The Markdown itself
 * is tried out first (markdown-trial.ts).
 */
export function isPlainMarkdown(text: string) {
  if (text.length > MAX_MARKDOWN) return false
  if ((text.match(/\\[([]|\$\$/g)?.length ?? 0) > MAX_MATH) return false
  const tags = text.match(/<\s{0,20}[a-z/!?]/gi)?.length ?? 0
  if (tags > MAX_TAGS) return false
  return tags === 0 || !/style\s{0,20}=/i.test(text) || !/filter|mask|shadow|clip|blend|animation|&#|\\/i.test(text)
}

const KEEP = 30
const AT_ONCE = 4

const IMAGES: Record<string, string> = {
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
}

export type BodySource = {
  client(): VectorClient
  /** A loaded part, when the message is in the open session. */
  part(messageID: string, partID: string): Part | undefined
  /** A file's text has arrived: the pane takes the title in it. */
  text(item: Artifact.Info, text: string): void
  /** Whether the Markdown renderer gets through this text in a moment (markdown-trial.ts). */
  readsQuickly(text: string, signal: AbortSignal): Promise<boolean>
}

export type BodyLoader = ReturnType<typeof createBodyLoader>

export function createBodyLoader(source: BodySource) {
  const kept = new Map<string, Body>()
  const running = new Map<string, { promise: Promise<Body>; abort: AbortController; users: number }>()
  const slots = { free: AT_ONCE, waiting: [] as (() => void)[] }
  // Pages with the same content are drawn once.
  const drawn = new Map<string, Body>()

  // The time is part of the key, so a rewritten file is read again.
  const keyOf = (item: Artifact.Info) => `${item.id}\n${item.updated}`

  const remember = (key: string, body: Body) => {
    kept.delete(key)
    kept.set(key, body)
    const oldest = kept.keys().next().value
    if (kept.size > KEEP && oldest !== undefined) kept.delete(oldest)
  }

  const slot = async <T>(signal: AbortSignal, run: () => Promise<T>) => {
    if (slots.free > 0) slots.free -= 1
    else await new Promise<void>((resolve) => slots.waiting.push(resolve))
    try {
      signal.throwIfAborted()
      return await run()
    } finally {
      const next = slots.waiting.shift()
      if (next) next()
      else slots.free += 1
    }
  }

  const image = async (item: Artifact.Info, partID: string, signal: AbortSignal): Promise<Body> => {
    const loaded = source.part(item.messageID, partID)
    const part =
      loaded ??
      (
        await source
          .client()
          .session.message({ sessionID: item.sessionID, messageID: item.messageID }, { throwOnError: true, signal })
      ).data.parts.find((entry) => entry.id === partID)
    const file =
      part?.type === "tool" && part.state.status === "completed"
        ? part.state.attachments?.find((entry) => entry.mime.startsWith("image/"))
        : undefined
    // Only a picture carried in the message itself: an address here would make the app fetch it.
    if (!file || !/^data:image\/(?:png|jpeg|webp|gif);base64,/.test(file.url))
      return { type: "none", reason: "missing" }
    return { type: "image", url: file.url }
  }

  const read = async (path: string, signal: AbortSignal): Promise<FileContent | undefined> =>
    (await source.client().file.read({ path }, { throwOnError: true, signal })).data

  const file = async (item: Artifact.Info, path: string, signal: AbortSignal): Promise<Body> => {
    if (item.source.type !== "file") return { type: "none", reason: "missing" }
    const type = extension(path)
    if (item.source.exists === false) return { type: "none", reason: "missing" }
    if (type === "pdf") return { type: "none", reason: "pdf" }
    if ((item.source.size ?? 0) > MAX_PREVIEW) return { type: "none", reason: "large" }
    // The engine answers a missing file with empty text, so without its list the folder says which one this is.
    if (item.source.exists === undefined && !(await exists(path, signal))) return { type: "none", reason: "missing" }
    const content = await read(path, signal)
    if (!content) return { type: "none", reason: "missing" }
    const bytes = content.encoding === "base64" ? (content.content.length * 3) / 4 : content.content.length
    if (bytes > MAX_PREVIEW) return { type: "none", reason: "large" }
    const svg = type === "svg" ? textOf(content) : undefined
    if (svg !== undefined && !isPlainSvg(svg))
      return drawnPage(
        {
          html: '<!doctype html><style>body{margin:0;background:#161519}img{display:block;max-width:100%}</style><img src="diagram.svg">',
          width: 1024,
          assets: { "diagram.svg": { mime: "image/svg+xml", base64: toBase64(content) } },
        },
        svg,
      )
    const mime = IMAGES[type]
    if (mime) return { type: "image", url: `data:${mime};base64,${toBase64(content)}` }
    if (content.type === "binary") return { type: "none", reason: "unavailable" }
    source.text(item, content.content)
    if (item.kind === "page") return page(path, content.content, signal)
    if (type === "md" && isPlainMarkdown(content.content)) {
      const quick = await source.readsQuickly(content.content, signal)
      signal.throwIfAborted()
      if (quick) return { type: "markdown", text: content.content }
    }
    return { type: "source", text: content.content }
  }

  const page = async (path: string, html: string, signal: AbortSignal): Promise<Body> => {
    if (!captureApi()) return { type: "source", text: html, reason: "desktop" }
    const input = await capturePageInput({
      path,
      html,
      title: titleOf("page", html),
      signal,
      // A page often names files that are not there; it is drawn without them.
      read: (name) => read(name, signal).catch(() => undefined),
    })
    signal.throwIfAborted()
    return drawnPage(input, html)
  }

  /** The desktop's picture of a page or a diagram, or its text where there is none. */
  const drawnPage = async (input: CaptureInput, text: string): Promise<Body> => {
    const capture = captureApi()
    if (!capture) return { type: "source", text, reason: "desktop" }
    const key = await digest(JSON.stringify(input))
    const before = drawn.get(key)
    if (before) return before
    const result = await capture(input).catch(() => ({ ok: false as const }))
    if (!result.ok || !result.png.startsWith("data:image/png;base64,"))
      return { type: "source", text, reason: "failed" }
    const body: Body = { type: "image", url: result.png }
    drawn.set(key, body)
    const oldest = drawn.keys().next().value
    if (drawn.size > KEEP && oldest !== undefined) drawn.delete(oldest)
    return body
  }

  const exists = async (path: string, signal: AbortSignal) => {
    const folder = path.split("/").slice(0, -1).join("/")
    const listed = await source.client().file.list({ path: folder || "." }, { throwOnError: false, signal })
    return !!listed.data?.some((entry) => entry.type === "file" && entry.name === path.split("/").at(-1))
  }

  const fetchBody = async (item: Artifact.Info, signal: AbortSignal): Promise<Body> => {
    if (item.source.type === "part") return image(item, item.partID, signal)
    if (item.source.type === "url") return image(item, item.source.shotPartID, signal)
    if (item.source.type === "file") return file(item, item.source.path, signal)
    const report = await source
      .client()
      .memory.research.get({ runID: item.source.runID }, { throwOnError: true, signal })
    return report.data.report ? { type: "report", detail: report.data } : { type: "none", reason: "missing" }
  }

  return {
    /** A body loaded before and still kept. */
    peek: (item: Artifact.Info) => kept.get(keyOf(item)),
    /** Loads a body once for everyone who asks; it stops when the last of them has gone. Rejects only when stopped.
     * `again` reads it anew: a file can change with nothing in the chat to show for it. */
    load(item: Artifact.Info, signal: AbortSignal, again = false): Promise<Body> {
      const key = keyOf(item)
      const done = again ? undefined : kept.get(key)
      if (done) {
        remember(key, done)
        return Promise.resolve(done)
      }
      const start = () => {
        const abort = new AbortController()
        const promise = slot(abort.signal, () => fetchBody(item, abort.signal))
          .then((body) => {
            // A drawing can fail because the computer was busy, so the next look tries again.
            if (body.type !== "source" || body.reason !== "failed") remember(key, body)
            return body
          })
          .catch((error: unknown): Body => {
            if (abort.signal.aborted) throw error
            // Not kept, so the next look tries again.
            return { type: "none", reason: globalThis.navigator?.onLine === false ? "offline" : "unavailable" }
          })
          .finally(() => running.get(key)?.abort === abort && running.delete(key))
        const entry = { promise, abort, users: 0 }
        running.set(key, entry)
        return entry
      }
      const entry = running.get(key) ?? start()
      entry.users += 1
      signal.addEventListener(
        "abort",
        () => {
          entry.users -= 1
          if (entry.users > 0) return
          if (running.get(key) === entry) running.delete(key)
          entry.abort.abort()
        },
        { once: true },
      )
      return entry.promise
    },
    /** A file's bytes for a download, whatever its size. */
    async file(path: string) {
      const content = (await source.client().file.read({ path }, { throwOnError: true })).data
      const bytes =
        content.encoding === "base64"
          ? Uint8Array.from(atob(content.content), (char) => char.charCodeAt(0))
          : new TextEncoder().encode(content.content)
      // Never the file's own type: the browser saves it and must not open a page the agent wrote.
      return new Blob([bytes], { type: "application/octet-stream" })
    },
  }
}

function textOf(content: FileContent) {
  if (content.encoding !== "base64") return content.content
  return new TextDecoder().decode(Uint8Array.from(atob(content.content), (char) => char.charCodeAt(0)))
}

export function imageBlob(url: string) {
  const [head, data] = url.split(",", 2)
  const bytes = Uint8Array.from(atob(data ?? ""), (char) => char.charCodeAt(0))
  return new Blob([bytes], { type: /^data:([^;]+)/.exec(head ?? "")?.[1] ?? "application/octet-stream" })
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.click()
  // The click's default action reads the address after this returns.
  setTimeout(() => URL.revokeObjectURL(url), 1_000)
}

async function digest(text: string) {
  // Without a secure context there is no hash; the text itself is as good a key.
  if (!globalThis.crypto?.subtle) return text
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("")
}
