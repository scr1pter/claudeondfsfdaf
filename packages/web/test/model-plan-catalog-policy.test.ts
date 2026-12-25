import { afterEach, beforeEach, expect, test } from "bun:test"
import {
  capturedGatewayModel,
  gatewayPlanModels,
  verifiedGatewayModel,
} from "../../../api/_lib/model-plan-catalog-policy"
import { configuredPlanModels, modelAccess } from "../../../api/_lib/model-plan-config"

const previous = process.env.MODEL_PLAN_MODELS_JSON
beforeEach(() => delete process.env.MODEL_PLAN_MODELS_JSON)
afterEach(() => {
  delete process.env.MODEL_PLAN_MODELS_JSON
  if (previous !== undefined) process.env.MODEL_PLAN_MODELS_JSON = previous
})

test("real active models are open on every plan without activating the sixteen candidates", () => {
  const active = gatewayPlanModels()
  expect(active).toHaveLength(4)
  expect(active.map((model) => model.id)).toEqual(configuredPlanModels().map((model) => model.id))
  expect(active.every(capturedGatewayModel)).toBe(true)
  expect(active.some(verifiedGatewayModel)).toBe(false)
  expect(active[2]!.contextLength).toBe(128000)
  for (const model of active) {
    expect(modelAccess(model, "vector-10")).toBe(true)
    expect(model.minPlan).toBe("vector-10")
  }
})

test("a model added to the live catalog keeps its own plan floor", () => {
  // Every live model is open on every plan today, so only an added one shows the raise.
  process.env.MODEL_PLAN_MODELS_JSON = JSON.stringify([
    {
      id: "anthropic/claude-sonnet-5.5",
      name: "Claude Sonnet 5.5",
      contextLength: 200000,
      maxOutputTokens: 16384,
      inputPrice: 2.75,
      outputPrice: 11,
    },
  ])
  const [sonnet] = gatewayPlanModels()
  expect(sonnet!.minPlan).toBe("vector-100")
  expect(modelAccess(sonnet!, "vector-10")).toBe(false)
  expect(modelAccess(sonnet!, "vector-50")).toBe(false)
  expect(modelAccess(sonnet!, "vector-100")).toBe(true)
})

test("unverified staged routes and altered runtime routing policies never acquire qualification from an ID", () => {
  expect(
    configuredPlanModels({ tiered: true })
      .filter(verifiedGatewayModel)
      .map((model) => model.id),
  ).toEqual([])
  const model = gatewayPlanModels()[0]!
  for (const change of [
    { id: "fixture/unverified" },
    { upstream: model.id },
    { providerOnly: ["unqualified/new-route"] },
    { contextLength: 512000 },
    { inputPrice: 0.01 },
    { reasoningEffort: "xhigh" as const },
  ])
    expect(capturedGatewayModel({ ...model, ...change })).toBe(false)
})
