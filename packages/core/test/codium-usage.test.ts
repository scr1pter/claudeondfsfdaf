import { expect, test } from "bun:test"
import { CodiumUsage } from "../src/codium-usage"

test("keeps own unknown work separate and never quantifies Codium", () => {
  expect(CodiumUsage.withCodium(undefined, 9)).toBe("Codium")
  expect(CodiumUsage.withCodium("$0.12", 9)).toBe("$0.12 + Codium")
  expect(CodiumUsage.withCodium("Cost unknown", 9)).toBe("Cost unknown + Codium")
  expect(CodiumUsage.withCodium("free", 0)).toBe("free")
  expect(CodiumUsage.ownUnpricedSteps(11, 9)).toBe(2)
  expect(CodiumUsage.ownUnpricedSteps(undefined, 9)).toBe(0)
})

test("a conversation's limits name no dollars while only Codium works", () => {
  const limits = {
    running: 1,
    queued: 0,
    maxRunning: 8,
    launched: 1,
    maxPerRequest: 32,
    spend: { spentUsd: 0, limitUsd: 25, unknownSteps: 0, warned: false, stopped: false },
  }
  const codium = { id: "a", status: "running", model: { providerID: "vector-plan", modelID: "one" } } as const
  const own = { id: "b", status: "running", model: { providerID: "lab", modelID: "one" } } as const
  const run = { id: "run", status: "running", workflow: { role: "run", runID: "run" } } as const
  const agent = { workflow: { role: "agent", runID: "run" } }
  const dollars = (tasks: Parameters<typeof CodiumUsage.limits>[1], spend = {}) =>
    CodiumUsage.limits({ ...limits, spend: { ...limits.spend, ...spend } }, tasks).spend !== undefined

  expect(CodiumUsage.limits(limits, [codium])).toEqual({ ...limits, spend: undefined })
  expect(dollars([codium, own])).toBe(true)
  expect(dollars([])).toBe(true)
  // Work that is over says nothing about what runs now; alone, it is what the line is about.
  expect(dollars([codium, { ...own, status: "completed" }])).toBe(false)
  expect(dollars([{ ...codium, status: "completed" }])).toBe(false)
  // Dollars that were paid, may have been paid, or stopped the request are always said.
  expect(dollars([codium], { spentUsd: 0.01 })).toBe(true)
  expect(dollars([codium], { unknownSteps: 1 })).toBe(true)
  expect(dollars([codium], { stopped: true })).toBe(true)
  // A run is known by its agents, or by what its steps were billed to.
  expect(dollars([run])).toBe(true)
  expect(dollars([{ ...run, billing: "codium" }])).toBe(false)
  expect(dollars([{ ...run, billing: "codium", costKind: "unknown" }])).toBe(true)
  expect(dollars([run, { ...codium, ...agent }])).toBe(false)
  expect(
    dollars([
      { ...run, billing: "codium" },
      { ...codium, ...agent },
      { ...own, ...agent },
    ]),
  ).toBe(true)
})
