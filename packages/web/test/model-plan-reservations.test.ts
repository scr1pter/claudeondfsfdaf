import { createHash } from "node:crypto"
import { expect, test } from "bun:test"
import { CODIUM_MODELS, CODIUM_TIER_MODELS } from "../../../api/_lib/codium-catalog"
import { ENTITLEMENTS } from "@vectordevai/schema/codium-entitlements"
import { CodiumPlan } from "@vectordevai/schema/codium-plan"
import { POOL_RAMP } from "../../../api/_lib/codium-limits"
import {
  billablePrompt,
  CAPTURED_RESERVATIONS,
  LARGEST_REQUESTS,
  largestRequest,
  RESERVATION_CAPTURE,
  ROUTE_ACCEPTANCES,
  capturedReservationMicro,
  type CapturedReservation,
} from "../../../api/_lib/codium-reservations"
import { modelPlanRequest, requireModelPlanContext } from "../../../api/_lib/model-plan-chat"
import {
  configuredPlanModels,
  effectiveModel,
  modelAccess,
  modelPlanAttempts,
  modelPlanRequestCredits,
  modelPlanReservation,
  nominalModelPlanRequestCredits,
  type ModelPlanModel,
} from "../../../api/_lib/model-plan-config"
import { gatewayPlanModels, verifiedGatewayModel } from "../../../api/_lib/model-plan-catalog-policy"
import snapshot from "./fixtures/codium-endpoints-2026-10-23.json"

test("reservation bounds match the pinned historical bytes and every captured native limit/rate tier", async () => {
  const bytes = await Bun.file(new URL("./fixtures/codium-endpoints-2026-10-23.json", import.meta.url)).arrayBuffer()
  expect(createHash("sha256").update(new Uint8Array(bytes)).digest("hex")).toBe(RESERVATION_CAPTURE.sha256)
  for (const [id, bound] of Object.entries(CAPTURED_RESERVATIONS)) {
    const model = snapshot.models.find((model) => model.id === id)!
    const endpoint = snapshot.endpoints.find((endpoint) => endpoint.model_id === id && endpoint.tag === bound.tag)!
    expect(bound.contextLength).toBe(Math.min(model.context_length, endpoint.context_length))
    expect(bound.maxOutputTokens).toBe(endpoint.max_completion_tokens)
    const pricing: Record<string, unknown> = endpoint.pricing
    // A route with a higher price for long prompts also gives the rates below its threshold; every other has one tier.
    const overrides: Record<string, unknown>[] = Array.isArray(pricing.overrides) ? pricing.overrides : []
    const override = overrides.at(0)
    expect(overrides.length).toBeLessThanOrEqual(1)
    const highest = { ...pricing, ...override }
    expect(bound.inputPrice).toBe(Math.max(inputRate(pricing), inputRate(highest)))
    expect(bound.outputPrice).toBe(Math.max(outputRate(pricing), outputRate(highest)))
    expect(bound.below).toEqual(
      override && {
        promptTokens: Number(override.min_prompt_tokens),
        inputPrice: inputRate(pricing),
        outputPrice: outputRate(pricing),
      },
    )
  }
})

const perMillion = (price: unknown) => Number((Number(price) * 1_000_000).toFixed(6))

/**
 * The most one input token costs. A cache write above the prompt price is billed in its place. Google's is lower: it is
 * the storage alone, which OpenRouter documents as billed on top of the prompt price.
 */
function inputRate(pricing: Record<string, unknown>) {
  const prompt = perMillion(pricing.prompt)
  return Math.max(
    prompt,
    ...Object.entries(pricing)
      .filter(([key]) => key.startsWith("input_cache_"))
      .map(([key, price]) =>
        key.startsWith("input_cache_write") && perMillion(price) < prompt
          ? prompt + perMillion(price)
          : perMillion(price),
      ),
  )
}

function outputRate(pricing: Record<string, unknown>) {
  return Math.max(
    ...Object.entries(pricing)
      .filter(([key]) => key === "completion" || key === "internal_reasoning")
      .map(([, price]) => perMillion(price)),
  )
}

test.each([
  { index: 0, micro: 334234 },
  { index: 1, micro: 253200 },
  { index: 2, micro: 138433 },
  { index: 3, micro: 1239447 },
])("active model $index sets aside $micro micro-dollars at most for one attempt", ({ index, micro }) => {
  const model = CODIUM_MODELS[index]!
  expect(capturedReservationMicro(model)).toBe(micro)
  for (const plan of ["vector-10", "vector-50", "vector-100", "vector-200"] as const)
    expect(modelPlanRequestCredits(model, plan)).toBe(
      (micro * (plan === "vector-100" || plan === "vector-200" ? 2 : 1)) / 1_000_000,
    )
  expect(modelPlanRequestCredits(model)).toBe((micro * 2) / 1_000_000)
})

test("a model outside the table of largest requests sets aside its whole native window, whatever the request", () => {
  // What emptying the table gives every model back.
  const model = { ...CODIUM_MODELS[3]!, id: "fixture/argon", upstream: "google/gemini-4-argon" }
  expect(capturedReservationMicro(model)).toBe(2_375_680)
  expect(capturedReservationMicro(model, { prompt: 3_000, output: 1 })).toBe(2_375_680)
  expect(largestRequest(model)).toEqual({ output: 8192, window: 128000 })
})

// The price table of every tier model. Four routes are captured. The others are priced here at the catalog's ceilings,
// and at twice those from the length at which the vendor's price rises, which is more than any of them publishes. A
// route is served only once its own prices are captured, so these rows are for this test and never set anything aside.
// The ceilings cover the cache writes of the other labs, which replace the prompt price; Google's storage comes on top.
const tiered = () => configuredPlanModels({ tiered: true })
const prices = (model: ModelPlanModel): CapturedReservation =>
  (model.id.endsWith(":fast") ? undefined : CAPTURED_RESERVATIONS[model.upstream ?? model.id]) ?? {
    tag: "planned",
    contextLength: model.lab === "xai" ? 2_000_000 : model.lab === "openai" ? 1_050_000 : 1_048_576,
    maxOutputTokens: 128_000,
    inputPrice: model.inputPrice * (model.promptTokenLimit ? 2 : model.lab === "google" ? 2.1875 / 2 : 1),
    outputPrice: model.outputPrice * (model.promptTokenLimit ? 2 : 1),
    ...(model.promptTokenLimit
      ? {
          below: {
            promptTokens: model.promptTokenLimit,
            inputPrice: model.inputPrice,
            outputPrice: model.outputPrice,
          },
        }
      : {}),
  }
const reserve = (model: ModelPlanModel, request?: { prompt: number; output: number }) =>
  capturedReservationMicro({ ...model, providerOnly: undefined }, request, prices(model))!

/**
 * The most a provider could charge for `body`: one token for each byte of its text and of its JSON, and the reply. Tool
 * calls and tool results count as sent, or as a provider writes them out again after reading them, whichever is longer.
 */
function worstBill(model: ModelPlanModel, body: ReturnType<typeof modelPlanRequest>) {
  const row = prices(model)
  const strings: string[] = []
  const walk = (value: unknown): void => {
    if (typeof value === "string") strings.push(value)
    else if (Array.isArray(value)) value.forEach(walk)
    else if (value && typeof value === "object") Object.values(value).forEach(walk)
  }
  const visible = { messages: body.messages, tools: "tools" in body ? body.tools : [] }
  walk(visible)
  const read = strings.join("")
  const written = JSON.stringify(visible, (key, value) => {
    if (key === "arguments" && typeof value === "string") return JSON.parse(value)
    if (value?.role !== "tool") return value
    const parts: { text: string }[] = Array.isArray(value.content) ? value.content : [{ text: value.content }]
    return { ...value, content: JSON.parse(parts.map((part) => part.text).join("")) }
  })
  const framing = 1_000 + body.messages.length * 12
  const tokens = Math.min(
    row.contextLength,
    Math.max(
      Buffer.byteLength(JSON.stringify(visible)) + 1_000,
      Buffer.byteLength(read) + framing,
      Buffer.byteLength(read.normalize("NFKC")) + framing,
      Buffer.byteLength(written) + 1_000,
      Buffer.byteLength(written.normalize("NFKC")) + 1_000,
    ),
  )
  const long = row.below === undefined || tokens >= row.below.promptTokens
  const output = Number("max_tokens" in body ? body.max_tokens : body.max_completion_tokens)
  return (
    tokens * Math.max(model.inputPrice, long ? row.inputPrice : row.below!.inputPrice) +
    output * Math.max(model.outputPrice, long ? row.outputPrice : row.below!.outputPrice)
  )
}

// Prompts whose tokens, bytes and JSON differ as much as they can, in units of 4 to 24 KB.
const prompt = (text: string) => (count: number) => ({ messages: [{ role: "user", content: text.repeat(count) }] })
const toolCall = (args: string) => ({
  role: "assistant",
  content: null,
  tool_calls: [{ id: "call", type: "function", function: { name: "write", arguments: args } }],
})
const toolResult = (content: string | string[]) => ({
  role: "tool",
  tool_call_id: "call",
  content: typeof content === "string" ? content : content.map((text) => ({ type: "text", text })),
})
const SHAPES: Record<string, (count: number) => Record<string, unknown>> = {
  "plain text": prompt("x".repeat(4_000)),
  "one-byte symbols": prompt("{}[]();:".repeat(500)),
  "line breaks and quotes": prompt('\n"'.repeat(2_000)),
  "control characters": prompt("\u0001".repeat(4_000)),
  "wide characters": prompt("界😀".repeat(570)),
  "characters some tokenizers expand": prompt("\ufdfa".repeat(1_300)),
  "many short messages": (count) => ({
    messages: Array.from({ length: count * 100 }, (_, index) => ({
      role: index % 2 ? "assistant" : "user",
      content: "ok",
    })),
  }),
  "arguments with short numbers": (count) => ({
    messages: [
      { role: "user", content: "x" },
      toolCall(
        `[${Array(count * 800)
          .fill("1e20")
          .join(",")}]`,
      ),
    ],
  }),
  "arguments with escaped characters": (count) => ({
    messages: [{ role: "user", content: "x" }, toolCall(`["${"\\ufdfa".repeat(count * 600)}"]`)],
  }),
  "tool results with short numbers": (count) => ({
    messages: [
      { role: "user", content: "x" },
      toolCall("{}"),
      toolResult(
        `[${Array(count * 800)
          .fill("1e20")
          .join(",")}]`,
      ),
    ],
  }),
  "tool results with escaped characters, in parts": (count) => ({
    messages: [
      { role: "user", content: "x" },
      toolCall("{}"),
      toolResult(['["', "\\ufdfa".repeat(count * 600), '"]']),
      { role: "user", content: "x" },
    ],
  }),
  tools: (count) => ({
    messages: [{ role: "user", content: "x" }],
    tools: Array.from({ length: count }, (_, index) => ({
      type: "function",
      function: { name: `tool_${index}`, description: 'a "b" '.repeat(600), parameters: { type: "object" } },
    })),
  }),
}

test("every tier model has a largest request, within its catalog window and reply", () => {
  expect(Object.keys(LARGEST_REQUESTS).sort()).toEqual(CODIUM_TIER_MODELS.map((model) => model.id).sort())
  for (const model of tiered()) {
    const limit = LARGEST_REQUESTS[model.id]!
    expect(limit.output).toBe(model.maxOutputTokens)
    expect(limit.input + limit.output).toBeLessThanOrEqual(
      Math.max(model.contextLength, ...Object.values(model.tierContext ?? {})),
    )
    for (const plan of CodiumPlan.PLANS.filter((plan) => modelAccess(model, plan.id))) {
      // What the list tells clients is what the gateway takes: they compact at the window less the reply.
      const effective = effectiveModel(model, plan.id)
      expect(effective.contextLength - effective.maxOutputTokens).toBeLessThanOrEqual(limit.input)
      expect(largestRequest(effective)).toMatchObject({
        window: effective.contextLength,
        output: effective.maxOutputTokens,
      })
    }
  }
})

test.each(tiered().map((model) => ({ id: model.id, model })))(
  "$id: no request the gateway takes can cost more than it sets aside",
  ({ model }) => {
    const variants = new Map(
      CodiumPlan.PLANS.filter((plan) => modelAccess(model, plan.id)).map((plan) => {
        const effective = effectiveModel(model, plan.id)
        return [effective.contextLength, effective]
      }),
    )
    for (const effective of variants.values()) {
      const largest = reserve(effective)
      // The prompt's count as the gateway makes it, or undefined for a prompt it refuses.
      const counted = (body: ReturnType<typeof modelPlanRequest>) => {
        try {
          return requireModelPlanContext(body, effective).prompt
        } catch (error) {
          expect(error).toMatchObject({ statusCode: 400, code: "MODEL_PLAN_CONTEXT" })
          return undefined
        }
      }
      const check = (shape: string, count: number, maximum: number) => {
        const body = modelPlanRequest({ model: model.id, ...SHAPES[shape]!(count), max_tokens: maximum }, [effective])
        const prompt = counted(body)
        if (prompt === undefined) return false
        const output = Number("max_tokens" in body ? body.max_tokens : body.max_completion_tokens)
        const held = reserve(effective, { prompt, output })
        const bill = worstBill(effective, body)
        expect({ shape, count, enough: held >= bill }).toEqual({ shape, count, enough: true })
        expect(held).toBeLessThanOrEqual(largest)
        // Never more than a step above what the request can cost.
        expect(held).toBeLessThanOrEqual(Math.ceil(reserveExactly(effective, prompt, output) * 1.5) + 1)
        return true
      }
      for (const shape of Object.keys(SHAPES)) {
        // 4 MB is more than any model takes.
        const refused = Math.ceil(4_000_000 / Buffer.byteLength(JSON.stringify(SHAPES[shape]!(1))))
        // The longest prompt of this shape that passes, to one unit, with the longest and the shortest reply.
        for (const maximum of [1_000_000, 1]) {
          const range = { taken: 0, refused }
          expect(check(shape, range.refused, maximum)).toBe(false)
          while (range.refused - range.taken > 1) {
            const count = Math.floor((range.taken + range.refused) / 2)
            if (check(shape, count, maximum)) range.taken = count
            else range.refused = count
          }
          expect(range.taken).toBeGreaterThan(0)
        }
      }
    }
  },
  60_000,
)

/** The price of one request at the bound itself, worked out from the price row alone. */
function reserveExactly(model: ModelPlanModel, tokens: number, output: number) {
  const row = prices(model)
  const counted = Math.min(tokens, row.contextLength)
  const rates = row.below && counted < row.below.promptTokens ? row.below : row
  return (
    counted * Math.max(rates.inputPrice, model.inputPrice) + output * Math.max(rates.outputPrice, model.outputPrice)
  )
}

test.each([
  { kind: "arguments", message: toolCall },
  { kind: "results", message: toolResult },
])("tool $kind count as sent or as written out again, whichever is longer, and only JSON is read", ({ message }) => {
  const bill = (...texts: string[]) => billablePrompt({ messages: texts.map((text) => message(text)) })
  const asSent = (...texts: string[]) => 2_000 + JSON.stringify({ messages: texts.map((text) => message(text)) }).length
  const numbers = `{"a":[${Array(20_000).fill("1e20").join(",")}]}`
  expect(bill(numbers)).toBeGreaterThanOrEqual(2_000 + JSON.stringify(JSON.parse(numbers)).length)
  const escaped = `{"a":"${"\\ufdfa".repeat(20_000)}"}`
  expect(bill(escaped)).toBeGreaterThanOrEqual(
    2_000 + Buffer.byteLength(JSON.stringify(JSON.parse(escaped)).normalize("NFKC")),
  )
  // Written out again these are shorter, or they are not JSON: they count as sent.
  for (const text of ["", "{ }", '{ "a" : [ 1e0,  1e0 ] }', '{"a":"\\u0041"}', "1e20,1e20", '{"a":1e20'])
    expect(bill(text)).toBe(asSent(text))
  // One message's padding does not pay for what another one grows by.
  const padded = " ".repeat(500_000) + "[1e0]"
  expect(bill(numbers, padded) - asSent(numbers, padded)).toBe(bill(numbers) - asSent(numbers))
  // Too deep to be written out again: never an error, never less than what is sent.
  const deep = "[".repeat(200_000) + "1e20" + "]".repeat(200_000)
  expect(bill(deep)).toBeGreaterThanOrEqual(asSent(deep))
})

test("a tool result in parts counts as one text and as each part, and nothing else in a request is read as JSON", () => {
  const numbers = `[${Array(20_000).fill("1e20").join(",")}]`
  const rewritten = JSON.stringify(JSON.parse(numbers)).length
  const bill = (content: string[]) => billablePrompt({ messages: [toolResult(content)] })
  expect(bill([numbers.slice(0, 50_000), numbers.slice(50_000)])).toBeGreaterThanOrEqual(2_000 + rewritten)
  expect(bill([numbers, numbers])).toBeGreaterThanOrEqual(2_000 + 2 * rewritten)
  // What the person and the model wrote, and messages of any other form, count as sent and never fail.
  for (const body of [
    {},
    { messages: "1e20" },
    { messages: [null, { tool_calls: [null, { function: { arguments: 1 } }] }] },
    { messages: [{ role: "tool" }, { role: "tool", content: null }, { role: "tool", content: [null, { text: 1 }] }] },
    { messages: ["system", "user", "assistant"].map((role) => ({ role, content: numbers })) },
  ])
    expect(billablePrompt(body)).toBe(2_000 + JSON.stringify(body).length)
})

test("long runs of combining marks are counted in full and quickly, as sent and as escapes a provider would read", () => {
  const written = (count: number) => "\u0315".repeat(count) + "\u0300".repeat(count)
  const escaped = (count: number) => `{"a":"${"\\u0315".repeat(count)}${"\\u0300".repeat(count)}"}`
  const bodies = (count: number) => [
    { messages: [{ role: "user", content: `a${written(count)}` }] },
    // Halfwidth voiced marks are letters until they are normalised.
    { messages: [{ role: "user", content: `a${"\uff9e\u0334".repeat(count)}` }] },
    { messages: [toolCall(escaped(count))] },
    { messages: [toolResult(escaped(count))] },
  ]
  for (const body of bodies(1_000)) {
    const read = JSON.stringify(body, (key, value) =>
      typeof value === "string" && value.startsWith("{") ? JSON.parse(value) : value,
    )
    for (const text of [JSON.stringify(body), read, read.normalize("NFKC")])
      expect(billablePrompt(body)).toBeGreaterThanOrEqual(2_000 + Buffer.byteLength(text))
  }
  // Normalising sorts a run of marks in quadratic time, and nothing else runs meanwhile: these took seconds each.
  for (const body of bodies(16_000)) {
    const started = process.cpuUsage()
    billablePrompt(body)
    const used = process.cpuUsage(started)
    expect(used.user + used.system).toBeLessThan(1_000_000)
  }
})

test("a longer reply than the limit is lowered to it, and a prompt past the limit is refused in plain words", () => {
  const opus = effectiveModel(tiered().find((model) => model.id === "anthropic/claude-opus-5.5")!, "vector-100")
  const body = (bytes: number) =>
    modelPlanRequest(
      { model: opus.id, messages: [{ role: "user", content: "x".repeat(bytes) }], max_tokens: 1_000_000 },
      [opus],
    )
  expect(body(10)).toHaveProperty("max_tokens", 32_768)
  // 144,000 tokens of input at four bytes each, less what the rest of the JSON takes.
  const long = body(144_000 * 4 - 1_500)
  expect(requireModelPlanContext(long, opus).prompt).toBe(billablePrompt(long))
  expect(() => requireModelPlanContext(body(144_000 * 4), opus)).toThrow(
    "This request may exceed the model context limit. Shorten the conversation or requested response.",
  )
})

test("smaller requests set aside less, on steps shared by every model, and the price rises at the captured length", () => {
  const steps = new Set(Array.from({ length: 60 }, (_, step) => Math.ceil(1.5 ** step)))
  for (const model of CODIUM_MODELS) {
    const amounts = [1_000, 10_000, 50_000, 99_999, 100_000, 200_000, 271_999, 272_000, 500_000, 2_000_000].map(
      (prompt) => capturedReservationMicro(model, { prompt, output: 1_000 })!,
    )
    expect(amounts).toEqual(amounts.toSorted((left, right) => left - right))
    expect(amounts[0]!).toBeLessThan(capturedReservationMicro(model)! / 50)
    for (const amount of amounts) expect(steps.has(amount) || amount === capturedReservationMicro(model)).toBe(true)
  }
  // Haiku's whole request costs five times as much from 100,000 tokens.
  const haiku = CODIUM_MODELS[1]!
  expect(capturedReservationMicro(haiku, { prompt: 99_999, output: 1 })).toBeLessThan(33_000)
  expect(capturedReservationMicro(haiku, { prompt: 100_000, output: 1 })).toBeGreaterThanOrEqual(100_002)
  // Max and Ultra may send a second attempt, so they set the request's amount aside twice.
  const small = { prompt: 20_000, output: 1_000 }
  const once = modelPlanReservation(CODIUM_MODELS[3]!, "vector-50", small)
  expect(modelPlanReservation(CODIUM_MODELS[3]!, "vector-200", small)).toEqual({
    attemptMicro: once.attemptMicro,
    attempts: 2,
    requiredMicro: once.attemptMicro * 2,
  })
})

test("at the planned allowances the largest request to every model fits the smallest day of every plan that has it", () => {
  // Plus is planned at 6; the public multiples give the other plans. A new Max or Ultra plan can start with 30% of the
  // month and a 40% day (POOL_RAMP).
  for (const plan of CodiumPlan.PLANS) {
    const month = 6_000_000 * ENTITLEMENTS[plan.id].usageMultiple
    const share = ENTITLEMENTS[plan.id].dailyShare ?? POOL_RAMP.ultraDailyShare
    const day = Math.floor(month * (CodiumPlan.rank(plan.id) >= 3 ? POOL_RAMP.creditsShare : 1) * share)
    for (const model of tiered().filter((model) => modelAccess(model, plan.id))) {
      const required = reserve(effectiveModel(model, plan.id)) * modelPlanAttempts(plan.id)
      expect({ plan: plan.id, model: model.id, fits: required <= day }).toEqual({
        plan: plan.id,
        model: model.id,
        fits: true,
      })
    }
  }
})

test("historical bounds never fabricate acceptance or a native bound for absent models and fast routes", () => {
  expect(ROUTE_ACCEPTANCES).toEqual([])
  expect(gatewayPlanModels().some(verifiedGatewayModel)).toBe(false)
  // Every model outside the 23 October capture stays staged until its ZDR endpoint is captured: no bound is invented.
  for (const id of [
    "openai/gpt-6.1-sol",
    "openai/gpt-6.1-sol:deep",
    "openai/gpt-6.1-sol:deepest",
    "openai/gpt-6.1-terra",
    "openai/gpt-6-astra",
    "x-ai/grok-4.7",
    "anthropic/claude-fable-5.1",
    "anthropic/claude-opus-5.5",
    "anthropic/claude-sonnet-5.5",
    "google/gemini-4-argon:fast",
  ])
    expect(capturedReservationMicro(CODIUM_TIER_MODELS.find((model) => model.id === id)!)).toBeUndefined()
})

test("the approximate prompt cap does not discard the higher Haiku/Luna captured pricing tiers", () => {
  expect(CAPTURED_RESERVATIONS["anthropic/claude-haiku-5.5"]!.inputPrice).toBe(1)
  expect(CAPTURED_RESERVATIONS["anthropic/claude-haiku-5.5"]!.outputPrice).toBe(2.5)
  expect(CAPTURED_RESERVATIONS["openai/gpt-6-luna"]!.inputPrice).toBe(0.25)
  expect(CAPTURED_RESERVATIONS["openai/gpt-6-luna"]!.outputPrice).toBe(0.75)
})

test("missing native facts cannot masquerade as a real hold through the explicitly nominal planning helper", () => {
  const model = { ...CODIUM_MODELS[0], id: "fixture/unverified" }
  expect(() => modelPlanRequestCredits(model, "vector-10")).toThrow(
    "This model is temporarily unavailable. Choose another included model.",
  )
  expect(nominalModelPlanRequestCredits(model, "vector-10")).toBeGreaterThan(0)
  expect(verifiedGatewayModel(model)).toBe(false)
})
