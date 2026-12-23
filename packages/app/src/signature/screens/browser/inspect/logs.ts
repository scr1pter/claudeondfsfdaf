// The drawer's rows, from what the desktop read of the page and what a dev server printed. Pure, so the words and the
// numbers are tested without the app.
import { redactSecrets, redactSignIns } from "@vectordevai/core/review/redact"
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

// Colours, cursor moves, window titles and the other control characters a terminal acts on.
const ESCAPES =
  // oxlint-disable-next-line no-control-regex
  /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[PX^_][^\x1b]*\x1b\\|\x1b[ -/]*[0-~]|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g

/** What a terminal printed, as lines to read: no colours, a line that was drawn again in its last form, no secrets. */
export function serverRows(output: string, server: string): ServerRow[] {
  return output
    .replace(ESCAPES, "")
    .split("\n")
    .map((line) => line.replace(/\r+$/, "").split("\r").at(-1)!.trim())
    .flatMap((line, index): ServerRow[] =>
      line
        ? [
            {
              kind: "server",
              id: `line_${index}`,
              message: redactSignIns(redactSecrets(line, [])).slice(0, 2_000),
              server,
            },
          ]
        : [],
    )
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
