import { CodiumCopy } from "@vectordevai/schema/codium-copy"
import { ENTITLEMENTS } from "@vectordevai/schema/codium-entitlements"
import { CodiumPlan } from "@vectordevai/schema/codium-plan"
import { readModelPlanConfig, type ModelPlanConfig } from "./model-plans"

export type CodiumPricingView = ReturnType<typeof codiumPricing>
export type CodiumOffer = CodiumPricingView["monthly"][number]

/**
 * The models each plan is planned to have, by family name (owner, 23 December). They fill the page only while the server
 * lists no model at all, always marked Coming; the server's own list replaces them. They never make a plan available.
 */
export const PLANNED_EVERYDAY = ["GPT Terra", "DeepSeek", "GPT Luna", "Claude Haiku", "Grok", "Gemini"]
export const PLANNED_PREMIUM = ["GPT Sol", "GPT Astra", "Claude Fable", "Claude Opus", "Claude Sonnet"]
export const PLANNED_MODELS = [...PLANNED_EVERYDAY, ...PLANNED_PREMIUM]

/** A public presentation only: canonical purchase prices and caps, qualified models, and server-listed perks. */
export function codiumPricing(config: ModelPlanConfig) {
  const models = config.models ?? []
  const listed = config.listed ?? []
  return {
    enabled: config.enabled,
    models,
    listed,
    monthly: CodiumPlan.PLANS.map((plan) => {
      const configured = config.plans.find((entry) => entry.id === plan.id)
      const view = CodiumCopy.tierView(plan.id, new Set(listed), models)
      return {
        ...plan,
        ...view,
        planned:
          CodiumPlan.rank(plan.id) >= CodiumPlan.rank("vector-100")
            ? { lead: "Everything in Pro, plus:", additions: PLANNED_PREMIUM, all: PLANNED_MODELS }
            : { lead: undefined, additions: PLANNED_EVERYDAY, all: PLANNED_EVERYDAY },
        cloudComputer: {
          listed: view.perks.some((perk) => perk.id === "computer"),
          hours: ENTITLEMENTS[plan.id].hosted?.hours ?? 0,
          atOnce: ENTITLEMENTS[plan.id].hosted?.computers ?? 0,
        },
        available: config.enabled && configured?.available === true && view.models.length > 0,
        tasks: models.map((model, index) =>
          CodiumCopy.modelAvailable(model, plan.id) ? (configured?.tasks?.[index] ?? null) : null,
        ),
      }
    }),
  }
}

/** A stale build or failed config refresh cannot keep advertising a service that may have been switched off. */
export function unavailablePricing(pricing: CodiumPricingView) {
  return codiumPricing({
    enabled: false,
    currency: "usd",
    interval: "month",
    listed: [],
    models: [],
    plans: pricing.monthly.map((plan) => ({ ...plan, available: false })),
  })
}

export async function refreshCodiumPricing(
  pricing: CodiumPricingView,
  fetcher: (input: string, init: RequestInit) => Promise<Response> = fetch,
) {
  return fetcher("/api/model-plans/config", { headers: { accept: "application/json" }, cache: "no-store" })
    .then(async (response) => {
      if (!response.ok) throw new Error("Plan configuration is unavailable")
      return codiumPricing(readModelPlanConfig(await response.json()))
    })
    .catch(() => unavailablePricing(pricing))
}
