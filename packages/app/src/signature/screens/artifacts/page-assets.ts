// Reads an HTML file and the relative files it names, for the desktop app to draw as a picture. The files come through
// the engine, which keeps reads inside the project; nothing here loads or runs any of them.
import { extension } from "./artifacts-model"

export type CaptureInput = { html: string; width: number; assets: Record<string, { mime: string; base64: string }> }
export type CaptureResult = { ok: true; png: string; height: number } | { ok: false }
export type FileContent = { type: "text" | "binary"; content: string; encoding?: "base64"; mimeType?: string }

export const MAX_FILES = 40
export const MAX_BYTES = 10 * 1024 * 1024

const MIMES: Record<string, string> = {
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
}

/** The desktop app's drawing call, or undefined in a browser window. */
export function captureApi() {
  const api = globalThis.window?.api as
    | { captureArtifact?: (input: CaptureInput) => Promise<CaptureResult> }
    | undefined
  return api?.captureArtifact
}

/** A file a page names: where the drawing window will ask for it, and where it is in the project. */
type Ref = { key: string; path: string }

/** Everything the desktop needs to draw the page at `path`: each file under the address the page will ask for. */
export async function capturePageInput(input: {
  path: string
  html: string
  title?: string
  read: (path: string) => Promise<FileContent | undefined>
  signal: AbortSignal
}): Promise<CaptureInput> {
  const assets: CaptureInput["assets"] = {}
  const budget = { files: 0, bytes: input.html.length }
  const load = async (refs: Ref[], nested: boolean): Promise<void> => {
    // One at a time: the limits hold exactly, and the pane's other reads are not crowded out.
    for (const ref of refs) {
      if (input.signal.aborted || Object.hasOwn(assets, ref.key) || budget.files >= MAX_FILES) continue
      const mime = MIMES[extension(ref.key)]
      if (!mime) continue
      budget.files += 1
      const content = await input.read(ref.path)
      if (!content?.content) continue
      const base64 = toBase64(content)
      const bytes = Math.ceil((base64.length * 3) / 4)
      if (budget.bytes + bytes > MAX_BYTES) continue
      budget.bytes += bytes
      assets[ref.key] = { mime, base64 }
      if (nested && mime === "text/css" && content.type === "text")
        await load(resolveAll(ref, styleFiles(content.content)), false)
    }
  }
  await load(resolveAll({ key: "index.html", path: input.path }, pageFiles(input.html)), true)
  return {
    html: input.html,
    assets,
    width: /(?:^|[^a-z])(?:phone|mobile)(?:[^a-z]|$)/i.test(`${input.path} ${input.title ?? ""}`) ? 390 : 1024,
  }
}

// Read off the text, in time that grows with its length: badly nested tags hold up a real parser for many seconds. A
// name this finds in a comment or a script costs one read at most; one it misses is a picture the page is drawn without.
const NAMING_TAG = /<(?:link|script|img|source|image|use)(?=[\s/])([^>]{0,4096})/gi
const NAMING_ATTRIBUTE =
  /(?<=[\s"'/])(srcset|src|href)\s{0,20}=\s{0,20}(?:"([^"]{0,2048})"|'([^']{0,2048})'|([^\s"'>]{1,1024}))/gi
const MAX_NAMES = 400

/** The files a page names. Nothing here loads or runs any of them. */
function pageFiles(html: string) {
  const tags = html.matchAll(NAMING_TAG).flatMap((tag) =>
    (tag[1] ?? "").matchAll(NAMING_ATTRIBUTE).flatMap((match) => {
      const value = (match[2] ?? match[3] ?? match[4] ?? "").replaceAll("&amp;", "&")
      if (match[1]?.toLowerCase() !== "srcset") return [value]
      return value.split(",").map((item) => item.trim().split(/\s+/)[0] ?? "")
    }),
  )
  return [...new Set([...tags.take(MAX_NAMES), ...styleFiles(html.replaceAll("&quot;", '"')).slice(0, MAX_NAMES)])]
}

// Bounded everywhere: a long hostile sheet must not make the pattern start over from each of its characters.
const STYLE_FILE =
  /url\(\s{0,20}(?:"([^"\n]{0,1024})"|'([^'\n]{0,1024})'|([^()"'\s]{1,1024}))\s{0,20}\)|@import\s{1,20}(?:"([^"\n]{0,1024})"|'([^'\n]{0,1024})')/gi
const MAX_CSS = 1024 * 1024

function styleFiles(css: string) {
  return [...css.slice(0, MAX_CSS).matchAll(STYLE_FILE)].map(
    (match) => match.slice(1).find((value) => value !== undefined) ?? "",
  )
}

// Nothing for an address, an absolute path or a path that climbs out of the project. A page in a folder may name files
// beside that folder; the drawing window serves the page at its root, where a browser drops the leading "..".
function resolveAll(from: Ref, names: string[]): Ref[] {
  return names.flatMap((name) => {
    const clean = name.trim().split(/[?#]/)[0]!
    if (!clean || clean.includes("\\") || /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(clean)) return []
    const decoded = decode(clean)
    // The desktop refuses a whole page over one name like these.
    if (decoded === undefined || /[\\:\u0000-\u001f\u007f]/.test(decoded)) return []
    const walk = (base: string) =>
      decoded.split("/").reduce(
        (state, part) => {
          if (part === "" || part === ".") return state
          if (part !== "..") return { ...state, parts: [...state.parts, part] }
          return { parts: state.parts.slice(0, -1), outside: state.outside || state.parts.length === 0 }
        },
        { parts: base.split("/").slice(0, -1), outside: false },
      )
    const real = walk(from.path)
    const key = walk(from.key).parts.join("/")
    return real.outside || !key ? [] : [{ key, path: real.parts.join("/") }]
  })
}

function decode(value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    // Not UTF-8, so not a file name of ours.
    return undefined
  }
}

/** A file's bytes as base64, whichever way the engine sent it. */
export function toBase64(content: FileContent) {
  if (content.encoding === "base64") return content.content
  const bytes = new TextEncoder().encode(content.content)
  return btoa(
    Array.from({ length: Math.ceil(bytes.length / 8192) }, (_, index) =>
      String.fromCharCode(...bytes.subarray(index * 8192, (index + 1) * 8192)),
    ).join(""),
  )
}
