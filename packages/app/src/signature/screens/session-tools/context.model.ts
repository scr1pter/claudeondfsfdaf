// What the Context pane says fills the context. The sizes are the app's own estimate from the messages this window has
// loaded (components/session/session-context-breakdown.ts), sorted into the board's rows; nothing is measured here.
import type { AssistantMessage, Message, Part, UserMessage } from "@vectordevai/sdk/v2/client"
import { recallOf } from "@vectordevai/session-ui/knowledge-citations"
import { estimateSessionContextBreakdown } from "@/components/session/session-context-breakdown"

export type FillKey = "system" | "memory" | "conversation" | "files" | "output"
export type FillPart = { key: FillKey; tokens: number }

type Parts = Record<string, Part[] | undefined>

export const isSummary = (message: Message | undefined): message is AssistantMessage =>
  message?.role === "assistant" && message.summary === true && message.time.completed !== undefined && !message.error

/**
 * The loaded messages the last answered request was made of: everything up to its reply, or from the last compaction
 * on, with the messages that compaction kept as they were. `whole` is false when older ones it also carried are not
 * loaded.
 */
export function sentMessages(input: { messages: readonly Message[]; parts: Parts; last: string; older: boolean }) {
  const sent = input.messages.slice(0, input.messages.findIndex((message) => message.id === input.last) + 1)
  const summary = sent.slice(0, -1).findLast(isSummary)
  if (!summary) return { messages: sent, whole: !input.older }
  const kept = input.parts[summary.parentID]?.find((part) => part.type === "compaction")?.tail_start_id
  const start = sent.findIndex((message) => message.id === (kept ?? summary.id))
  return { messages: sent.slice(Math.max(0, start)), whole: start >= 0 }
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
