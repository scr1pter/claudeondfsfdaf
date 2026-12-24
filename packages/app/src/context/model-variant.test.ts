import { describe, expect, test } from "bun:test"
import {
  cycleModelVariant,
  getConfiguredAgentVariant,
  modelVariantDescription,
  modelVariantLabel,
  modelSelectionState,
  normalizeModelVariant,
  resolveModelVariant,
  visibleModelVariants,
} from "./model-variant"

describe("model variant", () => {
  test("one selection patch targets the new model and exact preset together", () => {
    const before = { model: { providerID: "old", modelID: "old-model" }, variant: "low" }
    const target = { providerID: "new", modelID: "new-model", variant: "xhigh" }
    const next = modelSelectionState(target, ["low", "xhigh"])
    expect({ ...before, ...next }).toEqual({ model: target, variant: "xhigh" })
    expect(next?.model?.providerID).toBe("new")
    expect(modelSelectionState(target, ["low", "max"])).toBeUndefined()
    expect(modelSelectionState(target, [])).toBeUndefined()
  })

  test("ordinary model selection preserves the existing effort selection", () => {
    const next = modelSelectionState({ providerID: "p", modelID: "m" }, ["low"])
    expect({ variant: "low", ...next }).toEqual({ model: { providerID: "p", modelID: "m" }, variant: "low" })
    expect(modelSelectionState(undefined, [])).toEqual({ model: undefined })
  })

  test("resolves configured agent variant when model matches", () => {
    const value = getConfiguredAgentVariant({
      agent: {
        model: { providerID: "openai", modelID: "gpt-5.2" },
        variant: "xhigh",
      },
      model: {
        providerID: "openai",
        modelID: "gpt-5.2",
        variants: { low: {}, high: {}, xhigh: {} },
      },
    })

    expect(value).toBe("xhigh")
  })

  test("ignores configured variant when model does not match", () => {
    const value = getConfiguredAgentVariant({
      agent: {
        model: { providerID: "openai", modelID: "gpt-5.2" },
        variant: "xhigh",
      },
      model: {
        providerID: "anthropic",
        modelID: "claude-sonnet-4",
        variants: { low: {}, high: {}, xhigh: {} },
      },
    })

    expect(value).toBeUndefined()
  })

  test("prefers selected variant over configured variant", () => {
    const value = resolveModelVariant({
      variants: ["low", "high", "xhigh"],
      selected: "high",
      configured: "xhigh",
    })

    expect(value).toBe("high")
  })

  test("lets an explicit default override the configured variant", () => {
    const value = resolveModelVariant({
      variants: ["low", "high", "xhigh"],
      selected: null,
      configured: "xhigh",
    })

    expect(value).toBeUndefined()
  })

  test("takes the effort last used for the model only while nothing was chosen", () => {
    const from = (selected: string | null | undefined, configured?: string) =>
      resolveModelVariant({ variants: ["low", "high", "xhigh"], selected, configured, saved: "xhigh" })
    expect(from(undefined)).toBe("xhigh")
    expect(from(undefined, "low")).toBe("low")
    expect(from("high")).toBe("high")
    expect(from("not-this-model's")).toBe("xhigh")
    expect([null, "default", "none"].map((chosen) => from(chosen))).toEqual([undefined, undefined, undefined])
  })

  test("cycles from configured variant to next", () => {
    const value = cycleModelVariant({
      variants: ["low", "high", "xhigh"],
      selected: undefined,
      configured: "high",
    })

    expect(value).toBe("xhigh")
  })

  test("wraps from configured last variant to first", () => {
    const value = cycleModelVariant({
      variants: ["low", "high", "xhigh"],
      selected: undefined,
      configured: "xhigh",
    })

    expect(value).toBe("low")
  })

  test("cycles from an explicit default to the first variant", () => {
    const value = cycleModelVariant({
      variants: ["low", "high", "xhigh"],
      selected: null,
      configured: "xhigh",
    })

    expect(value).toBe("low")
  })

  test("presents xhigh as Max without changing the provider value", () => {
    expect(modelVariantLabel("xhigh")).toBe("Max")
    expect(modelVariantDescription("xhigh")).toContain("maximum effort")
  })

  test("hides none and collapses duplicate native effort tiers", () => {
    expect(visibleModelVariants(["none", "minimal", "low", "medium", "high", "xhigh"])).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
    ])
  })

  test("prefers a provider's native max tier", () => {
    expect(visibleModelVariants(["low", "medium", "high", "xhigh", "max"])).toEqual(["low", "medium", "high", "max"])
    expect(normalizeModelVariant("xhigh", ["low", "medium", "high", "max"])).toBe("max")
  })

  test("treats the provider none tier as Vector default", () => {
    expect(modelVariantLabel("none")).toBe("Default")
    expect(
      resolveModelVariant({ variants: ["low", "medium", "high", "xhigh"], selected: "none", configured: "high" }),
    ).toBeUndefined()
  })
})
