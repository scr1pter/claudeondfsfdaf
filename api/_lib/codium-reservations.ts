import { Option } from "effect"
import type { ModelPlanModel } from "./model-plan-config.js"
import { stripeRecord } from "./model-plan-stripe.js"

export type CapturedReservation = {
  tag: string
  contextLength: number
  maxOutputTokens: number
  /** The highest captured rates, cache writes and long prompts included. */
  inputPrice: number
  outputPrice: number
  /** The highest rates of a prompt shorter than `promptTokens`, where the route prices long prompts higher. */
  below?: { promptTokens: number; inputPrice: number; outputPrice: number }
}

/** Historical bounds only: exact bytes are pinned by the A15 manifest. They do not certify live route acceptance. */
export const RESERVATION_CAPTURE = {
  date: "2026-10-23",
  sha256: "3c37e89169bc4ccb0a4792f5bbb65ce97340731fcf1dcf6018ee95d7805889e0",
} as const
export const CAPTURED_RESERVATIONS: Readonly<Record<string, CapturedReservation>> = {
  "deepseek/deepseek-v4.1-flash-1017": {
    tag: "nebius/fp8",
    contextLength: 1048576,
    maxOutputTokens: 943718,
    inputPrice: 0.3,
    outputPrice: 1.2,
  },
  "anthropic/claude-haiku-5.5": {
    tag: "amazon-bedrock",
    contextLength: 1000000,
    maxOutputTokens: 128000,
    inputPrice: 1,
    outputPrice: 2.5,
    below: { promptTokens: 100000, inputPrice: 0.2, outputPrice: 0.5 },
  },
  "openai/gpt-6-luna": {
    tag: "azure",
    contextLength: 1050000,
    maxOutputTokens: 128000,
    inputPrice: 0.25,
    outputPrice: 0.75,
    below: { promptTokens: 272000, inputPrice: 0.125, outputPrice: 0.5 },
  },
  "google/gemini-4-argon": {
    tag: "google-vertex/global",
    contextLength: 1048576,
    maxOutputTokens: 943718,
    // Google's cache write is the storage alone, so it comes on top of the prompt price: 2 and 0.1875.
    inputPrice: 2.1875,
    outputPrice: 10,
  },
}

/**
 * The largest request Codium takes for each model: `input` in tokens as Vector counts them (four bytes each), which is
 * where Vector's clients compact a conversation, and `output`, the longest reply. The gateway refuses a longer prompt,
 * lowers a longer reply to `output`, and never sets aside more than this request can cost.
 *
 * Most entries are the model's whole window less its reply. Terra, Grok, Opus, Astra and Fable are smaller, so that one
 * request, with the second attempt Max and Ultra may make, fits the smallest day of the lowest plan that has the model:
 * a normal Plus day, and a new Max plan's day before its first 72 hours are over (POOL_RAMP).
 *
 * To undo the policy, empty this table: a model that is not in it sets aside its whole native window for every request,
 * and only its catalog window limits it.
 */
export const LARGEST_REQUESTS: Readonly<Record<string, { input: number; output: number }>> = {
  "deepseek/deepseek-v4.1-flash-1017": { input: 245_760, output: 16_384 },
  "deepseek/deepseek-v4.1-flash-1017:long": { input: 751_616, output: 16_384 },
  "anthropic/claude-haiku-5.5": { input: 48_000, output: 16_000 },
  "openai/gpt-6-luna": { input: 247_808, output: 8_192 },
  "openai/gpt-6.1-terra": { input: 100_000, output: 8_192 },
  "x-ai/grok-4.7": { input: 70_000, output: 8_192 },
  "google/gemini-4-argon": { input: 119_808, output: 8_192 },
  "google/gemini-4-argon:long": { input: 759_808, output: 8_192 },
  "google/gemini-4-argon:fast": { input: 119_808, output: 8_192 },
  "anthropic/claude-sonnet-5.5": { input: 183_616, output: 16_384 },
  "openai/gpt-6.1-sol": { input: 119_808, output: 8_192 },
  "openai/gpt-6.1-sol:deep": { input: 111_616, output: 16_384 },
  "openai/gpt-6.1-sol:deepest": { input: 223_232, output: 32_768 },
  "anthropic/claude-opus-5.5": { input: 144_000, output: 32_768 },
  "openai/gpt-6-astra": { input: 55_000, output: 16_384 },
  "anthropic/claude-fable-5.1": { input: 55_000, output: 16_384 },
}

/**
 * The bytes of JSON one input token of the limit allows: the four bytes Vector counts, and a tenth more for JSON's
 * escapes, which the window check leaves out.
 */
const REQUEST_BYTES_PER_TOKEN = 4.4
/** What a provider adds around the messages and tools of one request, in tokens. */
const FRAMING_TOKENS = 2_000
/** Amounts set aside for smaller requests lie this far apart: the estimate's step (P2). */
const HOLD_STEP = 1.5

/** The most a request may bill: prompt and reply in tokens. */
export type RequestSize = { prompt: number; output: number }

/**
 * The most tokens a provider can bill for the prompt of `body`, the JSON the gateway sends, as long as the provider
 * writes JSON compactly: one for each byte, since a token stands for at least one byte and the gateway does not know the
 * tokenizer. Some tokenizers first replace compatibility characters (NFKC), which can make text longer, so the longer
 * of the two forms counts. A provider can also read the JSON in a tool call's arguments or a tool's result and write it
 * out again, so each of these counts in the longer of its versions. Real text is about a quarter of this.
 *
 * Compactly means as JSON.stringify writes it. A space after each comma, \u00e9 for é or Infinity for 1e999 can be
 * longer and is not counted, so a route is accepted only once it is known how its provider writes a request's tools,
 * arguments and results into the prompt (ROUTE_ACCEPTANCES).
 */
export function billablePrompt(body: unknown) {
  const text = JSON.stringify(body)
  const rewrites = rewrittenJson(body)
  const bytes = (form: (text: string) => string) =>
    rewrites.reduce(
      (total, json) =>
        total + Math.max(0, Buffer.byteLength(form(json.rewritten)) - Buffer.byteLength(form(json.sent))),
      Buffer.byteLength(form(text)),
    )
  return (
    Math.max(
      bytes((text) => text),
      bytes(normalized),
    ) + FRAMING_TOKENS
  )
}

/**
 * NFKC sorts a run of combining marks in quadratic time, and a customer can send a run as long as the request: 100 KB
 * would stop every other request in the process for seconds. So a joiner breaks the run after every 30 marks at most, as
 * in Unicode's stream-safe text format (UAX 15). That keeps the work in step with the length and only adds bytes. The
 * two halfwidth voiced marks are letters that become combining marks. The pattern takes every run, short ones too,
 * because looking only for 30 marks reads a run of 29 again from each of its marks.
 */
function normalized(text: string) {
  return text
    .replace(/[\p{M}\uff9e\uff9f]{1,30}/gu, (run) => (run.length < 30 ? run : `${run}\u034f`))
    .normalize("NFKC")
}

/**
 * Only an exponent (1e20 is written 100000000000000000000) or an escape can be longer once JSON is written out again.
 * This runs on every request, so text without either is not parsed.
 */
const LENGTHENS = /\d[eE]|\\u/
const rewriteJson = Option.liftThrowable((text: string) => JSON.stringify(JSON.parse(text)))

/** The tool-call arguments and tool results of `body` that can grow, as sent and as written out again, if JSON. */
function rewrittenJson(body: unknown) {
  const messages = stripeRecord(body) && Array.isArray(body.messages) ? body.messages.filter(stripeRecord) : []
  return messages
    .flatMap((message) => [
      ...(Array.isArray(message.tool_calls)
        ? message.tool_calls.map((call) =>
            stripeRecord(call) && stripeRecord(call.function) ? call.function.arguments : undefined,
          )
        : []),
      ...(message.role === "tool" ? resultTexts(message.content) : []),
    ])
    .flatMap((sent) => {
      if (typeof sent !== "string" || !LENGTHENS.test(sent)) return []
      return Option.toArray(rewriteJson(sent)).map((rewritten) => ({ sent, rewritten }))
    })
}

/** A tool result's text as a provider can read it: whole or, when it comes in parts, joined and each part by itself. */
function resultTexts(content: unknown) {
  if (!Array.isArray(content)) return [content]
  const parts = content.map((part) => (stripeRecord(part) && typeof part.text === "string" ? part.text : ""))
  return parts.length > 1 ? [parts.join(""), ...parts] : parts
}

/**
 * `model`'s largest request: its longest reply, its window (prompt and reply, as Vector counts them) and, for a model
 * in LARGEST_REQUESTS, the most its prompt may bill.
 */
export function largestRequest(model: ModelPlanModel) {
  const limit = LARGEST_REQUESTS[model.id]
  if (!limit) return { output: model.maxOutputTokens, window: model.contextLength }
  const output = Math.min(model.maxOutputTokens, limit.output)
  const input = Math.min(model.contextLength - output, limit.input)
  return { output, window: input + output, prompt: Math.floor(input * REQUEST_BYTES_PER_TOKEN) + FRAMING_TOKENS }
}

/**
 * What one attempt sets aside, in whole micro-dollars: the largest request `model` takes, or `request` when it is
 * smaller. The prompt counts in full at the highest captured input or cache-write rate its length can reach, and never
 * more tokens than the native window holds; the reply counts at its limit. A smaller request's amount is rounded up to
 * a step, so a client that varies one request reads what is left no finer than the estimate shows it. Undefined without
 * captured evidence for the route.
 */
export function capturedReservationMicro(
  model: ModelPlanModel,
  request?: RequestSize,
  captured = CAPTURED_RESERVATIONS[model.upstream ?? model.id],
) {
  if (
    !captured ||
    !Number.isFinite(model.inputPrice) ||
    model.inputPrice <= 0 ||
    !Number.isFinite(model.outputPrice) ||
    model.outputPrice <= 0 ||
    (model.providerOnly && (model.providerOnly.length !== 1 || model.providerOnly[0] !== captured.tag)) ||
    !Number.isSafeInteger(model.maxOutputTokens) ||
    model.maxOutputTokens < 1 ||
    model.maxOutputTokens > captured.maxOutputTokens
  )
    return undefined
  const price = (size: RequestSize) => {
    const prompt = Math.min(size.prompt, captured.contextLength)
    const rates = captured.below && prompt < captured.below.promptTokens ? captured.below : captured
    return Math.ceil(
      prompt * Math.max(rates.inputPrice, model.inputPrice) +
        size.output * Math.max(rates.outputPrice, model.outputPrice),
    )
  }
  const largest = largestRequest(model)
  const most = price({ prompt: largest.prompt ?? captured.contextLength, output: largest.output })
  if (!Number.isSafeInteger(most) || most < 1) return undefined
  if (!request || largest.prompt === undefined) return most
  const cost = price(request)
  const step = Math.ceil(HOLD_STEP ** Math.ceil(Math.log(cost) / Math.log(HOLD_STEP)))
  return Math.min(most, Math.max(cost, step))
}

/**
 * Deliberately empty until an approved external acceptance artifact establishes every premise. Neither environment
 * configuration nor historical metadata can insert an acceptance. No provider call was made to populate this list.
 */
export const ROUTE_ACCEPTANCES: readonly {
  model: string
  tag: string
  captureSha256: string
  source: string
  acceptedAt: number
  nativeWindowEnforced: true
  outputIncludesReasoning: true
  exactTagWithZdr: true
  /** Includes how the provider writes tools, arguments and results into the prompt: see billablePrompt. */
  capturedRatesBoundCharges: true
}[] = []
