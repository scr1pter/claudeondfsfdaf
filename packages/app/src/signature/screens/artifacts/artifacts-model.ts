// The Artifacts pane's rules with no component in them: what the list holds, its order, its filters and its times.
import type { Artifact } from "@vectordevai/schema/artifact"
import type { PartRow } from "@vectordevai/core/session/artifacts"
import type { Message, Part } from "@vectordevai/sdk/v2/client"

export type Scope = "session" | "project"
export type TypeFilter = "all" | Artifact.Kind
export type Group = { session: { id: string; title: string }; updated: number; items: Artifact.Info[] }

/** The order of the type menu, and of the rows inside a session. */
export const KINDS = ["page", "document", "diagram", "report", "screenshot"] as const satisfies readonly Artifact.Kind[]
const RANK: Record<Artifact.Kind, number> = { page: 0, screenshot: 1, diagram: 2, document: 3, report: 4 }

/** A loaded message's completed tool calls, as core's `collect` reads them. */
export function partRows(messages: readonly Message[], parts: (messageID: string) => readonly Part[]): PartRow[] {
  return messages
    .flatMap((message) => parts(message.id))
    .flatMap((part): PartRow[] => {
      if (part.type !== "tool" || part.state.status !== "completed") return []
      return [
        {
          id: part.id,
          messageID: part.messageID,
          sessionID: part.sessionID,
          tool: part.tool,
          input: part.state.input,
          metadata: part.state.metadata ?? {},
          title: part.state.title ?? "",
          at: part.state.time.end,
          image: !!part.state.attachments?.some((file) => file.mime.startsWith("image/")),
        },
      ]
    })
    .toSorted((a, b) => a.at - b.at)
}

/** Whether an undo took this call away: its named message and all after it, from the named part on when there is one. */
export function undone(row: PartRow, revert: { messageID: string; partID?: string } | undefined) {
  if (!revert || row.messageID < revert.messageID) return false
  return row.messageID > revert.messageID || !revert.partID || row.id >= revert.partID
}

/**
 * One session's artifacts: what its loaded messages show, over what the engine listed. The engine alone knows whether a
 * file is still there and how big it is, and what older messages made; the loaded messages are newer. When every message
 * is loaded, an artifact only the engine still lists has been moved or deleted since.
 */
export function mergeSession(live: readonly Artifact.Info[], listed: readonly Artifact.Info[], complete: boolean) {
  const known = new Map(listed.map((item) => [item.id, item]))
  const ids = new Set(live.map((item) => item.id))
  return [
    ...live.map((item): Artifact.Info => {
      const before = known.get(item.id)
      if (item.source.type !== "file" || before?.source.type !== "file" || before.updated < item.updated) return item
      return { ...item, source: before.source }
    }),
    // A helper's messages are often not loaded, so its files stay even then.
    ...listed.filter((item) => !ids.has(item.id) && !complete),
  ]
}

export function sortItems(items: readonly Artifact.Info[]) {
  return items.toSorted((a, b) => RANK[a.kind] - RANK[b.kind] || a.created - b.created || (a.id < b.id ? -1 : 1))
}

export function matches(
  item: Artifact.Info,
  title: string,
  session: string,
  filter: { type: TypeFilter; text: string },
) {
  if (filter.type !== "all" && item.kind !== filter.type) return false
  const text = filter.text.trim().toLowerCase()
  if (!text) return true
  return [title, fileName(item), item.detail ?? "", session].some((value) => value.toLowerCase().includes(text))
}

/** The sessions with something to show, newest artifact first. */
export function groupItems(items: readonly Artifact.Info[], title: (sessionID: string) => string): Group[] {
  return [...Map.groupBy(items, (item) => item.sessionID)]
    .map(([id, list]) => ({
      session: { id, title: title(id) },
      updated: Math.max(...list.map((item) => item.updated)),
      items: sortItems(list),
    }))
    .toSorted((a, b) => b.updated - a.updated)
}

/** "14:05" today, "Yesterday", then "Dec 3", and with the year when it is another one. */
export function timeLabel(at: number, now: number, locale: string, yesterday: string) {
  const date = new Date(at)
  const today = new Date(now)
  const day = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime()
  if (day(date) === day(today))
    return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date)
  if (day(date) === day(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1))) return yesterday
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
  }).format(date)
}

const EXTENSION: Record<Artifact.Kind, string> = {
  page: "png",
  document: "md",
  diagram: "svg",
  report: "md",
  screenshot: "png",
}

/** The name a download gets: the file's own, or one made from the title. */
export function fileName(item: Artifact.Info, title = item.title) {
  if (item.source.type === "file") return item.source.path.split("/").at(-1)!
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
  return `${slug || item.kind}.${EXTENSION[item.kind]}`
}

export function extension(path: string) {
  const name = path.split("/").at(-1)!
  const dot = name.lastIndexOf(".")
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase()
}

/** The next index in a list that wraps at both ends. */
export function step(index: number, length: number, by: 1 | -1) {
  return length === 0 ? 0 : (Math.max(index, 0) + by + length) % length
}

/** The first heading of a document or the title of a page, once its text has loaded. */
export function titleOf(kind: Artifact.Kind, text: string) {
  if (kind === "page") {
    const title = new DOMParser().parseFromString(text, "text/html").title.trim()
    return title || undefined
  }
  if (kind !== "document") return undefined
  // The file may be hostile, so no pattern here can go back over its text: the line is found and cut first.
  const line = /^#{1,6}[ \t][^\r\n]{0,300}/m.exec(text)?.[0].replace(/^#+/, "").trim() ?? ""
  const closing = line.lastIndexOf(" ")
  const heading = closing > 0 && /^#+$/.test(line.slice(closing + 1)) ? line.slice(0, closing) : line
  return heading.replace(/[*_`]/g, "").trim() || undefined
}

// Shapes, text and plain gradients: a picture of these costs what its size says. Anything that can draw another part
// again (`use`, patterns, masks, markers, filters) can nest until a 2 KB file fills the memory of whatever draws it.
const PLAIN_SVG = new Set(
  "svg g defs title desc path rect circle ellipse line polyline polygon text tspan linearGradient radialGradient stop style".split(
    " ",
  ),
)

/** Whether this window may draw the diagram itself. The rest go to the desktop's drawing window, which has a limit. */
export function isPlainSvg(text: string) {
  if (text.length > 512 * 1024 || /<!(?!--)/.test(text)) return false
  return [...text.matchAll(/<\/?([^\s/>!?]+)/g)].every((match) => PLAIN_SVG.has(match[1] ?? ""))
}
