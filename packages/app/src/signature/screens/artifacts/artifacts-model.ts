// The Artifacts pane's rules with no component in them: what the list holds, its order, its filters and its times.
import type { Artifact } from "@vectordevai/schema/artifact"
import type { PartRow } from "@vectordevai/core/session/artifacts"
import type { Message, Part, Session } from "@vectordevai/sdk/v2/client"
import { Option, Schema } from "effect"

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
export function undone(
  row: Pick<PartRow, "id" | "messageID">,
  revert: { messageID: string; partID?: string } | undefined,
) {
  if (!revert || row.messageID < revert.messageID) return false
  return row.messageID > revert.messageID || !revert.partID || row.id >= revert.partID
}

type Family = {
  root: string
  session: (id: string) => Pick<Session, "parentID" | "revert" | "metadata"> | undefined
  messages: (sessionID: string) => readonly Pick<Message, "id">[]
  parts: (messageID: string) => readonly Part[]
}

/**
 * When the work of a helper that is undone began: it goes with the call that started the helper last, also once the next
 * prompt has removed that call. The engine's list has the same rule (handlers/artifact.ts).
 */
export function undoneSince(id: string, family: Family): number | undefined {
  const session = family.session(id)
  const record = Option.getOrUndefined(decodeLaunch(session?.metadata))?.subagent
  if (id === family.root || !session?.parentID || !record) return
  const launch = record.parentMessageID
  const messages = family.messages(session.parentID)
  const parts = family.parts(launch)
  const call = parts.find((part) => part.type === "tool" && part.callID === record.callID)
  // Only what is loaded says that something is gone.
  if (messages[0] && messages[0].id < launch && !messages.some((message) => message.id === launch))
    return record.startedAt
  if (parts.length > 0 && record.callID && !call) return record.startedAt
  if (undone({ id: call?.id ?? "", messageID: launch }, family.session(session.parentID)?.revert))
    return record.startedAt
  const above = undoneSince(session.parentID, family)
  return above !== undefined && record.startedAt >= above ? record.startedAt : undefined
}

const decodeLaunch = Schema.decodeUnknownOption(
  Schema.Struct({
    subagent: Schema.Struct({
      parentMessageID: Schema.String,
      callID: Schema.optional(Schema.String),
      startedAt: Schema.Number,
    }),
  }),
)

/**
 * One session's artifacts: what its loaded messages show, over what the engine listed. The engine alone knows whether a
 * file is still there and how big it is, and what older messages and helpers made; the loaded messages are newer. So an
 * artifact only the engine still lists, from a message that is loaded, has been undone or replaced since.
 */
export function mergeSession(
  live: readonly Artifact.Info[],
  listed: readonly Artifact.Info[],
  loaded: (messageID: string) => boolean,
) {
  const known = new Map(listed.map((item) => [item.id, item]))
  const ids = new Set(live.map((item) => item.id))
  return [
    ...live.map((item): Artifact.Info => {
      const before = known.get(item.id)
      if (item.source.type !== "file" || before?.source.type !== "file" || before.updated < item.updated) return item
      return { ...item, source: before.source }
    }),
    ...listed.filter((item) => !ids.has(item.id) && !loaded(item.messageID)),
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
    // Only the title goes to a parser: badly nested tags cost it time that grows with their square.
    const found = /<title(?:\s[^>]{0,200})?>([^<]{1,300})/i.exec(text.slice(0, 64 * 1024))?.[1]
    if (!found) return undefined
    return new DOMParser().parseFromString(`<title>${found}</title>`, "text/html").title.trim() || undefined
  }
  if (kind !== "document") return undefined
  // The file may be hostile, so no pattern here can go back over its text: the line is found and cut first.
  const line = /^#{1,6}[ \t][^\r\n]{0,300}/m.exec(text)?.[0].replace(/^#+/, "").trim() ?? ""
  const closing = line.lastIndexOf(" ")
  const heading = closing > 0 && /^#+$/.test(line.slice(closing + 1)) ? line.slice(0, closing) : line
  return heading.replace(/[*_`]/g, "").trim() || undefined
}

// Shapes, text and plain gradients: a picture of these costs what its size says. Anything that can draw another part
// again (`use`, patterns, masks, markers) or work on whole layers (filters) can make a 2 KB file fill the memory of
// whatever draws it, or keep it busy for minutes.
const PLAIN_SVG = new Set(
  "svg g defs title desc path rect circle ellipse line polyline polygon text tspan linearGradient radialGradient stop".split(
    " ",
  ),
)
// The same powers by way of CSS (`style` in any form, a style sheet instruction) or attributes, however written: an
// escape could spell any of them, so none is let in. These words in a label only send the picture to the desktop.
const NOT_PLAIN =
  /<!(?!--)|<\?(?!xml\s)|&(?!(?:amp|lt|gt|quot|apos);)|style|filter|mask|clip|marker|dash|image|opacity|\\|url\((?!["']?#)/i
const MAX_SVG = { size: 128 * 1024, parts: 2_000, depth: 24 }

/** Whether this window may draw the diagram itself. The rest go to the desktop's drawing window, which has a limit. */
export function isPlainSvg(text: string) {
  if (text.length > MAX_SVG.size || NOT_PLAIN.test(text)) return false
  const tags = [...text.matchAll(/<(\/?)([^\s/>!?]+)/g)]
  const depth = { now: 0, most: 0 }
  // A part that closes itself counts as open, so a flat drawing of these is held to the number of parts instead.
  for (const match of text.matchAll(/<(\/?)g(?=[\s/>])/g)) {
    depth.now += match[1] ? -1 : 1
    depth.most = Math.max(depth.most, depth.now)
  }
  return (
    tags.length <= MAX_SVG.parts * 2 &&
    depth.most <= MAX_SVG.depth &&
    tags.every((match) => PLAIN_SVG.has(match[2] ?? ""))
  )
}
