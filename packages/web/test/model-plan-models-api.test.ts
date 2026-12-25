import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { mintCliToken } from "../../../api/_lib/cli-token"
import { codiumKey } from "../../../api/_lib/codium-keys"
import { drainOutbox } from "../../../api/_lib/codium-provision"
import { buildSnapshot } from "../../../api/_lib/codium-snapshot"
import { readModelPlanAccount, reconcileModelPlanAccount } from "../../../api/_lib/model-plan-account"
import type { ModelPlanCatalogOptions } from "../../../api/_lib/model-plan-catalog-policy"
import { configuredPlanModels, type ModelPlanModel } from "../../../api/_lib/model-plan-config"
import { CODIUM_AUTO_ID, handleModelPlanModels } from "../../../api/_lib/model-plan-models"
import { CodiumAuto } from "@vectordevai/core/codium-auto"
import { ModelPlans } from "@vectordevai/core/model-plans"
import type { CodiumPlan } from "../../../packages/schema/src/codium-plan"
import type { PlanState } from "../../../packages/schema/src/codium-entitlements"
import { codiumFakes, codiumTestEnvironment, FIXTURE_CREDITS, loadStripeFixture } from "./fixture/codium-fakes"

// The catalog Vector polls about once a minute (§4.12). It reads only the store: the snapshot, the `codium` switch and
// `models-off`, never Stripe or OpenRouter, even when the snapshot is missing. External services are local fakes; the
// store fake answers reads only and throws on anything else.
const user = { id: "22222222-2222-4222-8222-222222222222", email: "fixture@example.test" }
const environment: Record<string, string> = {
  VECTOR_CLI_TOKEN_SECRET: "fixture-cli-token-secret-that-is-long-enough",
  KV_REST_API_URL: "https://kv.fixture.invalid",
  KV_REST_API_TOKEN: "fixture-kv-token",
  MODEL_PLANS_ENABLED: "true",
  STRIPE_SECRET_KEY: "sk_test_fixture_placeholder",
  STRIPE_MODEL_PLAN_WEBHOOK_SECRET: "whsec_fixture_placeholder",
  STRIPE_MODEL_PLAN_PORTAL_CONFIG_ID: "bpc_fixture_placeholder",
  OPENROUTER_MANAGEMENT_KEY: "fixture-management-placeholder",
  MODEL_PLAN_KEY_ENCRYPTION_SECRET: "cd".repeat(32),
  ...Object.fromEntries(
    [10, 50, 100, 200].map((price) => [`STRIPE_MODEL_PLAN_${price}_PRICE_ID`, `price_fixture${price}`]),
  ),
  // Made-up fixture allowances that keep the public usage multiples (5.5x, 12x and 25x Plus), which Codium's
  // configuration requires; a markup alone scales by price and cannot. Plus's day (a quarter) fits every live model's
  // largest request.
  ...Object.fromEntries(
    [
      [10, "8"],
      [50, "44"],
      [100, "96"],
      [200, "200"],
    ].map(([price, credits]) => [`MODEL_PLAN_${price}_CREDITS_USD`, credits]),
  ),
}
const previous = new Map([...Object.keys(environment), "MODEL_PLAN_MODELS_JSON"].map((key) => [key, process.env[key]]))
const DEEPSEEK = "deepseek/deepseek-v4.1-flash-1017"
const HAIKU = "anthropic/claude-haiku-5.5"
const LUNA = "openai/gpt-6-luna"
const TERRA = "openai/gpt-6.1-terra"
const GROK = "x-ai/grok-4.7"
const ARGON = "google/gemini-4-argon"
const SOL = "openai/gpt-6.1-sol"
const STAGED_SOL = [SOL, "openai/gpt-6.1-sol:deep", "openai/gpt-6.1-sol:deepest"]

type Seed = {
  plan?: CodiumPlan.PlanId
  state?: PlanState
  /** The pool ramp's end, for a snapshot whose key cannot be read. */
  poolUntil?: number
  switchOff?: boolean
  modelsOff?: string[]
  revoked?: boolean
}
type Entry = {
  id: string
  locked?: { plan: string }
  minPlan?: string
  manualOnly?: boolean
  role?: string
  auto?: { floor: string; default: string; ceiling: string }
}

/**
 * A fresh store fake for one case. Each case gets its own fetcher, because switch and `models-off` reads are cached
 * for 30 s per fetcher (codium-switches.ts): a shared one would carry an earlier case's answer into the next.
 */
function service(seed: Seed = {}, options: ModelPlanCatalogOptions = {}) {
  const now = Date.now()
  const snapshot =
    seed.plan &&
    buildSnapshot(
      {
        account: user.id,
        state: seed.state ?? "active",
        ...(seed.state === "paused" ? { reason: "payment_failed" as const } : {}),
        plan: seed.state === "none" ? null : seed.plan,
        subscription: "sub_models",
        periodStart: now - 3_600_000,
        periodEnd: now + 29 * 86_400_000,
        cancelAtPeriodEnd: false,
        ...(seed.poolUntil === undefined ? {} : { poolUntil: seed.poolUntil }),
        source: "webhook",
      },
      undefined,
      now,
    )
  const calls: string[] = []
  const commands: string[][] = []
  current.fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push(url)
    if (url !== environment.KV_REST_API_URL) throw new Error(`Unexpected request to ${url}`)
    const command = JSON.parse(String(init?.body)) as string[]
    commands.push(command)
    if (command[0] === "SMEMBERS" && command[1] === "vector:codium:test:models-off")
      return Response.json({ result: seed.modelsOff ?? [] })
    if (command[0] !== "GET") throw new Error(`Unexpected store command ${command[0]}`)
    if (command[1] === `vector:cli-revoked:${user.id}`) return Response.json({ result: seed.revoked ? "1" : null })
    if (command[1] === "vector:codium:test:switch:codium")
      return Response.json({ result: seed.switchOff ? "off" : null })
    if (command[1] === `vector:codium:test:ent:${user.id}`)
      return Response.json({ result: snapshot ? JSON.stringify(snapshot) : null })
    return Response.json({ result: null })
  }) as typeof fetch
  current.options = options
  return { calls, commands }
}
const current: { fetcher: typeof fetch; options: ModelPlanCatalogOptions } = { fetcher: fetch, options: {} }
const server = createServer(
  (request, response) => void handleModelPlanModels(request, response, current.fetcher, current.options),
)
const origin = { url: "" }

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  origin.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
beforeEach(() => {
  Object.assign(process.env, environment)
  delete process.env.MODEL_PLAN_MODELS_JSON
})
afterAll(() => {
  server.close()
  for (const [key, value] of previous) {
    delete process.env[key]
    if (value !== undefined) process.env[key] = value
  }
})

/** A catalog read; `token` "" sends no authorization, `catalog` false is a client without `X-Vector-Catalog: 2`. */
const models = async (token = mintCliToken(user, Date.now(), "desktop").token, catalog = true) => {
  const response = await fetch(`${origin.url}/api/model-plans/models`, {
    headers: {
      "x-vector-client": "1.99.113",
      ...(catalog ? { "x-vector-catalog": "2" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  })
  return { status: response.status, body: await response.json() }
}
const everything = () => true
const tiered = () => configuredPlanModels({ tiered: true })
const ids = (body: { models: Entry[] }) => body.models.map((model) => model.id)
const find = (body: { models: Entry[] }, id: string) => body.models.find((model) => model.id === id)

test("production lists no model until a route is accepted, and reads only the store, never Stripe or OpenRouter", async () => {
  for (const seed of [{ plan: "vector-50" as const }, {}]) {
    const store = service(seed)
    const { status, body } = await models()
    expect(status).toBe(200)
    // ROUTE_ACCEPTANCES is empty: every route chat would answer 503 for is left out, here as there.
    expect(body).toEqual({
      enabled: true,
      plan: seed.plan ?? null,
      // Without a plan, Plus's public cap, as the locks are Plus's.
      limits: { inFlight: seed.plan ? 6 : 3 },
      models: [],
      review: {},
    })
    // A missing snapshot is never reconciled from here (M4): reads of the store only.
    expect(new Set(store.calls)).toEqual(new Set([environment.KV_REST_API_URL]))
    expect(store.commands.every((command) => command[0] === "GET" || command[0] === "SMEMBERS")).toBe(true)
  }
})

test("Plus sees its models, Max's locked with the plan that unlocks them, and Codium Auto after DeepSeek", async () => {
  service({ plan: "vector-10" }, { qualify: everything })
  const { body } = await models()
  expect(body.plan).toBe("vector-10")
  expect(body.limits).toEqual({ inFlight: 3 })
  expect(ids(body)).toEqual([DEEPSEEK, "vector/codium-auto", HAIKU, LUNA, ARGON])
  expect(body.models[0]).toEqual({
    id: DEEPSEEK,
    name: "DeepSeek V4.1 Flash 1017",
    contextLength: 262144,
    maxOutputTokens: 16384,
    lab: "deepseek",
    weight: 1,
    role: "default",
    minPlan: "vector-10",
  })
  // Plus's default and ceiling are both DeepSeek; its floor is Luna. Auto's window is its smallest role's; its lab and
  // weight are its default model's (§4.12 lists both for every entry).
  expect(body.models[1]).toEqual({
    id: "vector/codium-auto",
    name: "Codium Auto",
    contextLength: 128000,
    maxOutputTokens: 8192,
    lab: "deepseek",
    weight: 1,
    auto: { floor: LUNA, default: DEEPSEEK, ceiling: DEEPSEEK },
  })
  expect(find(body, LUNA)).toMatchObject({ role: "floor" })
  expect(body.models.filter((model: Entry) => model.locked)).toEqual([])
  expect(find(body, ARGON)?.role).toBeUndefined()
  // Plus has no Second opinion judges; its review pairs are all its own models.
  expect(body.judges).toBeUndefined()
  expect(body.review).toEqual({ triage: DEEPSEEK, confirm: LUNA, panelJudge: HAIKU })
  // The current client decodes this answer whole: Auto names usable models, so it stays and resolves to them, and its
  // helpers start on the floor.
  const decoded = await ModelPlans.createClient({ request: async () => Response.json(body) }).catalog("vct_t.s", {
    force: true,
  })
  expect(decoded.models.map((model) => model.id)).toEqual(ids(body))
  expect(ModelPlans.AUTO_ID).toBe(CODIUM_AUTO_ID)
  expect(CodiumAuto.resolve({ catalog: decoded, tier: "chat", contextTokens: 1 })?.id).toBe(LUNA)
  expect(CodiumAuto.resolve({ catalog: decoded, tier: "thorough", contextTokens: 1 })?.id).toBe(DEEPSEEK)
  expect(CodiumAuto.helper(decoded)?.id).toBe(LUNA)

  // Of the whole tier catalog, Plus's own models are open and Max's name the plan that unlocks them.
  service({ plan: "vector-10" }, { models: tiered(), qualify: everything })
  const tiers = (await models()).body
  for (const id of [DEEPSEEK, HAIKU, LUNA, TERRA, GROK, ARGON]) expect(find(tiers, id)?.locked).toBeUndefined()
  for (const id of [SOL, "anthropic/claude-opus-5.5", "anthropic/claude-sonnet-5.5"])
    expect(find(tiers, id)).toMatchObject({ locked: { plan: "vector-100", name: "Max" } })
  expect(find(tiers, GROK)).toMatchObject({ lab: "xai" })
  service({ plan: "vector-100" }, { models: tiered(), qualify: everything })
  const max = (await models()).body
  expect(max.models.filter((model: Entry) => model.locked).map((model: Entry) => model.id)).toEqual([
    "openai/gpt-6.1-sol:deepest",
  ])
  // Every plan is told the same cheapest plan of each model, and for a locked one it is the plan that unlocks it.
  const cheapest = (body: { models: Entry[] }) =>
    Object.fromEntries(body.models.filter((model) => !model.auto).map((model) => [model.id, model.minPlan]))
  expect(cheapest(max)).toEqual(cheapest(tiers))
  expect(find(max, SOL)?.minPlan).toBe("vector-100")
  expect(find(max, LUNA)?.minPlan).toBe("vector-10")
  for (const model of [...tiers.models, ...max.models].filter((model: Entry) => model.locked))
    expect(model.minPlan).toBe(model.locked.plan)
})

test("old clients get only usable models in the four-field shape, Plus's set without a plan, and no Auto", async () => {
  service({}, { qualify: everything })
  const four = configuredPlanModels().map((model) => ({
    id: model.id,
    name: model.name,
    contextLength: model.contextLength,
    maxOutputTokens: model.maxOutputTokens,
  }))
  expect(await models(undefined, false)).toEqual({ status: 200, body: { enabled: true, models: four } })
  service({}, { models: tiered(), qualify: everything })
  expect(ids((await models(undefined, false)).body)).toEqual([DEEPSEEK, HAIKU, LUNA, TERRA, GROK, ARGON])
  // With 1 a day on Plus, Gemini's largest request does not fit: these clients would pick it by themselves.
  allowances(4)
  service({}, { qualify: everything })
  expect((await models(undefined, false)).body.models).toEqual(four.slice(0, 3))
  Object.assign(process.env, environment)
  // A Pro catalog with manual-only variants: an old client cannot keep those out of helpers and routing.
  service({ plan: "vector-50" }, { models: tiered(), qualify: everything })
  const pro = (await models(undefined, false)).body
  expect(ids(pro)).toEqual([DEEPSEEK, HAIKU, LUNA, TERRA, GROK, ARGON])
  expect(pro.models.every((model: object) => Object.keys(model).length === 4)).toBe(true)
})

test("Auto, judges and review keep only served models: with Sol staged, Max's ceiling falls back to the default", async () => {
  service({ plan: "vector-100" }, { models: tiered(), qualify: (model) => !STAGED_SOL.includes(model.id) })
  const { body } = await models()
  expect(find(body, "vector/codium-auto")?.auto).toEqual({ floor: LUNA, default: DEEPSEEK, ceiling: DEEPSEEK })
  expect(ids(body).some((id) => STAGED_SOL.includes(id))).toBe(false)
  // On Max, Sol judges Anthropic's models: those pairs go, as do Sonnet's for Sol itself. The review keeps its served
  // members.
  expect(Object.keys(body.judges)).toHaveLength(9)
  expect(Object.keys(body.judges).filter((id) => STAGED_SOL.includes(id))).toEqual([])
  expect(new Set(Object.values(body.judges))).toEqual(new Set(["anthropic/claude-sonnet-5.5"]))
  expect(Object.keys(body.judges).some((id) => id.startsWith("anthropic/"))).toBe(false)
  expect(body.review).toEqual({ triage: DEEPSEEK, panelJudge: "anthropic/claude-sonnet-5.5" })
  // Long variants are listed, manual only, and never carry a role.
  expect(find(body, "google/gemini-4-argon:long")).toMatchObject({ manualOnly: true, contextLength: 512000 })
  expect(body.models.filter((model: Entry) => model.manualOnly && model.role)).toEqual([])

  // Pro runs on Gemini, whatever happens to Sol. Higher tiers are locked and described at their own plan: DeepSeek Long
  // shows Max's 512K.
  service({ plan: "vector-50" }, { models: tiered(), qualify: (model) => !STAGED_SOL.includes(model.id) })
  const pro = (await models()).body
  expect(find(pro, "vector/codium-auto")?.auto?.ceiling).toBe(ARGON)
  expect(pro.review).toEqual({ triage: DEEPSEEK, confirm: ARGON, panelJudge: HAIKU })
  expect(pro.judges).toEqual({
    [DEEPSEEK]: ARGON,
    [HAIKU]: ARGON,
    [LUNA]: ARGON,
    [TERRA]: ARGON,
    [GROK]: ARGON,
    [ARGON]: TERRA,
    "google/gemini-4-argon:long": TERRA,
  })
  expect(find(pro, "deepseek/deepseek-v4.1-flash-1017:long")).toMatchObject({
    contextLength: 512000,
    manualOnly: true,
    locked: { plan: "vector-100", name: "Max" },
  })
  expect(find(pro, "anthropic/claude-opus-5.5")).toMatchObject({ locked: { plan: "vector-100", name: "Max" } })

  // With Sol served, Max's ceiling, confirm model and judges are its own again.
  service({ plan: "vector-100" }, { models: tiered(), qualify: everything })
  const full = (await models()).body
  expect(find(full, "vector/codium-auto")?.auto?.ceiling).toBe("openai/gpt-6.1-sol:deep")
  expect(full.review).toEqual({
    triage: DEEPSEEK,
    confirm: "openai/gpt-6.1-sol:deep",
    panelJudge: "anthropic/claude-sonnet-5.5",
  })
  expect(Object.keys(full.judges)).toHaveLength(15)

  // Without the default or the floor, Auto is not offered.
  service({ plan: "vector-50" }, { models: tiered(), qualify: (model) => model.id !== DEEPSEEK && model.id !== LUNA })
  expect(ids((await models()).body)).not.toContain("vector/codium-auto")
})

test("a model whose largest request is more than the plan's day is chosen by name only, on that plan alone", async () => {
  // 4 on Plus: 1 a day, and Gemini's largest request sets aside 1.24.
  allowances(4)
  service({ plan: "vector-10" }, { qualify: everything })
  const plus = (await models()).body
  expect(find(plus, ARGON)).toMatchObject({ manualOnly: true })
  expect(find(plus, ARGON)?.locked).toBeUndefined()
  // What fits the day stays Vector's to choose, and Auto never needed Gemini on Plus.
  for (const id of [DEEPSEEK, HAIKU, LUNA]) expect(find(plus, id)?.manualOnly).toBeUndefined()
  expect(find(plus, "vector/codium-auto")?.auto).toEqual({ floor: LUNA, default: DEEPSEEK, ceiling: DEEPSEEK })
  for (const plan of ["vector-50", "vector-100", "vector-200"] as const) {
    service({ plan }, { qualify: everything })
    expect(find((await models()).body, ARGON)?.manualOnly).toBeUndefined()
  }
})

const DEEP = "openai/gpt-6.1-sol:deep"
const DEEPEST = "openai/gpt-6.1-sol:deepest"
// Only Gemini has a captured price among the advanced models, so it stands in for the strongest one on every plan. The
// largest request then sets aside 2.49 for Deep and 4.96 for Deepest, both attempts together.
const strongest: ModelPlanCatalogOptions = {
  models: [
    ...configuredPlanModels(),
    ...tiered()
      .filter((model) => model.id === DEEP || model.id === DEEPEST)
      .map((model) => ({
        ...configuredPlanModels().find((item) => item.id === ARGON)!,
        id: model.id,
        minPlan: model.minPlan,
        upstream: ARGON,
        contextLength: model.contextLength,
        maxOutputTokens: model.maxOutputTokens,
      })),
  ],
  qualify: everything,
}
/** Allowances of another size, in the ratios the public multiples require: `plus` a month on Plus, 25 times it on Ultra. */
const allowances = (plus: number) => {
  for (const [price, multiple] of [
    [10, 1],
    [50, 5.5],
    [100, 12],
    [200, 25],
  ] as const)
    process.env[`MODEL_PLAN_${price}_CREDITS_USD`] = String(Math.round(plus * multiple * 100) / 100)
}

test("without the account's key to read, the snapshot's own ramp counts, and passes with its date", async () => {
  // 12 on Max: 1.44 a day for the first 72 hours (30% of it, then 40%), 4.80 after.
  allowances(1)
  service({ plan: "vector-100", poolUntil: Date.now() + 60_000 }, strongest)
  expect(find((await models()).body, DEEP)).toMatchObject({ manualOnly: true })
  service({ plan: "vector-100", poolUntil: Date.now() - 60_000 }, strongest)
  expect(find((await models()).body, DEEP)).toMatchObject({ role: "ceiling" })
})

// The listing against accounts that reconcile made from Stripe's own records, with the fakes of fixture/codium-fakes.ts.
describe("the day an account has now", () => {
  let restore = () => {}
  beforeEach(() => {
    restore = codiumTestEnvironment({
      VECTOR_CLI_TOKEN_SECRET: environment.VECTOR_CLI_TOKEN_SECRET,
      STRIPE_MODEL_PLAN_WEBHOOK_SECRET: environment.STRIPE_MODEL_PLAN_WEBHOOK_SECRET,
      STRIPE_MODEL_PLAN_PORTAL_CONFIG_ID: environment.STRIPE_MODEL_PLAN_PORTAL_CONFIG_ID,
    })
  })
  afterEach(() => {
    restore()
    setSystemTime()
  })

  /** An account whose current month on `price` was paid with this 3-D Secure outcome, and sold with these credits. */
  async function paid(price: 10 | 100 | 200, secure: string, credits: string = FIXTURE_CREDITS[price]) {
    const fixture = loadStripeFixture("active-paid")
    const month = (start: number, end: number, name: string) => {
      const [subscription, invoice, charge] = [
        structuredClone(fixture.objects.subscriptions![0]!),
        structuredClone(fixture.objects.invoices![0]!),
        structuredClone(fixture.objects.charges![0]!),
      ]
      const line = {
        id: `price_codium${price}`,
        active: true,
        currency: "usd",
        unit_amount: price * 100,
        recurring: { interval: "month", interval_count: 1 },
      }
      Object.assign(subscription, {
        current_period_start: start,
        current_period_end: end,
        latest_invoice: `in_${name}`,
        metadata: {
          vector_account_id: fixture.accountId,
          vector_plan: `vector-${price}`,
          vector_model_credits_usd: credits,
        },
        items: { data: [{ id: "si_active", price: line, quantity: 1 }] },
      })
      Object.assign(invoice, {
        id: `in_${name}`,
        charge: `ch_${name}`,
        amount_paid: price * 100,
        amount_due: price * 100,
        lines: { data: [{ price: line, proration: false, period: { start, end } }] },
        status_transitions: { paid_at: start },
      })
      Object.assign(charge, {
        id: `ch_${name}`,
        invoice: `in_${name}`,
        amount: price * 100,
        payment_method_details: { card: { fingerprint: "card_fixture", three_d_secure: { result: secure } } },
      })
      fakes.stripe.load({ subscriptions: [subscription], invoices: [invoice], charges: [charge] })
    }
    const fakes = codiumFakes({ now: fixture.now * 1000 })
    fakes.stripe.load(fixture.objects)
    const start = fixture.now - 60
    const end = start + 30 * 86_400
    const id = fixture.accountId
    const at = (now: number) => {
      fakes.clock.now = now
      setSystemTime(new Date(now))
    }
    at(fixture.now * 1000)
    month(start, end, "active")
    fakes.store.set(codiumKey("account", id), JSON.stringify(fixture.account))
    await reconcileModelPlanAccount(id, fakes.fetcher, fakes.clock.now)
    current.fetcher = fakes.fetcher
    return {
      id,
      fakes,
      at,
      end,
      renew: async () => {
        month(end, end + 30 * 86_400, "renewed")
        at(end * 1000 + 60_000)
        await reconcileModelPlanAccount(id, fakes.fetcher, fakes.clock.now)
      },
      list: async () => {
        const before = fakes.stripe.calls.length + fakes.openRouter.calls.length
        const token = mintCliToken({ id, email: user.email }, Date.now(), "desktop").token
        const { status, body } = await models(token)
        expect(status).toBe(200)
        // The month's size is read from the store only.
        expect(fakes.stripe.calls.length + fakes.openRouter.calls.length).toBe(before)
        return body
      },
    }
  }

  test("Max without 3-D Secure: the strongest model is chosen by name only until the pool ramp ends", async () => {
    // 12 on Max: 1.44 a day for the first 72 hours, 4.80 after. The largest request sets aside 2.49.
    allowances(1)
    current.options = strongest
    const max = await paid(100, "attempt_acknowledged", "12")
    const ramped = await max.list()
    expect(find(ramped, DEEP)).toMatchObject({ manualOnly: true })
    expect(find(ramped, DEEP)?.locked).toBeUndefined()
    expect(ramped.models.filter((model: Entry) => model.role === "ceiling")).toEqual([])
    expect(find(ramped, "vector/codium-auto")?.auto?.ceiling).toBe(DEEPSEEK)
    expect(ramped.review.confirm).toBeUndefined()
    // It ends by itself: the job queued for that moment raises the key, with nothing for the person to do.
    max.at((await readModelPlanAccount(max.id, max.fakes.fetcher))!.poolRamp!.until)
    await drainOutbox({ now: max.fakes.clock.now, fetcher: max.fakes.fetcher })
    const full = await max.list()
    expect(find(full, DEEP)).toMatchObject({ role: "ceiling" })
    expect(find(full, DEEP)?.manualOnly).toBeUndefined()
    expect(find(full, "vector/codium-auto")?.auto?.ceiling).toBe(DEEP)
    expect(full.review.confirm).toBe(DEEP)
    // A payment that was authenticated never had those limits.
    expect(find(await (await paid(100, "authenticated", "12")).list(), DEEP)).toMatchObject({ role: "ceiling" })
  })

  // The largest request sets aside 4.96. A normal Ultra has no daily limit; its first period without 3-D Secure has 40% of
  // the month a day, and 40% of 30% for the first 72 hours.
  test.each([
    { ultra: 25, days: "3.00 then 10.00", after: { role: "ceiling" } },
    { ultra: 10, days: "1.20 then 4.00", after: { manualOnly: true } },
  ])("Ultra's first period, $days a day: the strongest model waits until it fits", async ({ ultra, after }) => {
    allowances(ultra / 25)
    current.options = strongest
    const account = await paid(200, "attempt_acknowledged", String(ultra))
    const ceiling = async () => find(await account.list(), DEEPEST)
    expect(await ceiling()).toMatchObject({ manualOnly: true })
    expect((await ceiling())?.role).toBeUndefined()
    account.at((await readModelPlanAccount(account.id, account.fakes.fetcher))!.poolRamp!.until)
    await drainOutbox({ now: account.fakes.clock.now, fetcher: account.fakes.fetcher })
    expect(await ceiling()).toMatchObject(after)
    await account.renew()
    expect(await ceiling()).toMatchObject({ role: "ceiling" })
    expect((await ceiling())?.manualOnly).toBeUndefined()
  })

  test("the credits a subscription was sold decide, not today's allowance", async () => {
    // Gemini's largest request sets aside 1.24. Today's Plus has 4, or 1 a day; this one was sold with 10, or 2.50 a day.
    current.options = { qualify: everything }
    expect(find(await (await paid(10, "authenticated", "10")).list(), ARGON)?.manualOnly).toBeUndefined()
    expect(find(await (await paid(10, "authenticated")).list(), ARGON)).toMatchObject({ manualOnly: true })
  })
})

test("a preview opens a model to Ultra only, and says so on every other plan", async () => {
  const until = Date.now() + 7 * 86_400_000
  const preview: ModelPlanModel = { ...tiered()[0]!, id: "fixture/preview", previewUntil: until }
  for (const plan of ["vector-10", "vector-100"] as const) {
    service({ plan }, { models: [preview], qualify: everything })
    expect((await models()).body.models).toEqual([
      expect.objectContaining({
        id: "fixture/preview",
        minPlan: "vector-200",
        locked: { plan: "vector-200", name: "Ultra", previewUntil: until },
      }),
    ])
  }
  service({ plan: "vector-200" }, { models: [preview], qualify: everything })
  const ultra = (await models()).body.models[0]
  expect(ultra).toMatchObject({ id: "fixture/preview", preview: { until } })
  expect(ultra.locked).toBeUndefined()
})

test("models-off hides a model and every variant routed to it; the codium switch off empties the catalog", async () => {
  service({ plan: "vector-200", modelsOff: [ARGON] }, { models: tiered(), qualify: everything })
  const { body } = await models()
  expect(ids(body).filter((id) => id.startsWith("google/"))).toEqual([])
  expect(ids(body)).toContain(GROK)

  const off = service({ plan: "vector-200", switchOff: true }, { models: tiered(), qualify: everything })
  expect(await models()).toEqual({ status: 200, body: { enabled: false, models: [] } })
  // Off is decided before the snapshot is read.
  expect(off.commands.map((command) => command[1])).not.toContain(`vector:codium:test:ent:${user.id}`)
})

test("a paused plan keeps its catalog; a plan that ended lists Plus's set with no plan", async () => {
  service({ plan: "vector-100", state: "paused" }, { models: tiered(), qualify: everything })
  const paused = (await models()).body
  expect(paused.plan).toBe("vector-100")
  expect(paused.models.filter((model: Entry) => model.locked).map((model: Entry) => model.id)).toEqual([
    "openai/gpt-6.1-sol:deepest",
  ])
  service({ plan: "vector-100", state: "none" }, { models: tiered(), qualify: everything })
  const none = (await models()).body
  expect(none.plan).toBeNull()
  expect(none.limits).toEqual({ inFlight: 3 })
  expect(none.models.filter((model: Entry) => !model.locked).map((model: Entry) => model.id)).toEqual([
    DEEPSEEK,
    "vector/codium-auto",
    HAIKU,
    LUNA,
    TERRA,
    GROK,
    ARGON,
  ])
  for (const id of [SOL, "anthropic/claude-opus-5.5", "anthropic/claude-sonnet-5.5"])
    expect(find(none, id)).toMatchObject({ locked: { plan: "vector-100", name: "Max" } })
})

test("no amount leaves the server: the only numbers are public catalog figures, caps and timestamps (P1)", async () => {
  const until = Date.now() + 86_400_000
  service(
    { plan: "vector-200" },
    { models: [...tiered(), { ...tiered()[0]!, id: "fixture/preview", previewUntil: until }], qualify: everything },
  )
  const { body } = await models()
  expect(JSON.stringify(body)).not.toMatch(/price|cost|credit|usd|cents|\$/i)
  const numbers: string[] = []
  const walk = (value: unknown, key: string) => {
    if (typeof value === "number") numbers.push(key)
    else if (Array.isArray(value)) value.forEach((item) => walk(item, key))
    else if (value && typeof value === "object") Object.entries(value).forEach(([name, item]) => walk(item, name))
  }
  walk(body, "")
  expect(new Set(numbers)).toEqual(new Set(["contextLength", "maxOutputTokens", "weight", "inFlight", "until"]))
})

test("while sales are off the catalog is empty and nothing is checked, signed in or not", async () => {
  process.env.MODEL_PLANS_ENABLED = "false"
  const store = service({ plan: "vector-10" })
  for (const token of [mintCliToken(user).token, ""])
    expect(await models(token)).toEqual({ status: 200, body: { enabled: false, models: [] } })
  expect(store.calls).toEqual([])
})

test("an incomplete server configuration answers that Codium is temporarily unavailable", async () => {
  service({ plan: "vector-10" })
  delete process.env.OPENROUTER_MANAGEMENT_KEY
  expect(await models()).toMatchObject({ status: 503, body: { error: { code: "MODEL_PLANS_CONFIGURATION" } } })
})

test("revoked, forged and missing account tokens are refused", async () => {
  service({ revoked: true })
  expect((await models()).status).toBe(401)
  service()
  expect((await models(`${mintCliToken(user).token}x`)).status).toBe(401)
  expect((await models("")).status).toBe(401)
})
