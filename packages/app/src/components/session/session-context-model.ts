import type { Message, SessionContext } from "@vectordevai/sdk/v2/client"
import { answeredBy, contextUsage, identified, type getSessionContext } from "./session-context-metrics"

/** What the engine measured of the session's context (GET /session/:id/context), arranged for the context pop-up. */

type Spoken = NonNullable<ReturnType<typeof getSessionContext>>
/** `message` is the answer the numbers come from, when the page has it. */
type Reading = Omit<Spoken, "message" | "input"> & { message?: Spoken["message"] }
type EngineKey = SessionContext["groups"][number]["key"]
// The latest reply is a reply to the reader: the engine lists it apart because it is not in the last request.
export type ContextKey = Exclude<EngineKey, "reply">
export type ContextRow = {
  key: ContextKey
  tokens: number
  tools?: number
  items: NonNullable<SessionContext["groups"][number]["items"]>
}

/** The kinds that usually take the most, each in a colour of its own. The rest share one grey. */
const COLOURED: readonly ContextKey[] = ["prompts", "replies", "results", "tools", "mcp"]
/** The kinds whose names can be listed, in the order the pop-up offers them. */
const LISTED: readonly ContextKey[] = ["mcp", "rules", "skills", "memory"]

/** The parts that hold anything, the largest first. */
export function contextRows(info: SessionContext): ContextRow[] {
  return [...new Set(info.groups.map((group) => (group.key === "reply" ? "replies" : group.key)))]
    .flatMap((key) => {
      const own = info.groups.filter((group) => group.key === key || (key === "replies" && group.key === "reply"))
      const tokens = own.reduce((sum, group) => sum + group.tokens, 0)
      if (tokens === 0) return []
      const tools = own.reduce((sum, group) => sum + (group.tools ?? 0), 0)
      return [{ key, tokens, ...(tools > 0 ? { tools } : {}), items: own.flatMap((group) => group.items ?? []) }]
    })
    .toSorted((a, b) => b.tokens - a.tokens)
}

/** The colour of a part, in the bar and beside its name. */
export function contextColour(key: ContextKey) {
  return COLOURED.includes(key) ? key : "other"
}

/** The bar's segments, in the list's order. Neighbours of one colour are one segment. */
export function contextBar(rows: readonly ContextRow[]) {
  return rows.reduce<{ colour: string; tokens: number }[]>((bar, row) => {
    const colour = contextColour(row.key)
    const last = bar.at(-1)
    if (last?.colour !== colour) return [...bar, { colour, tokens: row.tokens }]
    return [...bar.slice(0, -1), { colour, tokens: last.tokens + row.tokens }]
  }, [])
}

/** The parts that open to a list of names. */
export function contextLists(rows: readonly ContextRow[]) {
  return LISTED.flatMap((key) => rows.filter((row) => row.key === key && row.items.length > 0))
}

/** What every size is a share of: the model's window, or what is in use when the window is not known. */
export function contextWhole(info: SessionContext) {
  return Math.max(info.window ?? 0, info.tokens)
}

/**
 * Whether sizes are shown as shares alone: for Codium always, and for a request that does not say who answered it, as
 * it could be Codium's.
 */
export function sharesOnly(info: SessionContext) {
  return info.codium || !info.last || !identified(info.last)
}

/**
 * The ring's reading with the engine's numbers in place of the ones worked out from the messages. A session opens on
 * its newest messages only, and the answer the engine measured may not be among them (a failed run after it, then a
 * reload), so the engine's word is enough for a reading.
 */
export function measuredContext(
  reading: Reading | undefined,
  info: SessionContext | undefined,
  providers: Parameters<typeof answeredBy>[1] = [],
): Reading | undefined {
  if (!info) return reading
  const answered =
    reading ??
    (info.last && identified(info.last) ? { ...answeredBy(info.last, providers), codium: info.codium } : undefined)
  if (!answered) return undefined
  const limit = info.window ?? answered.limit
  return { ...answered, limit, tokens: info.tokens, usage: contextUsage(info.tokens, limit) }
}

/** The messages up to the request the engine describes: an undone turn after it is not the latest one any more. */
export function describedMessages(messages: Message[], info: SessionContext | undefined) {
  const last = info?.last?.messageID
  if (!last) return messages
  return messages.filter((message) => message.id <= last)
}

/**
 * Changes whenever the engine would answer differently: a step reported its usage, a compaction finished, or messages
 * were undone or brought back.
 */
export function contextRevision(
  messages: readonly Message[],
  revert: { messageID: string; partID?: string } | undefined,
) {
  const last = messages.findLast(
    (message) =>
      message.role === "assistant" &&
      message.tokens.input + message.tokens.output + message.tokens.cache.read + message.tokens.cache.write > 0,
  )
  return [
    last?.id ?? "",
    last?.role === "assistant" ? `${last.tokens.input}/${last.tokens.output}/${last.finish ?? ""}` : "",
    revert ? `${revert.messageID}/${revert.partID ?? ""}` : "",
  ].join(" ")
}

// The engine counts anything below 64,000 as 64,000.
const LIMITS = [64_000, 100_000, 150_000, 200_000, 300_000, 500_000]
// Above this window the default stops short of the whole window, so using all of it is a choice of its own.
const DEFAULT_LIMIT = 200_000

/** Where auto-compact may be told to run: undefined is the default, 0 the whole window, the rest a size in tokens. */
export function compactChoices(info: SessionContext): (number | undefined)[] {
  const window = info.window
  if (window === undefined || !info.compact.auto) return []
  const set = info.compact.limit
  const sizes = [...new Set([...LIMITS.filter((size) => size < window), ...(set ? [set] : [])])].toSorted(
    (a, b) => a - b,
  )
  return [undefined, ...sizes, ...(window > DEFAULT_LIMIT || set === 0 ? [0] : [])]
}

/** How long ago, in words, or undefined for less than a minute. */
export function contextAgo(locale: string, time: number, now: number) {
  const minutes = Math.floor((now - time) / 60_000)
  if (minutes < 1) return undefined
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "always" })
  if (minutes < 60) return format.format(-minutes, "minute")
  if (minutes < 24 * 60) return format.format(-Math.floor(minutes / 60), "hour")
  return format.format(-Math.floor(minutes / (24 * 60)), "day")
}

export function contextFormat(locale: string) {
  const short = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 })
  const fine = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 })
  const whole = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 })
  return {
    tokens: (value: number) => short.format(value),
    share: (value: number, of: number) => {
      if (of <= 0 || value <= 0) return fine.format(0)
      const share = value / of
      // A small part does not read as nothing.
      return share < 0.001 ? `<${fine.format(0.001)}` : fine.format(share)
    },
    percent: (value: number) => whole.format(value / 100),
  }
}
