import { Billing } from "@vectordevai/schema/billing"
import type { Message, SessionContext } from "@vectordevai/sdk/v2/client"
import { brandProviderName } from "@/utils/provider-brand"
import { getSessionContext } from "./session-context-metrics"

/** What the engine measured of the session's context (GET /session/:id/context), arranged for the Context tab. */

type Provider = {
  id: string
  name?: string
  models: Record<string, { name?: string; limit: { context: number } } | undefined>
}
type EngineKey = SessionContext["groups"][number]["key"]
// The latest reply is a reply to the reader: the engine lists it apart because it is not in the last request.
export type ContextKey = Exclude<EngineKey, "reply">
export type ContextRow = {
  key: ContextKey
  tokens: number
  tools?: number
  items: NonNullable<SessionContext["groups"][number]["items"]>
}

/** Sent with every request, whatever was said. The bar keeps this order; the list puts the largest first. */
export const SENT: readonly ContextKey[] = ["system", "rules", "memory", "skills", "tools", "mcp", "unmeasured"]
/** The conversation itself. */
export const SPOKEN: readonly ContextKey[] = ["summary", "prompts", "replies", "results", "files", "notes"]

/** The groups that hold anything, in the bar's order. */
export function contextRows(info: SessionContext): ContextRow[] {
  return [...SENT, ...SPOKEN].flatMap((key) => {
    const own = info.groups.filter((group) => group.key === key || (key === "replies" && group.key === "reply"))
    const tokens = own.reduce((sum, group) => sum + group.tokens, 0)
    if (tokens === 0) return []
    const tools = own.reduce((sum, group) => sum + (group.tools ?? 0), 0)
    return [{ key, tokens, ...(tools > 0 ? { tools } : {}), items: own.flatMap((group) => group.items ?? []) }]
  })
}

/** What every size is a share of: the model's window, or what is in use when the window is not known. */
export function contextWhole(info: SessionContext) {
  return Math.max(info.window ?? 0, info.tokens)
}

// A server that takes this much of the room there is before auto-compact is worth a sentence of its own.
const LARGE_SHARE = 0.1

export function largeServers(info: SessionContext) {
  const room = info.compact.at || info.window || info.tokens
  if (room <= 0) return []
  return (info.groups.find((group) => group.key === "mcp")?.items ?? []).filter(
    (server) => server.tokens / room >= LARGE_SHARE,
  )
}

/**
 * The measurement with the window the app knows, for a model the engine cannot load any more, such as one of a provider
 * that was signed out of.
 */
export function withKnownWindow(info: SessionContext, providers: readonly Provider[]): SessionContext {
  const last = info.last
  if (info.window !== undefined || !last) return info
  const window = providers.find((item) => item.id === last.providerID)?.models[last.modelID]?.limit.context
  return window ? { ...info, window, free: Math.max(0, window - info.tokens) } : info
}

/** The share of the window in use, in whole percent; null when the window is not known. */
export function contextUsage(info: SessionContext) {
  return info.window ? Math.round((info.tokens / info.window) * 100) : null
}

/**
 * The gauge's reading: the engine's measurement, or the messages where there is none. The engine measures its own
 * session loop only; an agent the desktop app launched answers through another one, which leaves just its messages.
 */
export function contextReading(input: {
  info: SessionContext | undefined
  messages: Message[]
  /** The message an undo goes back to: it and what follows are still loaded, but no longer sent. */
  undone: string | undefined
  providers: Provider[]
}) {
  if (input.info?.last) return measuredContext(input.info, input.providers)
  const undone = input.undone
  return getSessionContext(
    undone ? input.messages.filter((message) => message.id < undone) : input.messages,
    input.providers,
  )
}

/**
 * The gauge's reading of the engine's measurement. Taken from the measurement alone: the reply it describes is often
 * not among the messages the app has loaded. None when no request is left to describe, or when what the provider was is
 * not known, as its usage may then be Codium's.
 */
export function measuredContext(info: SessionContext, providers: readonly Provider[]) {
  const last = info.last
  if (!last || (!info.codium && !Billing.hasOwnIdentity(last))) return undefined
  const provider = providers.find((item) => item.id === last.providerID)
  return {
    providerLabel: brandProviderName(last.providerID, provider?.name),
    modelLabel: provider?.models[last.modelID]?.name ?? last.modelID,
    limit: info.window,
    tokens: info.tokens,
    usage: contextUsage(info),
    codium: info.codium,
  }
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

export function contextFormat(locale: string) {
  const whole = new Intl.NumberFormat(locale)
  const short = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 })
  const fine = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 })
  const coarse = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 })
  return {
    tokens: (value: number) => whole.format(value),
    short: (value: number) => short.format(value),
    /** One decimal below ten percent, so a small part does not read as nothing. */
    share: (value: number, of: number) => {
      if (of <= 0 || value <= 0) return coarse.format(0)
      const share = value / of
      if (share < 0.001) return `<${fine.format(0.001)}`
      return (share < 0.0995 ? fine : coarse).format(share)
    },
    percent: (value: number) => coarse.format(value / 100),
  }
}
