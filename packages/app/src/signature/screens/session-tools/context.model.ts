// What the Context pane says fills the context, sorted into the board's rows. The sizes are the engine's own
// measurement, as in the pop-up at the ring, or for an engine without one the app's estimate from the messages this
// window has loaded (components/session/session-context-breakdown.ts).
import type { AssistantMessage, Message, Part, SessionContext, UserMessage } from "@vectordevai/sdk/v2/client"
import { recallOf } from "@vectordevai/session-ui/knowledge-citations"
import { estimateSessionContextBreakdown } from "@/components/session/session-context-breakdown"

export type FillKey = "system" | "memory" | "conversation" | "files" | "output" | "attached" | "results"
export type FillPart = { key: FillKey; tokens: number }

type Parts = Record<string, Part[] | undefined>

export const isSummary = (message: Message | undefined): message is AssistantMessage =>
  message?.role === "assistant" && message.summary === true && message.time.completed !== undefined && !message.error

/** The row for each part the engine measures. */
const ROWS: Record<SessionContext["groups"][number]["key"], FillKey> = {
  system: "system",
  rules: "system",
  skills: "system",
  tools: "system",
  mcp: "system",
  unmeasured: "system",
  notes: "system",
  memory: "memory",
  summary: "conversation",
  prompts: "conversation",
  replies: "conversation",
  reply: "conversation",
  files: "attached",
  results: "results",
}

/**
 * The engine's parts in the board's rows. It measures every tool's calls and results as one, and `read`, from 0 to 1,
 * says how much of that is files the agent read. Where that is not known, the two parts keep the rows the pop-up has.
 */
export function measuredFill(info: SessionContext, read: number | undefined): FillPart[] {
  const sum = (key: FillKey) =>
    info.groups.reduce((tokens, group) => tokens + (ROWS[group.key] === key ? group.tokens : 0), 0)
  const files = Math.round(sum("results") * (read ?? 0))
  return [
    { key: "system", tokens: sum("system") },
    { key: "memory", tokens: sum("memory") },
    { key: "conversation", tokens: sum("conversation") },
    ...(read === undefined
      ? [
          { key: "attached" as const, tokens: sum("attached") },
          { key: "results" as const, tokens: sum("results") },
        ]
      : [
          { key: "files" as const, tokens: sum("attached") + files },
          { key: "output" as const, tokens: sum("results") - files },
        ]),
  ]
}

/**
 * The loaded messages the last answered request was made of: everything up to its reply, or from the last compaction
 * on, with the messages that compaction kept as they were. `whole` is false when older ones it also carried are not
 * loaded.
 */
export function sentMessages(input: { messages: readonly Message[]; parts: Parts; last: string; older: boolean }) {
  const sent = input.messages.slice(0, input.messages.findIndex((message) => message.id === input.last) + 1)
  const summary = sent.slice(0, -1).findLast(isSummary)
  if (!summary) return { messages: sent, whole: !input.older }
  // What it kept is said by the message that asked for it. Not loaded, nobody knows.
  const asked = input.parts[summary.parentID]
  const kept = asked?.find((part) => part.type === "compaction")?.tail_start_id
  const start = sent.findIndex((message) => message.id === (kept ?? summary.id))
  return { messages: sent.slice(Math.max(0, start)), whole: start >= 0 && (!!asked || !input.older) }
}

/**
 * The context in use, `total` tokens, by what it is made of. The parts add up to `total`: what the messages do not
 * account for is the system prompt and the tools' own descriptions.
 */
export function contextFill(input: { messages: readonly Message[]; parts: Parts; total: number }): FillPart[] {
  const messages = [...input.messages]
  const estimate = (keep: (part: Part) => boolean, total: number) =>
    estimateSessionContextBreakdown({
      messages,
      parts: Object.fromEntries(messages.map((message) => [message.id, input.parts[message.id]?.filter(keep)])),
      input: total,
      systemPrompt: messages.findLast((message): message is UserMessage => message.role === "user" && !!message.system)
        ?.system,
    })
  const all = estimate(inUse, input.total)
  // The same sizes before they are fitted into the total.
  const sizes = estimate(inUse, Number.MAX_SAFE_INTEGER)
  const sum = (segments: typeof all, ...keys: string[]) =>
    segments.reduce((tokens, segment) => tokens + (keys.includes(segment.key) ? segment.tokens : 0), 0)
  // The estimate knows words from tools. One kind among them takes its share of theirs, by its own size.
  const share = (tokens: number, keys: string[], keep: (part: Part) => boolean) => {
    const whole = sum(sizes, ...keys)
    if (whole === 0) return 0
    return Math.round(
      (tokens *
        sum(
          estimate((part) => inUse(part) && keep(part), Number.MAX_SAFE_INTEGER),
          ...keys,
        )) /
        whole,
    )
  }
  const words = sum(all, "user", "assistant")
  const other = sum(all, "other")
  // An estimate that comes to the total, or within 1% of it, was too high: what is left then is not the system's size.
  const over = sum(sizes, "system", "user", "assistant", "tool") >= input.total * 0.99
  const tools = sum(all, "tool")
  const memory = share(words, ["user", "assistant"], (part) => recallOf(part) !== undefined)
  const files = share(tools, ["tool"], (part) => part.type === "tool" && part.tool === "read")
  return [
    { key: "system", tokens: sum(all, "system") + (over ? 0 : other) },
    { key: "memory", tokens: memory },
    { key: "conversation", tokens: words - memory + (over ? other : 0) },
    { key: "files", tokens: files },
    { key: "output", tokens: tools - files },
  ]
}

/** Text marked as ignored, and an old tool result that was cleared to save room, are not sent. */
const inUse = (part: Part) => {
  if (part.type === "text") return !part.ignored
  return part.type !== "tool" || part.state.status !== "completed" || part.state.time.compacted === undefined
}

/** Each size as a whole percent of `whole`, adding up to `total` percent: the largest remainders take the rest. */
export function wholePercents(sizes: readonly number[], whole: number, total: number) {
  const exact = sizes.map((size) => (whole > 0 ? (size / whole) * 100 : 0))
  const rest = total - exact.reduce((done, value) => done + Math.floor(value), 0)
  const raised = exact
    .map((value, index) => ({ index, over: value - Math.floor(value) }))
    .toSorted((a, b) => b.over - a.over)
    .slice(0, Math.max(0, rest))
    .map((item) => item.index)
  return exact.map((value, index) => Math.floor(value) + (raised.includes(index) ? 1 : 0))
}

type Model = {
  limit: { context: number; input?: number; output?: number }
  cost?: { tiers?: { tier: { size: number } }[]; experimentalOver200K?: unknown }
}

/**
 * The size at which the engine compacts a session on this model. This is `usable()` in engine/src/session/overflow.ts,
 * which the app cannot import; context.test.ts holds the numbers that one gives. Change them together.
 */
export function compactsAt(model: Model, config: { reserved?: number; max_context?: number } = {}) {
  const context = model.limit.context
  if (context === 0) return 0
  const output = Math.min(model.limit.output || Infinity, Math.max(1, Math.floor(context / 4)), 32_000)
  const buffer = Math.min(20_000, output)
  const window = model.limit.input
    ? model.limit.input - (config.reserved ?? buffer)
    : context - Math.max(output, config.reserved ?? 0)
  return Math.max(0, Math.min(window, ceiling(model, config) - buffer))
}

/** The most context the engine lets a session keep, whatever the model takes. 0 in the configuration turns it off. */
function ceiling(model: Model, config: { reserved?: number; max_context?: number }) {
  if (config.max_context === 0) return Infinity
  if (config.max_context !== undefined) return Math.max(config.max_context, 64_000)
  if (config.reserved !== undefined) return Infinity
  const tiers = model.cost?.tiers?.length
    ? model.cost.tiers.map((item) => item.tier.size)
    : model.cost?.experimentalOver200K
      ? [200_000]
      : []
  const long = tiers.filter((size) => size >= 200_000)
  if (long.length > 0) return Math.min(...long)
  return model.limit.context >= 500_000 ? 200_000 : Infinity
}
