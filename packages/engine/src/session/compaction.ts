import { isFreeModel } from "@vectordevai/schema/free-model"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { SessionV1 } from "@vectordevai/core/v1/session"
import { ConfigV1 } from "@vectordevai/core/v1/config/config"
import { Session } from "./session"
import { SessionID, MessageID, PartID } from "./schema"
import { Provider } from "@/provider/provider"
import { ProviderTransform } from "@/provider/transform"
import { MessageV2 } from "./message-v2"
import { Token } from "@/util/token"
import { SessionProcessor } from "./processor"
import { Agent } from "@/agent/agent"
import { Plugin } from "@/plugin"
import { Config } from "@/config/config"
import { NotFoundError } from "@/storage/storage"

import type { ModelMessage } from "ai"
import { createHash } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import { inflateSync } from "node:zlib"
import { Effect, Layer, Context, Option } from "effect"
import { InstanceState } from "@/effect/instance-state"
import { HEADROOM, isOverflow as overflow, usable } from "./overflow"
import { serviceUse } from "@vectordevai/core/effect/service-use"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { EventV2Bridge } from "@/event-v2-bridge"
import { ZdrLog } from "@/zdr/log"
import { ProviderV2 } from "@vectordevai/core/provider"
import { ModelV2 } from "@vectordevai/core/model"
import { buildPrompt } from "@vectordevai/core/session/compaction"
import { MessageOrder } from "@vectordevai/core/session/message-order"
import { Plan } from "@vectordevai/core/session/plan"
import { PlanHold } from "@vectordevai/core/session/plan-hold"
import { SessionCompactionEvent } from "@vectordevai/schema/session-compaction-event"
import { SessionCodiumAuto } from "./codium-auto"
import { SessionMemory } from "./memory"

export const Event = SessionCompactionEvent

export const PRUNE_MINIMUM = 20_000
export const PRUNE_PROTECT = 40_000
const CLEAR_TRIGGER = 60_000
const CLEAR_PROTECT = 20_000
const CLEAR_MINIMUM = 40_000
const TOOL_OUTPUT_MAX_CHARS = 2_000
// Outputs that cannot be fetched again: a skill's instructions, the user's answers and a subagent's report.
const PRUNE_PROTECTED_TOOLS = ["skill", "question", "task"]
const DEFAULT_TAIL_TURNS = 2
const MIN_PRESERVE_RECENT_TOKENS = 2_000
const MAX_PRESERVE_RECENT_TOKENS = 8_000
type Turn = {
  start: number
  end: number
  id: MessageID
}

type Tail = {
  start: number
  id: MessageID
}

type CompletedCompaction = {
  userIndex: number
  assistantIndex: number
  summary: string | undefined
}

type ImageSize = { width: number; height: number }

/** Preflight estimate: image pixels and files consume tokens of their own, not those of their base64 transport. */
export const estimate = Effect.fn("SessionCompaction.estimate")(function* (input: {
  messages: SessionV1.WithParts[]
  model: Provider.Model
  /** The person lets a model that may train see the screen. Without it, its pictures are not sent and do not count. */
  training?: boolean
}) {
  const msgs = yield* MessageV2.toModelMessagesEffect(input.messages, input.model, { training: input.training })
  const hints = new Map<string, ImageSize>()
  for (const message of input.messages) {
    for (const part of message.parts) {
      if (part.type !== "tool" || part.tool !== "computer" || part.state.status !== "completed") continue
      const frame = part.state.metadata.frame
      if (typeof frame !== "object" || frame === null || !("width" in frame) || !("height" in frame)) continue
      if (typeof frame.width !== "number" || typeof frame.height !== "number" || !validSize(frame.width, frame.height))
        continue
      for (const image of part.state.attachments ?? []) {
        if (!image.mime.startsWith("image/")) continue
        const size = { width: frame.width, height: frame.height }
        hints.set(image.url, size)
        if (image.url.startsWith("data:")) hints.set(image.url.slice(image.url.indexOf(",") + 1), size)
      }
    }
  }
  const attached: number[] = []
  const withoutFile = (part: unknown) => {
    if (typeof part !== "object" || part === null || !("type" in part)) return part
    if (part.type !== "image" && part.type !== "file" && part.type !== "media") return part
    const kind =
      part.type === "image" ? "image/" : "mediaType" in part && typeof part.mediaType === "string" ? part.mediaType : ""
    const data = "image" in part ? part.image : "data" in part ? part.data : undefined
    if (!kind.startsWith("image/")) {
      const tokens = fileTokens(kind, data)
      if (tokens === undefined) return part
      attached.push(tokens)
      return { ...part, data: "[file]" }
    }
    attached.push(imageTokens(input.model, imageSize(data) ?? (typeof data === "string" ? hints.get(data) : undefined)))
    return "image" in part ? { ...part, image: "[image]" } : { ...part, data: "[image]" }
  }
  const text = msgs.map((message) =>
    typeof message.content === "string"
      ? message
      : {
          ...message,
          content: message.content.map((part) => {
            if (part.type !== "tool-result" || part.output.type !== "content") return withoutFile(part)
            return { ...part, output: { ...part.output, value: part.output.value.map(withoutFile) } }
          }),
        },
  )
  return Token.estimate(JSON.stringify(text)) + attached.reduce((total, tokens) => total + tokens, 0)
})

// What a page of a PDF takes, whose text and picture are both read, and how many bytes of one make a token where its
// pages cannot be counted. Sound and video take far fewer tokens for their size.
const PDF_PAGE_TOKENS = 3_000
const PDF_TOKEN_BYTES = 25
const MEDIA_TOKEN_BYTES = 500
// The most that is unpacked to find a PDF's pages, far above what the list of them takes.
const PDF_LIST_BYTES = 16_000_000
// What the shortest list counts for in that, since each one takes some time.
const PDF_LIST_LEAST = 4_096

// A file's tokens by what is in it, not by the length of its base64. Undefined for one that is sent as text or by link.
function fileTokens(kind: string, data: unknown) {
  const pdf = kind === "application/pdf"
  if (!pdf && !kind.startsWith("audio/") && !kind.startsWith("video/")) return undefined
  const linked = typeof data === "string" && /^https?:/i.test(data)
  if (linked || !(typeof data === "string" || data instanceof Uint8Array)) return undefined
  return pdf ? pdfTokens(data) : Math.ceil(content(data).length / MEDIA_TOKEN_BYTES)
}

const content = (file: string | Uint8Array) =>
  typeof file === "string"
    ? Buffer.from(file.startsWith("data:") ? file.slice(file.indexOf(",") + 1) : file, "base64")
    : Buffer.from(file.buffer, file.byteOffset, file.byteLength)

// The PDFs counted last, by what is in them: a conversation is estimated several times a step, with every file in it.
const counts = new Map<string, number>()

function pdfTokens(file: string | Uint8Array) {
  const key = createHash("sha256").update(file).digest("hex")
  const known = counts.get(key)
  if (known !== undefined) return known
  const bytes = content(file)
  const pages = pdfPages(bytes)
  const tokens = pages > 0 ? pages * PDF_PAGE_TOKENS : Math.ceil(bytes.length / PDF_TOKEN_BYTES)
  if (counts.size >= 100) counts.clear()
  counts.set(key, tokens)
  return tokens
}

const unpack = Option.liftThrowable(inflateSync)

// Most programs write the list of a PDF's pages compressed, so what is named in the open can be one page of many.
function pdfPages(file: Buffer) {
  const text = file.toString("latin1")
  const named = (part: string) => part.match(/\/Type\s*\/Page(?![A-Za-z])/g)?.length ?? 0
  const lists = [...text.matchAll(/\/Type\s*\/ObjStm\b/g)].reduce(
    (found, list) => {
      // The first one that cannot be unpacked, or is too long together with those before it, ends the search. What is
      // named before the end of the last one belongs to it, so that no part of the file is looked through twice.
      if (!found.whole || list.index < found.end) return found
      const start = text.indexOf("\n", text.indexOf("stream", list.index)) + 1
      const end = text.indexOf("endstream", start)
      const part =
        end < 0 || found.left <= 0
          ? Option.none<Buffer>()
          : unpack(file.subarray(start, end), { maxOutputLength: found.left })
      if (Option.isNone(part)) return { ...found, whole: false }
      return {
        ...found,
        pages: found.pages + named(part.value.toString("latin1")),
        left: found.left - Math.max(PDF_LIST_LEAST, part.value.length),
        end,
      }
    },
    { pages: 0, left: PDF_LIST_BYTES, whole: true, end: 0 },
  )
  // One made for the web says at its beginning how many pages it has.
  const web = Number(/\/Linearized\b[^>]*\/N\s+(\d+)/.exec(text.slice(0, 2_048))?.[1] ?? 0)
  // A list that cannot be read, as in a locked file: what stands on a page is still a stream of its own, without a type.
  const streams = lists.whole
    ? 0
    : [...text.matchAll(/<<([^<>]*)>>\s*stream\r?\n/g)].filter((item) => !/\/(Type|Subtype|Length1)\b/.test(item[1]!))
        .length
  return Math.max(named(text) + lists.pages, web, streams)
}

// These are preflight visual-token estimates; exact usage is reported by the provider after the request.
// Unknown dimensions use the ordinary attachment limit, without fetching remote media or decoding image pixels.
export function imageTokens(model: Provider.Model, size: ImageSize = { width: 2000, height: 2000 }) {
  const id = model.api.id.toLowerCase()
  const npm = model.api.npm.toLowerCase()
  if (npm.includes("anthropic") || id.includes("claude")) {
    const scale = Math.min(
      1,
      1568 / Math.max(size.width, size.height),
      Math.sqrt(1_150_000 / (size.width * size.height)),
    )
    return Math.max(1, Math.ceil((size.width * size.height * scale * scale) / 750))
  }
  if (npm.includes("google") || id.includes("gemini")) {
    if (size.width <= 384 && size.height <= 384) return 258
    // Media resolution is provider-controlled; extreme saved headers must not dominate tail selection.
    return Math.min(8192, 258 * Math.ceil(size.width / 768) * Math.ceil(size.height / 768))
  }
  if (npm === "@ai-sdk/openai" || npm === "@ai-sdk/azure" || /^(?:gpt-|o[1-9]|computer-use)/.test(id)) {
    if (/^(?:gpt-4\.1-(?:mini|nano)|o4-mini)/.test(id)) {
      const scale = Math.min(1, Math.sqrt((1536 * 32 * 32) / (size.width * size.height)))
      const patches = Math.min(1536, Math.ceil((size.width * scale) / 32) * Math.ceil((size.height * scale) / 32))
      return Math.ceil(patches * (id.startsWith("gpt-4.1-nano") ? 2.46 : id.startsWith("o4-mini") ? 1.72 : 1.62))
    }
    const scale = Math.min(1, 2048 / Math.max(size.width, size.height), 768 / Math.min(size.width, size.height))
    const tiles = Math.ceil((size.width * scale) / 512) * Math.ceil((size.height * scale) / 512)
    const base = id.includes("gpt-4o-mini")
      ? 2833
      : id.startsWith("computer-use")
        ? 65
        : id.startsWith("gpt-5")
          ? 70
          : /^o[13]/.test(id)
            ? 75
            : 85
    const tile = id.includes("gpt-4o-mini")
      ? 5667
      : id.startsWith("computer-use")
        ? 129
        : id.startsWith("gpt-5")
          ? 140
          : /^o[13]/.test(id)
            ? 150
            : 170
    return base + tile * tiles
  }
  return Math.min(8192, Math.max(256, Math.ceil((size.width * size.height) / 750)))
}

type Reply = SessionV1.WithParts & { info: SessionV1.Assistant }

// A reply whose request the provider counted.
function counted(message: SessionV1.WithParts): message is Reply {
  return (
    message.info.role === "assistant" &&
    !message.info.summary &&
    !message.info.error &&
    !!message.info.finish &&
    sent(message.info.tokens) > 0
  )
}

// What the request of a reply took, by that count.
function sent(tokens: SessionV1.Assistant["tokens"]) {
  return tokens.input + tokens.cache.read + tokens.cache.write
}

const agentOf = (info: SessionV1.Assistant) => info.agent ?? info.mode

// Only counts of one agent on one model compare, since its instructions and tools are part of each.
const comparable = (a: SessionV1.Assistant, b: SessionV1.Assistant) =>
  agentOf(a) === agentOf(b) && a.providerID === b.providerID && a.modelID === b.modelID

const isSummary = (message: SessionV1.WithParts) =>
  message.info.role === "assistant" && !!message.info.summary && !!message.info.finish && !message.info.error

// What came after the newest summary. The messages it kept word for word are older than it.
function sinceSummary(messages: SessionV1.WithParts[]) {
  const summary = messages.findLast(isSummary)
  return summary ? messages.filter((message) => message.info.time.created > summary.info.time.created) : messages
}

/**
 * Whether a summary would make room after `reply`: it shortens the conversation alone, never Vector's own instructions
 * and tools, which take most of a small model's window. So there has to be something new since the last summary, and a
 * run of steps that each stand over the limit is not summarised between any two of them. The growth is the provider's
 * own count from the first reply of the same agent on, with our estimate for what no count covers.
 */
export const helps = Effect.fn("SessionCompaction.helps")(function* (input: {
  messages: SessionV1.WithParts[]
  reply: SessionV1.Assistant
  model: Provider.Model
  training?: boolean
}) {
  const since = sinceSummary(input.messages)
  const at = since.findIndex((message) => message.info.id === input.reply.id)
  if (at < 0) return false
  const first = since
    .slice(0, at + 1)
    .filter(counted)
    .find((message) => comparable(message.info, input.reply))
  if (!first) return true
  // The first count has nothing to grow from, so what stands before it is estimated, as is what the reply adds.
  const uncounted = [...since.slice(0, since.indexOf(first)), ...since.slice(at, at + 1)]
  const grown = sent(input.reply.tokens) - sent(first.info.tokens)
  return grown + (yield* estimate({ messages: uncounted, model: input.model, training: input.training })) >= HEADROOM
})

// The reply a request leaves room for in the window: what the provider counted, and what we estimated a third higher,
// since code, JSON and some languages take more tokens than we count. A reply cut a little short is better than a
// request that is refused. Where nothing was counted it takes no more than a quarter of the window, which is free as long
// as the conversation is not due for a summary, and no less than an eighth: an estimate alone may be far too high, and
// some models think out of the reply, of which nothing would be left.
function left(model: Provider.Model, size: { counted: number; estimated: number }) {
  const context = model.limit.context
  const rest = context - size.counted - Math.ceil((size.estimated * 4) / 3)
  if (size.counted > 0) return { room: Math.max(HEADROOM, rest) }
  return {
    room: Math.max(HEADROOM, Math.floor(context / 8), rest),
    most: Math.max(HEADROOM, Math.floor(context / 4)),
  }
}

/**
 * How long a reply there is room for behind `messages`, by the provider's count of the agent's last request and our
 * estimate of what came since. Where none was counted since the start, the last summary or a change of agent or model,
 * all is estimated, with `fixed` for the instructions and tools. There is no `reply` for a model with no listed window,
 * or one that has taken more than it, which then says nothing. `fits` says whether a short reply fits by the same
 * numbers, unless the model has refused this conversation for good before, which includes the shortest reply. `guessed`
 * says that the reply has more room than an estimate alone leaves it: that may be far too high, but where the request
 * is refused, a shorter reply can still fit. `little` says whether a summary would find next to nothing to shorten
 * where none was counted: behind one, the message still to be answered stays as it is. The messages come as they are
 * sent, without any screen that may not go to the model.
 */
export const room = Effect.fn("SessionCompaction.room")(function* (input: {
  messages: SessionV1.WithParts[]
  agent: string
  model: Provider.Model
  fixed: Effect.Effect<number>
}) {
  const context = input.model.limit.context
  if (context === 0) return { fits: false, guessed: false, little: false }
  const mine = (message: SessionV1.WithParts) =>
    message.info.role === "assistant" &&
    message.info.providerID === input.model.providerID &&
    message.info.modelID === input.model.id
  const own = input.messages.filter(counted).filter(mine)
  const passed = own.some((message) => sent(message.info.tokens) >= context)
  const since = sinceSummary(input.messages)
  const refused = since.some(
    (message) =>
      mine(message) &&
      message.info.role === "assistant" &&
      SessionV1.ContextOverflowError.isInstance(message.info.error),
  )
  const last = passed
    ? undefined
    : own.findLast((message) => agentOf(message.info) === input.agent && since.includes(message))
  const size = (messages: SessionV1.WithParts[]) => estimate({ messages, model: input.model, training: true })
  const newer = yield* size(last ? since.slice(since.indexOf(last)) : since)
  if (last) {
    const known = sent(last.info.tokens)
    return {
      reply: left(input.model, { counted: known, estimated: newer }),
      fits: !refused && known + newer + HEADROOM <= context,
      guessed: false,
      little: false,
    }
  }
  const estimated = (since === input.messages ? newer : yield* size(input.messages)) + (yield* input.fixed)
  const waits = since === input.messages ? undefined : since.findLast((message) => message.info.role === "user")
  const rest = waits ? yield* size(since.filter((message) => message !== waits)) : newer
  return {
    ...(passed ? {} : { reply: left(input.model, { counted: 0, estimated }) }),
    fits: !refused && (passed || estimated + HEADROOM <= context),
    guessed: !refused && !passed && context - Math.ceil((estimated * 4) / 3) < Math.floor(context / 8),
    little: rest < HEADROOM,
  }
})

// How a conversation is sent to be summarised.
const SUMMARISED = { stripMedia: true, toolOutputMaxChars: TOOL_OUTPUT_MAX_CHARS, foreign: true }

/** Whether a model has the room to summarise a conversation, by our estimate and with the same margin as a reply's. */
export const summarises = Effect.fn("SessionCompaction.summarises")(function* (input: {
  messages: SessionV1.WithParts[]
  model: Provider.Model
}) {
  const read = yield* MessageV2.toModelMessagesEffect(input.messages, input.model, SUMMARISED)
  const estimated = Token.estimate(JSON.stringify(read))
  return Math.ceil((estimated * 4) / 3) + HEADROOM <= input.model.limit.context
})

/**
 * What an agent's instructions and tools take of a window: the provider's count of a request, less our estimate of the
 * conversation in it. The agent is the one that replied last, unless one is named. Undefined while nothing was counted
 * since the start or the last summary.
 */
export const fixed = Effect.fn("SessionCompaction.fixed")(function* (input: {
  messages: SessionV1.WithParts[]
  model: Provider.Model
  agent?: string
  training?: boolean
}) {
  const replies = sinceSummary(input.messages).filter(counted)
  const newest = replies.findLast((message) => input.agent === undefined || agentOf(message.info) === input.agent)
  const first = newest && replies.find((message) => comparable(message.info, newest.info))
  if (!first) return undefined
  const before = input.messages.slice(0, input.messages.indexOf(first))
  const read = yield* estimate({ messages: before, model: input.model, training: input.training })
  return Math.max(0, sent(first.info.tokens) - read)
})

function validSize(width: number, height: number) {
  return (
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width > 0 &&
    height > 0 &&
    width <= 1_000_000 &&
    height <= 1_000_000
  )
}

/** Reads only a bounded header; malformed or unsupported formats fall back to saved metadata or the default estimate. */
export function imageSize(data: unknown): ImageSize | undefined {
  const header =
    typeof data === "string"
      ? /^https?:/i.test(data)
        ? undefined
        : Buffer.from((data.startsWith("data:") ? data.slice(data.indexOf(",") + 1) : data).slice(0, 87_384), "base64")
      : data instanceof Uint8Array
        ? Buffer.from(data.subarray(0, 65_536))
        : undefined
  if (!header || header.length < 10) return
  const sized = (width: number, height: number) => (validSize(width, height) ? { width, height } : undefined)
  if (header.length >= 24 && header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
    return sized(header.readUInt32BE(16), header.readUInt32BE(20))
  if (header.toString("ascii", 0, 6) === "GIF87a" || header.toString("ascii", 0, 6) === "GIF89a")
    return sized(header.readUInt16LE(6), header.readUInt16LE(8))
  if (header.length >= 30 && header.toString("ascii", 0, 4) === "RIFF" && header.toString("ascii", 8, 12) === "WEBP") {
    if (header.toString("ascii", 12, 16) === "VP8X")
      return sized(header.readUIntLE(24, 3) + 1, header.readUIntLE(27, 3) + 1)
    if (header.toString("ascii", 12, 16) === "VP8 " && header[23] === 0x9d && header[24] === 1 && header[25] === 0x2a)
      return sized(header.readUInt16LE(26) & 0x3fff, header.readUInt16LE(28) & 0x3fff)
    if (header.toString("ascii", 12, 16) === "VP8L" && header[20] === 0x2f) {
      const bits = header.readUInt32LE(21)
      return sized((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
    }
  }
  if (header[0] !== 0xff || header[1] !== 0xd8) return
  for (let at = 2; at + 3 < header.length; ) {
    if (header[at] !== 0xff) return
    while (at < header.length && header[at] === 0xff) at++
    const marker = header[at++]
    if (marker === 0xda || marker === 0xd9 || at + 2 > header.length) return
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    const length = header.readUInt16BE(at)
    if (length < 2 || at + length > header.length) return
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && length >= 7)
      return sized(header.readUInt16BE(at + 5), header.readUInt16BE(at + 3))
    at += length
  }
}

function summaryText(message: SessionV1.WithParts) {
  const text = message.parts
    .filter((part): part is SessionV1.TextPart => part.type === "text")
    .map((part) => part.text.trim())
    .filter(Boolean)
    .join("\n\n")
    .trim()
  return text || undefined
}

/**
 * Cuts the middle out of messages so long that the model would refuse the summary, and every later one with them: when
 * the conversation was just refused as too long, or by its size does not fit the model's window. The stored messages
 * stay whole.
 */
const shorten = Effect.fnUntraced(function* (input: {
  messages: SessionV1.WithParts[]
  model: Provider.Model
  cfg: ConfigV1.Info
  refused: boolean
}) {
  // The window itself, not where the conversation is set to be summarised.
  const window = usable({
    cfg: { ...input.cfg, compaction: { ...input.cfg.compaction, max_context: 0 } },
    model: input.model,
  })
  // Half the window at the usual four bytes a token, since code and some languages take more tokens than that.
  const most = window * 2
  const long = input.messages.flatMap((message) =>
    message.info.role === "user"
      ? message.parts.flatMap((part) =>
          part.type === "text" && Buffer.byteLength(part.text) > most
            ? [{ part, share: most / Buffer.byteLength(part.text) }]
            : [],
        )
      : [],
  )
  if (most === 0 || long.length === 0) return
  if (!input.refused && (yield* estimate(input)) <= window) return
  long.forEach(({ part, share }) => {
    const end = Math.floor((part.text.length * share) / long.length / 2)
    // Never one half of a character that takes two places, such as an emoji: a provider refuses that.
    part.text = [
      part.text.slice(0, end).replace(/[\uD800-\uDBFF]$/, ""),
      "[The middle of this message was left out here.]",
      part.text.slice(-end).replace(/^[\uDC00-\uDFFF]/, ""),
    ].join("\n")
  })
})

function completedCompactions(messages: SessionV1.WithParts[]) {
  const users = new Map<MessageID, number>()
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]
    if (msg.info.role !== "user") continue
    if (!msg.parts.some((part) => part.type === "compaction")) continue
    users.set(msg.info.id, i)
  }

  return messages.flatMap((msg, assistantIndex): CompletedCompaction[] => {
    if (msg.info.role !== "assistant") return []
    if (!msg.info.summary || !msg.info.finish || msg.info.error) return []
    const userIndex = users.get(msg.info.parentID)
    if (userIndex === undefined) return []
    return [{ userIndex, assistantIndex, summary: summaryText(msg) }]
  })
}

function preserveRecentBudget(input: { cfg: ConfigV1.Info; model: Provider.Model; fixed?: number }) {
  // A quarter of what the conversation has for itself, beside the agent's instructions and tools.
  const own = usable(input) - (input.fixed ?? 0)
  return (
    input.cfg.compaction?.preserve_recent_tokens ??
    Math.min(MAX_PRESERVE_RECENT_TOKENS, Math.max(MIN_PRESERVE_RECENT_TOKENS, Math.floor(own * 0.25)))
  )
}

function turns(messages: SessionV1.WithParts[]) {
  const result: Turn[] = []
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]
    if (msg.info.role !== "user") continue
    if (msg.parts.some((part) => part.type === "compaction")) continue
    result.push({
      start: i,
      end: messages.length,
      id: msg.info.id,
    })
  }
  for (let i = 0; i < result.length - 1; i++) {
    result[i].end = result[i + 1].start
  }
  return result
}

export function splitTurn(input: {
  messages: SessionV1.WithParts[]
  turn: Turn
  model: Provider.Model
  budget: number
  estimate: (input: { messages: SessionV1.WithParts[]; model: Provider.Model }) => Effect.Effect<number>
}) {
  return Effect.gen(function* () {
    if (input.budget <= 0) return undefined
    if (input.turn.end - input.turn.start <= 1) return undefined
    const first = input.turn.start + 1
    if (
      (yield* input.estimate({ messages: input.messages.slice(first, input.turn.end), model: input.model })) <=
      input.budget
    )
      return { start: first, id: input.messages[first]!.info.id } satisfies Tail
    // Conversion emits independent blocks per original message. Removing a prefix cannot grow the
    // estimate, so find the earliest fitting suffix without repeatedly converting every overlapping suffix.
    let start = first + 1
    let end = input.turn.end
    while (start < end) {
      const middle = Math.floor((start + end) / 2)
      const size = yield* input.estimate({
        messages: input.messages.slice(middle, input.turn.end),
        model: input.model,
      })
      if (size > input.budget) {
        start = middle + 1
        continue
      }
      end = middle
    }
    if (start === input.turn.end) return undefined
    return { start, id: input.messages[start]!.info.id } satisfies Tail
  })
}

/**
 * The recent turns a summary keeps word for word, within the preserve budget. With a `floor` (a fork's first own
 * message) the kept tail starts at or after it: the history before it is the parent's, which the fork's own messages
 * cannot point back to.
 */
export const select = Effect.fn("SessionCompaction.select")(function* (input: {
  messages: SessionV1.WithParts[]
  cfg: ConfigV1.Info
  model: Provider.Model
  floor?: MessageID
  /** What the agent's instructions and tools take of the window, where that was counted. */
  fixed?: number
  /** The run goes on after the summary, so the newest message is still to be answered when it has no reply. */
  waits?: boolean
  training?: boolean
}) {
  const order = input.floor && MessageOrder.to(input.messages, input.floor)
  const all = turns(input.messages).filter((turn) => !order || order(input.messages[turn.start]!) >= 0)
  const newest = all.at(-1)
  // It stays word for word whatever its size: from a summary alone the model would not know what it was asked.
  const waiting = input.waits && newest && newest.end - newest.start === 1 ? newest : undefined
  const limit = Math.max(input.cfg.compaction?.tail_turns ?? DEFAULT_TAIL_TURNS, waiting ? 1 : 0)
  if (limit <= 0) return { head: input.messages, tail_start_id: undefined }
  const budget = preserveRecentBudget(input)
  if (!all.length) return { head: input.messages, tail_start_id: undefined }
  const recent = all.slice(-limit)
  const sizes = yield* Effect.forEach(
    recent,
    (turn) =>
      estimate({
        messages: input.messages.slice(turn.start, turn.end),
        model: input.model,
        training: input.training,
      }),
    { concurrency: 1 },
  )

  let total = 0
  let keep: Tail | undefined
  for (let i = recent.length - 1; i >= 0; i--) {
    const turn = recent[i]!
    const size = sizes[i]
    if (turn === waiting || total + size <= budget) {
      total += size
      keep = { start: turn.start, id: turn.id }
      continue
    }
    const remaining = budget - total
    const split = yield* splitTurn({
      messages: input.messages,
      turn,
      model: input.model,
      budget: remaining,
      estimate: (part) => estimate({ ...part, training: input.training }),
    })
    if (split) keep = split
    else if (!keep) {
      yield* Effect.logInfo("tail fallback", { budget, size, total })
    }
    break
  }

  if (!keep || keep.start === 0) return { head: input.messages, tail_start_id: undefined }
  return {
    head: input.messages.slice(0, keep.start),
    tail_start_id: keep.id,
  }
})

export interface Interface {
  readonly isOverflow: (input: {
    tokens: SessionV1.Assistant["tokens"]
    model: Provider.Model
  }) => Effect.Effect<boolean>
  readonly prune: (input: { sessionID: SessionID }) => Effect.Effect<void>
  /** With compaction.clear on, clears old tool output inside a long run; true when it cleared some. */
  readonly clear: (input: { sessionID: SessionID; tokens: SessionV1.Assistant["tokens"] }) => Effect.Effect<boolean>
  readonly process: (input: {
    parentID: MessageID
    messages: SessionV1.WithParts[]
    sessionID: SessionID
    auto: boolean
    overflow?: boolean
    /** What the summary must keep besides the conversation, such as a research run's digest. */
    context?: readonly string[]
    /** A fork's first own message: the kept tail and an overflow's replayed message come from it or after it. */
    floor?: MessageID
    /** Whether the person lets this model, which may train, see the screen. */
    training?: (model: Provider.Model) => Effect.Effect<boolean>
  }) => Effect.Effect<"continue" | "stop">
  readonly create: (input: {
    sessionID: SessionID
    agent: string
    model: { providerID: ProviderV2.ID; modelID: ModelV2.ID }
    /** What the person chose when `model` is the one Codium Auto picked for the message (its `selected`). */
    selected?: { providerID: ProviderV2.ID; modelID: ModelV2.ID }
    auto: boolean
    overflow?: boolean
  }) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@vector/SessionCompaction") {}

export const use = serviceUse(Service)

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const config = yield* Config.Service
    const session = yield* Session.Service
    const agents = yield* Agent.Service
    const plugin = yield* Plugin.Service
    const processors = yield* SessionProcessor.Service
    const provider = yield* Provider.Service
    const events = yield* EventV2Bridge.Service
    const flags = yield* RuntimeFlags.Service

    // The model Codium Auto picks for a summary: standard work over the history it summarises (`visible`, after the
    // last compaction boundary).
    const autoSummary = (visible: readonly SessionV1.WithParts[]) =>
      provider.codiumAuto({ tier: "standard", contextTokens: SessionCodiumAuto.contextTokens(visible) })

    const isOverflow = Effect.fn("SessionCompaction.isOverflow")(function* (input: {
      tokens: SessionV1.Assistant["tokens"]
      model: Provider.Model
    }) {
      return overflow({
        cfg: yield* config.get(),
        tokens: input.tokens,
        model: input.model,
        outputTokenMax: flags.outputTokenMax,
      })
    })

    // goes backwards through parts until there are PRUNE_PROTECT tokens worth of tool
    // calls, then erases output of older tool calls to free context space.
    // Clearing changes the history, so the provider writes it to its cache again. That costs nothing extra only once
    // the cache has expired, when the whole history is re-sent at the cache-write price anyway, so it runs only then.
    const prune = Effect.fn("SessionCompaction.prune")(function* (input: { sessionID: SessionID }) {
      const cfg = yield* config.get()
      if (cfg.compaction?.prune === false) return

      const msgs = yield* session
        .messages({ sessionID: input.sessionID })
        .pipe(Effect.catchIf(NotFoundError.isInstance, () => Effect.succeed(undefined)))
      if (!msgs) return
      const last = msgs.findLast((msg) => msg.info.role === "assistant" && msg.info.time.completed)?.info
      if (last?.role !== "assistant" || !last.time.completed) return
      const model = yield* provider
        .getModel(last.providerID, last.modelID)
        .pipe(Effect.catchIf(Provider.ModelNotFoundError.isInstance, () => Effect.succeed(undefined)))
      if (Date.now() - last.time.completed <= (model ? ProviderTransform.cacheLifetime(model) : 60 * 60_000)) return
      yield* Effect.logInfo("pruning")

      const found = clearable(msgs, { keepTurns: 2, protect: PRUNE_PROTECT })
      yield* Effect.logInfo("found", { pruned: found.tokens })
      if (found.tokens > PRUNE_MINIMUM) yield* markCleared(found.parts)
    })

    // Inside a long run the history only grows until compaction. Clearing rewrites the cached history after the first
    // cleared output, so it waits until enough can go to pay for that rewrite.
    const clear = Effect.fn("SessionCompaction.clear")(function* (input: {
      sessionID: SessionID
      tokens: SessionV1.Assistant["tokens"]
    }) {
      const cfg = yield* config.get()
      if (cfg.compaction?.clear !== true) return false
      const used =
        input.tokens.total ||
        input.tokens.input + input.tokens.output + input.tokens.cache.read + input.tokens.cache.write
      if (used < CLEAR_TRIGGER) return false
      const msgs = yield* session
        .messages({ sessionID: input.sessionID })
        .pipe(Effect.catchIf(NotFoundError.isInstance, () => Effect.succeed(undefined)))
      if (!msgs) return false
      // The newest reply's tool results go to the model for the first time in the request about to be built.
      const unseen = msgs.findLast((msg) => msg.info.role === "assistant")?.info.id
      const found = clearable(msgs, { keepTurns: 0, protect: CLEAR_PROTECT, skip: unseen })
      if (found.tokens < CLEAR_MINIMUM) return false
      yield* markCleared(found.parts)
      return true
    })

    const markCleared = Effect.fn("SessionCompaction.markCleared")(function* (parts: SessionV1.ToolPart[]) {
      for (const part of parts) {
        if (part.state.status === "completed") {
          part.state.time.compacted = Date.now()
          yield* session.updatePart(part)
        }
      }
      yield* Effect.logInfo("pruned", { count: parts.length })
    })

    const processCompaction = Effect.fn("SessionCompaction.process")(function* (input: {
      parentID: MessageID
      messages: SessionV1.WithParts[]
      sessionID: SessionID
      auto: boolean
      overflow?: boolean
      context?: readonly string[]
      floor?: MessageID
      training?: (model: Provider.Model) => Effect.Effect<boolean>
    }) {
      const parent = input.messages.findLast((m) => m.info.id === input.parentID)
      if (!parent || parent.info.role !== "user") {
        throw new Error(`Compaction parent must be a user message: ${input.parentID}`)
      }
      const userMessage = parent.info
      const compactionPart = parent.parts.find((part): part is SessionV1.CompactionPart => part.type === "compaction")

      let messages = input.messages
      let replay:
        | {
            info: SessionV1.User
            parts: SessionV1.Part[]
          }
        | undefined
      if (input.overflow) {
        const idx = input.messages.findIndex((m) => m.info.id === input.parentID)
        const order = input.floor && MessageOrder.to(input.messages, input.floor)
        for (let i = idx - 1; i >= 0; i--) {
          const msg = input.messages[i]
          if (order && order(msg) < 0) break
          if (msg.info.role === "user" && !msg.parts.some((p) => p.type === "compaction")) {
            replay = { info: msg.info, parts: msg.parts }
            messages = input.messages.slice(0, i)
            break
          }
        }
        const hasContent =
          replay && messages.some((m) => m.info.role === "user" && !m.parts.some((p) => p.type === "compaction"))
        if (!hasContent) {
          replay = undefined
          messages = input.messages
        }
      }

      const agent = yield* agents.get("compaction")
      const offered = (ref: { providerID: ProviderV2.ID; modelID: ModelV2.ID }) =>
        provider
          .getModel(ref.providerID, ref.modelID)
          .pipe(Effect.tapError(ZdrLog.notOffered(provider, { sessionID: input.sessionID, agent: "compaction" })))
      // A compaction that waited can outlive the model it was asked for on, and would then fail before every later
      // message. The newest message's model gets the conversation next anyway.
      const inUse = MessageV2.latest(input.messages).user?.model ?? userMessage.model
      const primary = yield* offered(userMessage.model).pipe(
        Effect.catchIf(Provider.ModelNotFoundError.isInstance, () => offered(inUse)),
        Effect.orDie,
      )
      // Codium Auto as the compaction agent's own model is a listing entry the gateway never serves: the summary runs
      // on the model Auto picks for it, whichever provider the session is on. When the agent's model cannot be had, the
      // summary runs on the session's, which was offered and gets the conversation anyway.
      const model =
        isFreeModel(primary) || !agent.model
          ? primary
          : yield* (
              SessionCodiumAuto.isAuto(agent.model) ? autoSummary(input.messages) : Effect.succeed(agent.model)
            ).pipe(
              Effect.flatMap(offered),
              Effect.catchIf(Provider.ModelNotFoundError.isInstance, (error) =>
                Effect.logWarning("the compaction agent's model cannot be had, so the session's is used", {
                  "session.id": input.sessionID,
                  error: error.message,
                }).pipe(Effect.as(primary)),
              ),
            )
      // A summary gains little from the high reasoning budget a session may run at, so compaction stops at medium.
      const variant =
        ["high", "xhigh", "max"].includes(userMessage.model.variant ?? "") && model.variants?.medium
          ? "medium"
          : userMessage.model.variant
      const cfg = yield* config.get()
      // What was sent after the compaction was asked for is no part of the summary: it still waits for its answer.
      const asked = compactionPart ? messages.findIndex((message) => message.info.id === input.parentID) : -1
      const history = asked === -1 ? messages : messages.slice(0, asked)
      const prior = completedCompactions(history)
      const hidden = new Set(prior.flatMap((item) => [item.userIndex, item.assistantIndex]))
      const previousSummary = prior.at(-1)?.summary
      // What is kept word for word has to fit the model that goes on, which can have less room than the one that writes
      // the summary.
      const next = history.findLast(
        (message) => message.info.role === "user" && !message.parts.some((part) => part.type === "compaction"),
      )?.info
      const goesOn =
        next?.role === "user"
          ? yield* provider.getModel(next.model.providerID, next.model.modelID).pipe(Effect.option)
          : Option.none<Provider.Model>()
      const reads =
        Option.isSome(goesOn) && usable({ cfg, model: goesOn.value }) < usable({ cfg, model }) ? goesOn.value : model
      const training = input.training ?? (() => Effect.succeed(false))
      const selected = yield* select({
        messages: history.filter((_, index) => !hidden.has(index)),
        cfg,
        model: reads,
        training: yield* training(reads),
        floor: input.floor,
        fixed: yield* fixed({ messages: input.messages, model, training: yield* training(model) }),
        waits: input.auto && !input.overflow,
      })
      // Allow plugins to inject context or replace compaction prompt.
      const compacting = yield* plugin.trigger(
        "experimental.session.compacting",
        { sessionID: input.sessionID },
        { context: [], prompt: undefined },
      )
      // The caller's context (a research run's digest) goes with a plugin's own prompt too.
      const nextPrompt = compacting.prompt
        ? [compacting.prompt, ...(input.context ?? [])].join("\n\n")
        : buildPrompt({ previousSummary, context: [...compacting.context, ...(input.context ?? [])] })
      const conversation = Effect.fnUntraced(function* (refused: boolean) {
        // A summary is saved and sent from then on, so it is written without recalled memory, which may be forgotten
        // later.
        const msgs = structuredClone(MessageV2.asRead(selected.head).map(SessionMemory.withoutRecall))
        yield* shorten({ messages: msgs, model, cfg, refused })
        yield* plugin.trigger("experimental.chat.messages.transform", {}, { messages: msgs })
        const read = yield* MessageV2.toModelMessagesEffect(msgs, model, SUMMARISED)
        return [
          // What an earlier summary kept can start in the middle of a turn, and Bedrock and Gemini refuse a conversation
          // that starts with a reply.
          ...(read[0]?.role === "assistant"
            ? [{ role: "user" as const, content: "The conversation goes on here, in the middle of a turn." }]
            : []),
          ...read,
          {
            role: "user" as const,
            content: [{ type: "text" as const, text: nextPrompt }],
          },
        ]
      })
      const ctx = yield* InstanceState.context
      const msg: SessionV1.Assistant = {
        id: MessageID.after(yield* session.newestMessageID(input.sessionID)),
        role: "assistant",
        parentID: input.parentID,
        sessionID: input.sessionID,
        mode: "compaction",
        agent: "compaction",
        variant,
        summary: true,
        path: {
          cwd: ctx.directory,
          root: ctx.worktree,
        },
        cost: 0,
        tokens: {
          output: 0,
          input: 0,
          reasoning: 0,
          cache: { read: 0, write: 0 },
        },
        modelID: model.id,
        providerID: model.providerID,
        time: {
          created: Date.now(),
        },
      }
      yield* session.updateMessage(msg)
      const planning =
        PlanHold.held((yield* session.get(input.sessionID).pipe(Effect.orDie)).permission) ||
        Plan.planning(yield* session.messages({ sessionID: input.sessionID }).pipe(Effect.orDie))
      const processor = yield* processors.create({
        assistantMessage: msg,
        sessionID: input.sessionID,
        model,
        planning,
      })
      const asks = { shortest: true }
      const write = (messages: ModelMessage[], reply: { room: number; most?: number }) =>
        processor.process({
          user: { ...userMessage, model: { ...userMessage.model, variant } },
          agent,
          sessionID: input.sessionID,
          tools: {},
          system: [],
          // The summary replaces this history, so nothing reads its prefix back from the cache.
          cache: false,
          messages,
          model,
          ...(model.limit.context > 0 ? reply : {}),
          limited: (reply) => {
            asks.shortest = reply.shortest
          },
        })
      const first = yield* conversation(input.overflow === true)
      const estimated = Token.estimate(JSON.stringify([agent.prompt ?? "", first]))
      const once = yield* write(first, left(model, { counted: 0, estimated }))
      // Refused all the same, it goes out once more with the shortest reply, and then without the middle of long
      // messages, unless that would be the same request again.
      const short = once === "compact" && !asks.shortest ? yield* write(first, { room: HEADROOM }) : once
      const second = short === "compact" ? yield* conversation(true) : first
      const result =
        short === "compact" && !isDeepStrictEqual(first, second) ? yield* write(second, { room: HEADROOM }) : short

      if (result === "compact") {
        processor.message.error = new SessionV1.ContextOverflowError({
          message: "This conversation is too long for the model to summarize. Choose a model with more room.",
        }).toObject()
        processor.message.finish = "error"
        yield* session.updateMessage(processor.message)
        yield* events.publish(Session.Event.Error, { sessionID: input.sessionID, error: processor.message.error })
        return "stop"
      }

      // A summary that says nothing would replace the conversation with nothing.
      if (result === "continue" && processor.message.finish) {
        const blocked = processor.message.finish === "content-filter"
        const written = yield* session
          .findMessage(input.sessionID, (message) => message.info.id === msg.id)
          .pipe(Effect.orDie)
        if (blocked || Option.isNone(written) || !summaryText(written.value)) {
          processor.message.error = (
            blocked
              ? new SessionV1.ContentFilterError({
                  message: "The summary was blocked by the provider's content filter",
                })
              : new SessionV1.APIError({
                  message: "The model wrote an empty summary. Try again or choose another model.",
                  isRetryable: false,
                })
          ).toObject()
          yield* session.updateMessage(processor.message)
          yield* events.publish(Session.Event.Error, { sessionID: input.sessionID, error: processor.message.error })
          return "stop"
        }
      }

      if (compactionPart && selected.tail_start_id && compactionPart.tail_start_id !== selected.tail_start_id) {
        yield* session.updatePart({
          ...compactionPart,
          tail_start_id: selected.tail_start_id,
        })
      }

      if (result === "continue" && input.auto) {
        const stored = yield* session.messages({ sessionID: input.sessionID }).pipe(Effect.orDie)
        const asked = stored.flatMap((message) =>
          message.info.role === "user" && !message.parts.some((part) => part.type === "compaction")
            ? [{ info: message.info, parts: message.parts }]
            : [],
        )
        // The newest message says who goes on: it can have come, for another agent or model, after the compaction's.
        const newest = asked.at(-1)?.info ?? userMessage
        // One of the person's that did is answered next in any case, by its own agent and model.
        const waits = asked.some((message) => message.info.id > input.parentID && Plan.spoken(message.parts))
        // One that the summary was written ahead of has no reply yet, and stands before this one word for word.
        const unanswered =
          newest.id < input.parentID &&
          !stored.some((message) => message.info.role === "assistant" && message.info.parentID === newest.id)
        if (replay) {
          const original = replay.info
          // The person may have asked for a plan while the summary was written; the message put back must not end that.
          const planning = newest.agent !== "plan" && Plan.planning(stored)
          const replayMsg = yield* session.updateMessage({
            id: MessageID.after(yield* session.newestMessageID(input.sessionID)),
            role: "user",
            sessionID: input.sessionID,
            time: { created: Date.now() },
            agent: planning ? "plan" : newest.agent,
            model: newest.model,
            ...(newest.selected ? { selected: newest.selected } : {}),
            format: original.format,
            tools: original.tools,
            system: original.system,
          })
          for (const part of replay.parts) {
            if (part.type === "compaction") continue
            const replayPart =
              part.type === "file" && MessageV2.isMedia(part.mime)
                ? { type: "text" as const, text: `[Attached ${part.mime}: ${part.filename ?? "file"}]` }
                : part.type === "text" && SessionMemory.recall(part)
                  ? { ...part, text: "" }
                  : part
            yield* session.updatePart({
              ...replayPart,
              // Names the message this one repeats, so Share lists the question once. No model is sent a user text's
              // metadata.
              ...(replayPart.type === "text"
                ? {
                    metadata: {
                      ...("metadata" in replayPart ? replayPart.metadata : {}),
                      [MessageV2.REPLAY]: original.id,
                    },
                  }
                : {}),
              id: PartID.ascending(),
              messageID: replayMsg.id,
              sessionID: input.sessionID,
            })
          }
        }

        if (!replay && !waits) {
          const info = yield* provider.getProvider(newest.model.providerID)
          if (
            unanswered ||
            (yield* plugin.trigger(
              "experimental.compaction.autocontinue",
              {
                sessionID: input.sessionID,
                agent: newest.agent,
                model: yield* provider.getModel(newest.model.providerID, newest.model.modelID).pipe(Effect.orDie),
                provider: {
                  source: info.source,
                  info,
                  options: info.options,
                },
                message: userMessage,
                overflow: input.overflow === true,
              },
              { enabled: true },
            )).enabled
          ) {
            const continueMsg = yield* session.updateMessage({
              id: MessageID.after(yield* session.newestMessageID(input.sessionID)),
              role: "user",
              sessionID: input.sessionID,
              time: { created: Date.now() },
              agent: newest.agent,
              model: newest.model,
              ...(newest.selected ? { selected: newest.selected } : {}),
            })
            const text =
              (input.overflow
                ? "The previous request exceeded the provider's size limit due to large media attachments. The conversation was compacted and media files were removed from context. If the user was asking about attached images or files, explain that the attachments were too large to process and suggest they try again with smaller or fewer files.\n\n"
                : "") +
              (unanswered
                ? "The conversation before the last message was summarized. That message has not been answered yet: answer it now."
                : "Continue if you have next steps, or stop and ask for clarification if you are unsure how to proceed.")
            yield* session.updatePart({
              id: PartID.ascending(),
              messageID: continueMsg.id,
              sessionID: input.sessionID,
              type: "text",
              // Internal marker for auto-compaction followups so provider plugins
              // can distinguish them from manual post-compaction user prompts.
              // This is not a stable plugin contract and may change or disappear.
              metadata: { compaction_continue: true },
              synthetic: true,
              text,
              time: {
                start: Date.now(),
                end: Date.now(),
              },
            })
          }
        }
      }

      if (processor.message.error) return "stop"
      if (result === "continue") {
        yield* events.publish(Event.Compacted, { sessionID: input.sessionID })
      }
      return result
    })

    const create = Effect.fn("SessionCompaction.create")(function* (input: {
      sessionID: SessionID
      agent: string
      model: { providerID: ProviderV2.ID; modelID: ModelV2.ID }
      selected?: { providerID: ProviderV2.ID; modelID: ModelV2.ID }
      auto: boolean
      overflow?: boolean
    }) {
      // A summary for a session on Codium Auto runs on the model Auto picks for it; the session stays on Auto. An
      // automatic compaction hands over the model Auto already picked for the message, with Auto as `selected`: the
      // summary and the continue message after it stay on that pick, and the session stays on Auto.
      const auto = SessionCodiumAuto.isAuto(input.model)
      const selected = auto ? { providerID: input.model.providerID, modelID: input.model.modelID } : input.selected
      const model = auto
        ? yield* autoSummary(
            MessageV2.filterCompacted(
              (yield* session.messages({ sessionID: input.sessionID }).pipe(Effect.orDie)).toReversed(),
            ),
          ).pipe(
            // When Auto cannot run, the session gets the notice a turn would and nothing is sent.
            Effect.tapError((err) =>
              events.publish(Session.Event.Error, {
                sessionID: input.sessionID,
                error: SessionCodiumAuto.notice(err),
              }),
            ),
            Effect.orDie,
          )
        : input.model
      const msg = yield* session.updateMessage({
        id: MessageID.after(yield* session.newestMessageID(input.sessionID)),
        role: "user",
        // Not rebuilt: the loop hands over the last user message's model with its variant.
        model,
        ...(selected ? { selected } : {}),
        sessionID: input.sessionID,
        agent: input.agent,
        time: { created: Date.now() },
      })
      yield* session.updatePart({
        id: PartID.ascending(),
        messageID: msg.id,
        sessionID: msg.sessionID,
        type: "compaction",
        auto: input.auto,
        overflow: input.overflow,
      })
    })

    return Service.of({
      isOverflow,
      prune,
      clear,
      process: processCompaction,
      create,
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [
    Config.node,
    Session.node,
    Agent.node,
    Plugin.node,
    SessionProcessor.node,
    Provider.node,
    EventV2Bridge.node,
    RuntimeFlags.node,
  ],
})

// Walks back from the newest message, skipping the newest `keepTurns` user turns and the newest `protect` tokens of
// tool output, and collects the older completed tool outputs that are still in the history.
function clearable(msgs: SessionV1.WithParts[], input: { keepTurns: number; protect: number; skip?: string }) {
  const parts: SessionV1.ToolPart[] = []
  let total = 0
  let tokens = 0
  let turns = 0
  loop: for (let msgIndex = msgs.length - 1; msgIndex >= 0; msgIndex--) {
    const msg = msgs[msgIndex]
    if (msg.info.role === "user") turns++
    if (turns < input.keepTurns) continue
    if (msg.info.role === "assistant" && msg.info.summary) break loop
    if (msg.info.id === input.skip) continue
    for (let partIndex = msg.parts.length - 1; partIndex >= 0; partIndex--) {
      const part = msg.parts[partIndex]
      if (part.type !== "tool") continue
      if (part.state.status !== "completed") continue
      if (PRUNE_PROTECTED_TOOLS.includes(part.tool)) continue
      if (part.state.time.compacted) break loop
      const estimate = Token.estimate(part.state.output)
      total += estimate
      if (total <= input.protect) continue
      tokens += estimate
      parts.push(part)
    }
  }
  return { parts, tokens }
}

export * as SessionCompaction from "./compaction"
