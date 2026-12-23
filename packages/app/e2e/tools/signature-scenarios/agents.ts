// Settings-General page=agents (U42A): the Settings scenario with an engine that has limits, workflows and connected
// tools, its owner's settings as the board draws them, and a Codium plan. Made up whole: no engine and no host.
import type { Scenario } from "./base"
import settingsScenario from "./settings"
import { offerPlan, planStatus } from "./usage"

export type AgentsOptions = {
  /** `owner` (default), `guest` (refused the owner routes) or `legacy` (an engine before 1.99.113). */
  engine?: "owner" | "guest" | "legacy"
}

type Options = Parameters<typeof settingsScenario>[0] & AgentsOptions

const members = Array.from({ length: 14 }, (_, index) => ({
  id: `tool:${index}`,
  kind: "helper",
  title: `Tool ${index + 1}`,
  summary: "A connected tool.",
  owner: "main",
  place: index < 11 ? "local" : "vector-cloud",
  state: "ready",
  reach: "ui",
}))

export default function scenario(options: Options = {}): Scenario {
  const inner = settingsScenario(options)
  const engine = options.engine ?? "owner"
  return {
    ...inner,
    mock: {
      ...inner.mock,
      capabilities:
        engine === "legacy"
          ? {}
          : { subagentLimits: true, workDelegation: true, connections: true, vectorscopeSettings: true },
      globalConfig: {
        agent: { performance: { disable: true } },
        budget: { subagents: { running: 8, per_request: 12 } },
        permission: { workflow: "ask" },
        experimental: { vectorscope: true },
      },
      workflow: (request) => (request.action === "saved" ? { workflows: [] } : undefined),
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await offerPlan(page, planStatus("plan"))
      const json = (body: unknown, status = 200) => ({
        status,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify(body),
      })
      if (engine === "guest")
        await page.route(/\/experimental\/workflow\/saved(?:\?|$)/, (route) => route.fulfill(json({}, 403)))
      await page.route(/\/experimental\/connect(?:\?|$)/, (route) => route.fulfill(json(members)))
      await page.route(/\/experimental\/connect\/runs(?:\?|$)/, (route) => route.fulfill(json([])))
      await page.route(/\/experimental\/workflow\/playbooks(?:\?|$)/, (route) => route.fulfill(json([])))
    },
  }
}
