import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { generateKeyPairSync, randomBytes } from "node:crypto"
import { listedPerks, perkServices, type PerkServices } from "../../../api/_lib/codium-perks"
import { publicCodiumTiers } from "../../../api/_lib/codium-public"
import { codiumKey } from "../../../api/_lib/codium-keys"
import { ENV_NAMES, readConfig } from "../../../api/_lib/everywhere/config"
import { ENTITLEMENTS, PERK_IDS, publicEntitlements } from "@vectordevai/schema/codium-entitlements"
import { CodiumPlan } from "@vectordevai/schema/codium-plan"
import type { ModelPlanModel } from "../../../api/_lib/model-plan-config"
import { CODIUM_TIER_MODELS } from "../../../api/_lib/codium-catalog"
import { reviewPanelServed, secondOpinionServed } from "../../../api/_lib/model-plan-models"
import { codiumFakes, codiumTestEnvironment, FIXTURE_CREDITS, FIXTURE_PRICES } from "./fixture/codium-fakes"

const all: PerkServices = Object.fromEntries(PERK_IDS.map((perk) => [perk, () => true]))
// Everything the everywhere perk's readiness reads (EV-08), saved and restored around each case.
const EVERYWHERE_ENV = [
  ENV_NAMES.enabled,
  ENV_NAMES.dataKey,
  ENV_NAMES.offerSigningKey,
  ENV_NAMES.offerKeyId,
  ENV_NAMES.platforms,
  ENV_NAMES.cronSecret,
  ENV_NAMES.slackAppId,
  ENV_NAMES.slackClientId,
  ENV_NAMES.slackClientSecret,
  ENV_NAMES.slackSigningSecret,
]
let restore = () => {}
beforeEach(() => {
  restore = codiumTestEnvironment({
    ...Object.fromEntries(EVERYWHERE_ENV.map((name) => [name, undefined])),
    CODIUM_LISTED_PERKS: undefined,
    CODIUM_TRACK_B_LIVE: undefined,
    MODEL_PLAN_GLOBAL_INFLIGHT: undefined,
    MODEL_PLAN_PRIORITY_RESERVE: undefined,
    CODIUM_FOUNDING_LIMIT: undefined,
    STRIPE_MODEL_PLAN_WEBHOOK_SECRET: "fixture-webhook",
    STRIPE_MODEL_PLAN_PORTAL_CONFIG_ID: "fixture-portal",
    VECTOR_GITHUB_APP_ENABLED: undefined,
    VECTOR_GITHUB_APP_ID: undefined,
    VECTOR_GITHUB_APP_CLIENT_ID: undefined,
    VECTOR_GITHUB_APP_SLUG: undefined,
    VECTOR_GITHUB_APP_PRIVATE_KEY: undefined,
  })
})
afterEach(() => restore())

describe("A27 public perk listing", () => {
  test("empty intent does no store work, ignores unknown names and cannot activate unfinished services", async () => {
    const fakes = codiumFakes()
    expect(await listedPerks(fakes.fetcher)).toEqual(new Set())
    process.env.CODIUM_LISTED_PERKS = `unknown, ${PERK_IDS.join(",")}, priority`
    // WP A31 made founding a real readiness check (its window, read at runtime): open, it is listed too. WP A34 gave
    // the vote one (the store, which these fakes configure), so it is listed as well.
    expect(await listedPerks(fakes.fetcher)).toEqual(new Set(["founding", "vote"]))
    // With founding closed and the vote left out of the list, the rest of this case measures priority's readiness alone.
    process.env.CODIUM_FOUNDING_LIMIT = "0"
    process.env.CODIUM_LISTED_PERKS = `unknown, ${PERK_IDS.filter((perk) => perk !== "vote").join(",")}, priority`
    process.env.MODEL_PLAN_GLOBAL_INFLIGHT = "20"
    expect(await listedPerks(fakes.fetcher)).toEqual(new Set(["priority"]))
    delete process.env.MODEL_PLAN_GLOBAL_INFLIGHT
    expect(await listedPerks(fakes.fetcher)).toEqual(new Set())
    process.env.MODEL_PLAN_GLOBAL_INFLIGHT = "20"
    process.env.MODEL_PLAN_PRIORITY_RESERVE = "0"
    expect(await listedPerks(fakes.fetcher)).toEqual(new Set())
    process.env.MODEL_PLAN_PRIORITY_RESERVE = "NaN"
    expect(await listedPerks(fakes.fetcher)).toEqual(new Set())
    process.env.MODEL_PLANS_ENABLED = "false"
    expect(await listedPerks(fakes.fetcher, { services: all })).toEqual(new Set())
  })

  test("dependencies, Track B and real App configuration gate otherwise configured services", async () => {
    const fakes = codiumFakes()
    process.env.CODIUM_LISTED_PERKS =
      "scheduled,reviews,github-no-secret,overnight,on-call,ship-desk,release-guard,brain,auto-learns,brain-cloud,playbooks"
    expect(await listedPerks(fakes.fetcher, { services: all })).toEqual(new Set())
    process.env.CODIUM_LISTED_PERKS = PERK_IDS.join(",")
    process.env.CODIUM_TRACK_B_LIVE = "true"
    const withoutApp = await listedPerks(fakes.fetcher, { services: all })
    expect(withoutApp.has("scheduled")).toBe(true)
    expect(withoutApp.has("overnight")).toBe(true)
    expect(withoutApp.has("brain")).toBe(true)
    for (const perk of ["github-no-secret", "on-call", "release-guard", "ship-desk"] as const)
      expect(withoutApp.has(perk)).toBe(false)
    Object.assign(process.env, {
      VERCEL_ENV: "production",
      VECTOR_GITHUB_APP_ENABLED: "true",
      VECTOR_GITHUB_APP_ID: "123",
      VECTOR_GITHUB_APP_CLIENT_ID: "fixture-client",
      VECTOR_GITHUB_APP_SLUG: "vector-fixture",
      VECTOR_GITHUB_APP_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\nfixture-only",
    })
    expect(await listedPerks(fakes.fetcher, { services: all })).toEqual(new Set(PERK_IDS))
    expect(await listedPerks(fakes.fetcher, { services: all, runtime: false })).toEqual(new Set())
  })

  test("service switches and per-perk kills transitively hide dependent copy", async () => {
    process.env.CODIUM_LISTED_PERKS = "github-agents,scheduled,reviews,computer,overnight,remote,alerts"
    const fakes = codiumFakes()
    fakes.store.set(codiumKey("switch", "cloudAgents"), "off")
    fakes.store.set(codiumKey("switch", "hosted"), "no-new")
    expect(await listedPerks(fakes.fetcher, { services: all })).toEqual(new Set(["remote", "alerts"]))
    const killed = codiumFakes()
    await killed.fetcher(process.env.KV_REST_API_URL!, {
      method: "POST",
      body: JSON.stringify(["SADD", codiumKey("perks-off"), "github-agents", "computer"]),
    })
    expect(await listedPerks(killed.fetcher, { services: all })).toEqual(new Set(["remote", "alerts"]))
  })

  test("unreadable or corrupt runtime data lists nothing, without leaking partial successes", async () => {
    process.env.CODIUM_LISTED_PERKS = "remote,priority"
    const unavailable = (async (_input: RequestInfo | URL) => new Response(null, { status: 503 })) as typeof fetch
    expect(await listedPerks(unavailable, { services: all })).toEqual(new Set())
    const corrupt = codiumFakes()
    corrupt.store.set(codiumKey("switch", "remote"), "invalid")
    expect(await listedPerks(corrupt.fetcher, { services: all })).toEqual(new Set())
    const off = codiumFakes()
    off.store.set(codiumKey("switch", "codium"), "off")
    expect(await listedPerks(off.fetcher, { services: all })).toEqual(new Set())
    expect(
      await listedPerks(codiumFakes().fetcher, {
        services: {
          remote: () => {
            throw new Error("not configured")
          },
        },
      }),
    ).toEqual(new Set())
  })

  test("EV-08: everywhere lists only when ready, with Remote listed and the everywhere switch on", async () => {
    const ready: PerkServices = { remote: () => true, everywhere: () => true }
    const listed = (fakes = codiumFakes(), services = ready) => listedPerks(fakes.fetcher, { services })
    // The owner's listing comes first: unset, nothing is listed even when every service is ready.
    expect(await listed()).toEqual(new Set())
    process.env.CODIUM_LISTED_PERKS = "remote,everywhere"
    expect(await listed()).toEqual(new Set(["remote", "everywhere"]))

    // The real readiness is false today, even with every variable it reads set: the route is not wired.
    const pem = generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" }).toString()
    Object.assign(process.env, {
      [ENV_NAMES.enabled]: "true",
      [ENV_NAMES.dataKey]: randomBytes(32).toString("base64"),
      [ENV_NAMES.offerSigningKey]: pem,
      [ENV_NAMES.offerKeyId]: "offer-2026-11",
      [ENV_NAMES.platforms]: "slack",
      [ENV_NAMES.cronSecret]: randomBytes(24).toString("hex"),
      [ENV_NAMES.slackAppId]: "A0123456789",
      [ENV_NAMES.slackClientId]: "1234567890.0987654321",
      [ENV_NAMES.slackClientSecret]: randomBytes(24).toString("hex"),
      [ENV_NAMES.slackSigningSecret]: randomBytes(24).toString("hex"),
    })
    expect(readConfig().platforms).toEqual(new Set(["slack"]))
    expect(readConfig().offer).toBeDefined()
    expect(perkServices.everywhere?.(codiumFakes().fetcher)).toBe(false)
    expect(await listed(codiumFakes(), { ...ready, everywhere: perkServices.everywhere! })).toEqual(new Set(["remote"]))
    expect(await listed(codiumFakes(), { ...ready, everywhere: () => false })).toEqual(new Set(["remote"]))

    // Remote is required: unlisted, or switched off, it takes everywhere with it.
    process.env.CODIUM_LISTED_PERKS = "everywhere"
    expect(await listed()).toEqual(new Set())
    process.env.CODIUM_LISTED_PERKS = "remote,everywhere"
    const remoteOff = codiumFakes()
    remoteOff.store.set(codiumKey("switch", "remote"), "off")
    expect(await listed(remoteOff)).toEqual(new Set())

    // `no-new` and `stop` hide the perk. `off` is not an everywhere value, so it and garbage fail closed: nothing
    // at all is listed while everywhere is a candidate.
    for (const [value, expected] of [
      ["no-new", ["remote"]],
      ["stop", ["remote"]],
      ["off", []],
      ["garbage", []],
    ] as const) {
      const fakes = codiumFakes()
      fakes.store.set(codiumKey("switch", "everywhere"), value)
      expect([value, await listed(fakes)]).toEqual([value, new Set(expected)])
    }
    const killed = codiumFakes()
    await killed.fetcher(process.env.KV_REST_API_URL!, {
      method: "POST",
      body: JSON.stringify(["SADD", codiumKey("perks-off"), "everywhere"]),
    })
    expect(await listed(killed)).toEqual(new Set(["remote"]))

    // Listed, it adds no field to any plan's public caps.
    const tiers = await publicCodiumTiers(codiumFakes().fetcher, { perks: { services: ready } })
    expect(tiers.listed).toEqual(["remote", "everywhere"])
    for (const plan of tiers.plans)
      expect(plan.caps).toEqual(publicEntitlements(plan.id as CodiumPlan.PlanId, new Set(["remote"])))
    process.env.MODEL_PLANS_ENABLED = "false"
    expect(await listed()).toEqual(new Set())
  })
})

const model: ModelPlanModel = {
  id: "fixture/coder",
  name: "Fixture Coder",
  contextLength: 128_000,
  maxOutputTokens: 8_192,
  inputPrice: 1,
  outputPrice: 2,
  minPlan: "vector-10",
  providerOnly: ["private-provider"],
}

describe("A27 qualified public catalog", () => {
  test("production has no models or purchasable offers before accepted route evidence", async () => {
    const result = await publicCodiumTiers(codiumFakes().fetcher)
    expect(result.models).toEqual([])
    expect(result.enabled).toBe(false)
    expect(result.plans.every((plan) => !plan.available && plan.tasks.length === 0)).toBe(true)
    expect(result.listed).toEqual([])
    expect(result.plans.map((plan) => plan.price)).toEqual([10, 50, 100, 200])
    for (const plan of result.plans) {
      if (!CodiumPlan.isPlanId(plan.id)) throw new Error("Public plan identity must be canonical")
      expect(plan.multiple).toBe(ENTITLEMENTS[plan.id].usageMultiple)
      expect(plan.caps.inFlight).toBe(ENTITLEMENTS[plan.id].inFlight)
      expect(plan.caps).not.toHaveProperty("cloudAgents")
    }
    expect(result).not.toHaveProperty("topups")
  })

  test("only qualified per-tier variants advertise access or their accepted windows", async () => {
    const result = await publicCodiumTiers(codiumFakes().fetcher, {
      models: [
        model,
        { ...model, id: "fixture/staged" },
        {
          ...model,
          id: "fixture/pro",
          minPlan: "vector-50",
          tierContext: { "vector-100": 512_000, "vector-200": 768_000 },
        },
      ],
      qualify: (candidate) => candidate.id !== "fixture/staged" && candidate.contextLength <= 262_144,
    })
    expect(result.models.map((model) => model.id)).toEqual(["fixture/coder", "fixture/pro"])
    expect(result.models[1]).toMatchObject({
      minPlan: "vector-50",
      plans: ["vector-50"],
      contextByPlan: { "vector-50": 128_000 },
    })
    expect(result.models[0]!.plans).toEqual(CodiumPlan.PLANS.map((plan) => plan.id))
    expect(result.enabled).toBe(true)
    for (const field of ["providerOnly", "private-provider", "inputPrice", "outputPrice", "credits", "weight"])
      expect(JSON.stringify(result)).not.toContain(field)
  })

  test("preview locks are Ultra-only until expiry and disabled models are absent", async () => {
    const now = Date.UTC(2026, 10, 1)
    const preview = { ...model, previewUntil: now + 1000 }
    const result = await publicCodiumTiers(codiumFakes().fetcher, { models: [preview], qualify: () => true, now })
    expect(result.models[0]).toMatchObject({ minPlan: "vector-200", plans: ["vector-200"], previewUntil: now + 1000 })
    expect(result.plans.map((plan) => plan.available)).toEqual([false, false, false, true])
    const expired = await publicCodiumTiers(codiumFakes().fetcher, {
      models: [preview],
      qualify: () => true,
      now: now + 1000,
    })
    expect(expired.models[0]!.plans).toHaveLength(4)
    expect(expired.models[0]).not.toHaveProperty("previewUntil")
    const fakes = codiumFakes()
    await fakes.fetcher(process.env.KV_REST_API_URL!, {
      method: "POST",
      body: JSON.stringify(["SADD", codiumKey("models-off"), model.id]),
    })
    expect((await publicCodiumTiers(fakes.fetcher, { models: [model], qualify: () => true })).models).toEqual([])
  })

  test("prerenders never resolve runtime perks, offers or founder windows", async () => {
    process.env.CODIUM_LISTED_PERKS = PERK_IDS.join(",")
    const forbidden = (async (_input: RequestInfo | URL): Promise<Response> => {
      throw new Error("A prerender must not read a service")
    }) as typeof fetch
    const result = await publicCodiumTiers(forbidden, {
      runtime: false,
      models: [model],
      qualify: () => true,
      perks: { services: all },
    })
    expect(result.enabled).toBe(false)
    expect(result.listed).toEqual([])
    expect(result.models).toEqual([])
    expect(result.plans.every((plan) => !plan.available && plan.caps.foundingBoost === undefined)).toBe(true)
  })

  test("coarse tasks use canonical usage multiples and only the tiers that can use the model", async () => {
    const options = {
      models: [{ ...model, id: "deepseek/deepseek-v4.1-flash-1017", minPlan: "vector-50" as const }],
      qualify: () => true,
    }
    const first = await publicCodiumTiers(codiumFakes().fetcher, options)
    expect(first.plans.map((plan) => plan.tasks)).toEqual([[null], [[275, 2750]], [[600, 6000]], [[1250, 12500]]])
    process.env.MODEL_PLAN_50_CREDITS_USD = "0.1"
    const invalid = await publicCodiumTiers(codiumFakes().fetcher, options)
    expect(invalid.enabled).toBe(false)
    expect(invalid.plans.map((plan) => plan.tasks)).toEqual(first.plans.map((plan) => plan.tasks))
    expect(invalid.plans.map((plan) => plan.multiple)).toEqual([1, 5.5, 12, 25])
  })

  test("a model whose one request is more than a plan's day promises that plan no tasks", async () => {
    const argon = CODIUM_TIER_MODELS.find((entry) => entry.id === "google/gemini-4-argon")!
    const result = await publicCodiumTiers(codiumFakes().fetcher, { models: [argon], qualify: () => true })
    // Every plan includes Gemini, but no request to it fits a Plus day at the fixture's allowance.
    expect(result.models[0]!.plans).toEqual(["vector-10", "vector-50", "vector-100", "vector-200"])
    expect(result.plans.map((plan) => plan.tasks[0] === null)).toEqual([true, false, false, false])
    // With an allowance whose day has room, Plus has its range as the others do.
    for (const price of FIXTURE_PRICES)
      process.env[`MODEL_PLAN_${price}_CREDITS_USD`] = String(Number(FIXTURE_CREDITS[price]) * 3)
    const roomy = await publicCodiumTiers(codiumFakes().fetcher, { models: [argon], qualify: () => true })
    expect(roomy.plans.every((plan) => plan.tasks[0] !== null)).toBe(true)
  })

  test("a later catalog-store failure also clears otherwise readable perks", async () => {
    process.env.CODIUM_LISTED_PERKS = "remote"
    const fakes = codiumFakes()
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const command = JSON.parse(String(init?.body))
      if (command[0] === "SMEMBERS" && command[1] === codiumKey("models-off"))
        return new Response(null, { status: 503 })
      return fakes.fetcher(input, init)
    }) as typeof fetch
    const result = await publicCodiumTiers(fetcher, { models: [model], qualify: () => true, perks: { services: all } })
    expect(result.listed).toEqual([])
    expect(result.models).toEqual([])
    expect(result.plans.every((plan) => plan.caps.remote === undefined && !plan.available)).toBe(true)
  })

  test("sales or Codium off and an unreadable catalog fail closed for purchases", async () => {
    for (const name of ["sales", "codium"] as const) {
      const fakes = codiumFakes()
      fakes.store.set(codiumKey("switch", name), "off")
      const result = await publicCodiumTiers(fakes.fetcher, { models: [model], qualify: () => true })
      expect(result.enabled).toBe(false)
      expect(result.plans.every((plan) => !plan.available)).toBe(true)
    }
    const unavailable = (async (_input: RequestInfo | URL) => new Response(null, { status: 503 })) as typeof fetch
    const result = await publicCodiumTiers(unavailable, { models: [model], qualify: () => true })
    expect(result.models).toEqual([])
    expect(result.enabled).toBe(false)
  })
})

// WP A35: Second opinion and the three-lab review panel get readiness checks of their own: the judges and the review
// pair they run on must be served for every plan that includes them, so the listing never names a judge nobody can
// reach. Today no staged route is accepted, so neither is ready until A60 accepts the routes.
describe("A35 Second opinion and review panel readiness", () => {
  const tiers = CODIUM_TIER_MODELS as unknown as ModelPlanModel[]
  const ARGON = "google/gemini-4-argon"
  const HAIKU = "anthropic/claude-haiku-5.5"

  // Made-up allowances, twice the fixture's, whose Plus day fits one request to Haiku, its panel judge.
  beforeEach(() => {
    for (const price of FIXTURE_PRICES)
      process.env[`MODEL_PLAN_${price}_CREDITS_USD`] = String(Number(FIXTURE_CREDITS[price]) * 2)
  })

  test("not ready while a plan's day is too small for its panel judge", async () => {
    for (const price of FIXTURE_PRICES) process.env[`MODEL_PLAN_${price}_CREDITS_USD`] = FIXTURE_CREDITS[price]
    expect(await reviewPanelServed(codiumFakes().fetcher, { models: tiers, qualify: () => true })).toBe(false)
  })

  test("ready only while every plan that includes them can reach its judges and its pair", async () => {
    const fakes = codiumFakes()
    expect(await secondOpinionServed(fakes.fetcher, { models: tiers, qualify: () => true })).toBe(true)
    expect(await reviewPanelServed(fakes.fetcher, { models: tiers, qualify: () => true })).toBe(true)
    // The routes the gateway really serves today: nothing staged is accepted yet.
    expect(await secondOpinionServed(fakes.fetcher, { models: tiers })).toBe(false)
    expect(await reviewPanelServed(fakes.fetcher, { models: tiers })).toBe(false)

    // On Pro, Argon judges every other lab's models and Terra judges only Argon's: with Argon off no pair is left, and
    // Second opinion is not ready on any plan.
    const judgesOff = codiumFakes()
    await judgesOff.fetcher(process.env.KV_REST_API_URL!, {
      method: "POST",
      body: JSON.stringify(["SADD", codiumKey("models-off"), ARGON]),
    })
    expect(await secondOpinionServed(judgesOff.fetcher, { models: tiers, qualify: () => true })).toBe(false)
    // Plus's and Pro's panel judge is Haiku: without it they have no three-lab panel.
    const haikuOff = codiumFakes()
    await haikuOff.fetcher(process.env.KV_REST_API_URL!, {
      method: "POST",
      body: JSON.stringify(["SADD", codiumKey("models-off"), HAIKU]),
    })
    expect(await reviewPanelServed(haikuOff.fetcher, { models: tiers, qualify: () => true })).toBe(false)
  })

  test("listing them needs their readiness, and an unreadable store lists nothing", async () => {
    process.env.CODIUM_LISTED_PERKS = "second-opinion,review-panel"
    const fakes = codiumFakes()
    expect(await listedPerks(fakes.fetcher)).toEqual(new Set())
    expect(
      await listedPerks(fakes.fetcher, {
        services: {
          "second-opinion": (fetcher) => secondOpinionServed(fetcher, { models: tiers, qualify: () => true }),
          "review-panel": (fetcher) => reviewPanelServed(fetcher, { models: tiers, qualify: () => true }),
        },
      }),
    ).toEqual(new Set(["second-opinion", "review-panel"]))
    const unavailable = (async (_input: RequestInfo | URL) => new Response(null, { status: 503 })) as typeof fetch
    expect(
      await listedPerks(unavailable, {
        services: {
          "second-opinion": (fetcher) => secondOpinionServed(fetcher, { models: tiers, qualify: () => true }),
        },
      }),
    ).toEqual(new Set())
  })
})
