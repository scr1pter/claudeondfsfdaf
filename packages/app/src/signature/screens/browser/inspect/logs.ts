// The drawer's rows, from what the desktop read of the page and what a dev server printed. Pure, so the words and the
// numbers are tested without the app.
import {
  closeSecret,
  holdsSecret,
  LOG_TEXT_RAW,
  openSecret,
  redactLogText,
  under,
  withoutTerminalCodes,
  type OpenSecret,
} from "@vectordevai/core/review/redact-log"
import type { PageLogs } from "./desktop"

export type ConsoleRow = {
  kind: "console"
  id: string
  level: "error" | "warn" | "log"
  message: string
  /** The file and line it came from: `plan-card.ts:41`. */
  source: string
}
export type NetworkRow = {
  kind: "network"
  id: string
  method: string
  path: string
  status?: number
  error?: string
  type: string
  bytes?: number
  ms?: number
  bad: boolean
}
export type ServerRow = { kind: "server"; id: string; message: string; server: string }
export type LogRow = ConsoleRow | NetworkRow | ServerRow

const TYPES: Record<string, string> = {
  mainFrame: "document",
  subFrame: "frame",
  xhr: "fetch",
  webSocket: "socket",
  cspReport: "report",
}

/** `http://localhost:4321/src/plan-card.ts?v=2:41` as `plan-card.ts:41`. */
export function shortSource(location: string) {
  const [, address = "", line = ""] = /^(.*?)(:\d+)?$/s.exec(location) ?? []
  if (!URL.canParse(address)) return location
  const url = new URL(address)
  return `${url.pathname.split("/").findLast(Boolean) ?? url.host}${line}`
}

/** A page's own requests by their path; one to another site with its host. */
export function shortRequest(address: string, page: string) {
  if (!URL.canParse(address)) return address
  const url = new URL(address)
  if (url.protocol === "data:") return "data:"
  const own = URL.canParse(page) && new URL(page).origin === url.origin
  return `${own ? "" : url.host}${url.pathname}${url.search}`
}

export function consoleRows(logs: PageLogs): ConsoleRow[] {
  return logs.console.map((entry) => ({
    kind: "console",
    id: entry.id,
    level: entry.level === "error" || entry.level === "warn" ? entry.level : "log",
    message: entry.message,
    source: entry.location ? shortSource(entry.location) : "",
  }))
}

/** The page's own requests: the desktop also keeps those of the pages before it in the tab. */
export function networkRows(logs: PageLogs): NetworkRow[] {
  return logs.requests
    .slice(
      Math.max(
        0,
        logs.requests.findLastIndex((entry) => entry.type === "mainFrame"),
      ),
    )
    .map((entry) => ({
      kind: "network",
      id: entry.id,
      method: entry.method,
      path: shortRequest(entry.url, logs.url),
      status: entry.status,
      error: entry.error,
      type: TYPES[entry.type] ?? entry.type,
      bytes: entry.bytes,
      ms: entry.durationMs,
      bad: !!entry.error || (entry.status ?? 0) >= 400,
    }))
}

/** `18 KB`, or a dash when the server did not say. */
export function sizeText(bytes: number | undefined) {
  if (bytes === undefined) return "—"
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function timeText(ms: number | undefined) {
  if (ms === undefined) return "—"
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`
}

const ROWS_KEPT = 1_000
/** How many lines one secret can hide: a long private key's, and a list's or an object's. */
const HIDDEN_LINES = 400
const HIDDEN_INSIDE = 20
// A key starts where its marker ends the line; a message that only speaks of one goes on after it, or no key follows.
const KEY_START = /-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----(?:\\n)?["'`]?[\s,+\\]*$/
const KEY_END = /-----END [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----/
const KEY_LINE = /^[A-Za-z0-9+/]{40,}={0,2}$/
/** The last line of a key is shorter, and a PGP key has a checksum after it. */
const KEY_LAST = /^[A-Za-z0-9+/]{1,39}={0,2}$/
const KEY_SUM = /^=[A-Za-z0-9+/]{4}$/
/** Back to the start of the line, as npm's turning sign goes: what a return does. */
// oxlint-disable-next-line no-control-regex
const FIRST_COLUMN = /\x1b\[1?G/g
/** What can take away or draw over what is on a line. */
// oxlint-disable-next-line no-control-regex
const DRAWS_OVER = /[\r\x1b]/
const KEY_HEADER = /^(?:Proc-Type|DEK-Info|Version|Comment|Hash|Charset|MessageID): /

/** A terminal's output from one place in it. `within` says that place is inside a line that is not wanted. */
export type OutputPoint = { cursor: number; within?: boolean }

/**
 * What a terminal prints, as lines to read: no colours, a line that was drawn again in its last form, and secrets
 * masked by the rules the desktop uses for the page's console and requests. A line is read once, and its id is its place
 * in the terminal's output, so it stays the same line while older ones go and when all of it is sent once more.
 */
export function createServerLines(server: string, from: OutputPoint = { cursor: 0 }) {
  const now = {
    done: [] as { at: number; row: ServerRow }[],
    /** The line that has not ended: where it starts, how long it is so far, and what is kept of it. */
    at: from.cursor,
    length: 0,
    text: "",
    /** More was printed on it than is kept. */
    cut: false,
    hidden: from.within ? from.cursor : undefined,
    /** A secret from a line before this one that goes on in it, and for how many lines it has. */
    open: undefined as OpenSecret | { until: "key"; lead: string } | { until: "sum"; lead: string } | undefined,
    lines: 0,
  }
  const line = () =>
    withoutTerminalCodes(now.text.slice(0, endOf(now.text)))
      .split("\r")
      .at(-1)!
  /** Whether a line belongs to the secret that the lines before it left open. */
  const held = (text: string) => {
    const open = now.open
    if (!open) return false
    if (open.until !== "sum" && open.until !== "key") return holdsSecret(open, text)
    const bare = bareLine(under(open.lead, text).text)
    if (open.until === "sum") return KEY_SUM.test(bare) || KEY_END.test(bare)
    return [KEY_LINE, KEY_LAST, KEY_SUM, KEY_HEADER, KEY_END].some((shape) => shape.test(bare))
  }
  const read = () => {
    const whole = line()
    const text = whole.trim()
    if (!text || now.at === now.hidden) return []
    // Lines of a key may come without its start, which the engine no longer had.
    const message = held(whole) || /^[A-Za-z0-9+/]{60,}={0,2}$/.test(text) ? "[REDACTED]" : redactLogText(text, now.cut)
    return [{ at: now.at, row: { kind: "server" as const, id: `line_${now.at}`, message, server } }]
  }
  const extend = (piece: string) => {
    now.length += piece.length
    // A line that is full keeps what it has until it is drawn over, also by a sign that began in the piece before.
    if (now.cut && now.text.length === LOG_TEXT_RAW && !DRAWS_OVER.test(now.text.slice(-4) + piece)) return
    const text = (now.text + piece).replace(FIRST_COLUMN, "\r")
    // Only what was drawn last on the line is kept.
    const start = text.lastIndexOf("\r", endOf(text) - 1) + 1
    now.cut = text.length - start > LOG_TEXT_RAW || (now.cut && start === 0)
    now.text = text.slice(start, start + LOG_TEXT_RAW)
  }
  /** What is open after this line. */
  const next = (whole: string): typeof now.open => {
    const text = whole.trim()
    if (!text || (now.open && !under(now.open.lead, whole).text)) return now.open
    // What a cut line leaves open is not known.
    if (now.cut) return undefined
    const start = KEY_START.exec(whole)
    const key = start ? { until: "key" as const, lead: whole.slice(0, start.index) } : undefined
    const holds = held(whole)
    if (holds && now.lines < (now.open?.until === "close" ? HIDDEN_INSIDE : HIDDEN_LINES)) {
      const open = now.open!
      if (open.until === "sum") return undefined
      if (open.until === "key") {
        if (KEY_END.test(text)) return undefined
        const bare = bareLine(under(open.lead, whole).text)
        if (KEY_SUM.test(bare)) return undefined
        return KEY_LAST.test(bare) ? { until: "sum", lead: open.lead } : open
      }
      if (open.until !== "next") return closeSecret(open, whole)
      return key
    }
    return key ?? openSecret(whole)
  }
  const end = () => {
    const whole = line()
    now.done.push(...read())
    const open = next(whole)
    now.lines = open && now.open ? now.lines + 1 : 0
    now.open = open
    now.at += now.length + 1
    now.length = 0
    now.text = ""
    now.cut = false
  }
  return {
    add: (output: string) => {
      const [first = "", ...others] = output.split("\n")
      extend(first)
      others.forEach((piece) => {
        end()
        extend(piece)
      })
      now.done = now.done.slice(-ROWS_KEPT)
    },
    /** The engine's own count of what it sent up to here: ahead of ours when it no longer had the start. */
    reached: (cursor: number) => {
      const missing = cursor - (now.at + now.length)
      if (missing <= 0) return
      // The first line lost its start, and with it perhaps the name of the secret in it.
      if (now.at === from.cursor) now.hidden = now.at + missing
      now.at += missing
      now.done = now.done
        .filter((line) => line.at !== from.cursor)
        .map((line) => ({
          at: line.at + missing,
          row: { ...line.row, id: `line_${line.at + missing}` },
        }))
    },
    rows: (): ServerRow[] => [...now.done, ...read()].map((line) => line.row),
    /** Takes away what is there, and says from where the output goes on. */
    clear: (): OutputPoint => {
      now.done = []
      now.hidden = now.length > 0 ? now.at : undefined
      return { cursor: now.at, within: now.length > 0 }
    },
  }
}

/** A line of a key without the quotes around it. */
const bareLine = (text: string) => text.replace(/^[\s"'`+]{0,40}/, "").replace(/(?:\\n)?["'`]?[\s,+\\]{0,40}$/, "")

/** Where a line ends without the returns after it. */
function endOf(text: string) {
  let end = text.length
  while (text[end - 1] === "\r") end--
  return end
}

const clip = (text: string) => (text.length > 40 ? `${text.slice(0, 39).trimEnd()}…` : text)

/** What a row is called in the chat: `console · TypeError`, `network · 404 /og/codium.png`. */
export function rowLabel(row: LogRow) {
  if (row.kind === "network") return `network · ${clip(`${row.status ?? "failed"} ${row.path}`)}`
  if (row.kind === "server")
    return `server log · ${clip(row.message.replace(/^\[?\d\d:\d\d:\d\d(?:\.\d+)?\]?\s*(?:[AP]M\s+)?/i, ""))}`
  const known =
    /\b([A-Z]\w*(?:Error|Exception))\b/.exec(row.message)?.[1] ?? /\bstatus of (\d{3})\b/.exec(row.message)?.[1]
  return `console · ${known ?? clip(row.message)}`
}
