// The limit forms' state (use-workflow-form.ts, use-subagent-limits.ts, use-spend-limits.ts), run as both designs' pages
// run it, without a page.
// Run: bun test --conditions=browser --preload ./happydom.ts test-browser/limit-forms.test.ts
import { afterEach, expect, test } from "bun:test"
import type { Config } from "@vectordevai/sdk/v2/client"
import { createRoot, createSignal } from "solid-js"
import type { SpendLimitsApi, SpendPolicy, SpendSummary } from "@/features/economics/spend-limits-api"
import { STRAY_COMMA } from "@/components/settings-v2/spend-limits-model"
import { useSpendLimits } from "@/components/settings-v2/use-spend-limits"
import { useSubagentLimits } from "@/components/settings-v2/use-subagent-limits"
import { useWorkflowForm } from "@/components/settings-v2/use-workflow-form"

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((dispose) => dispose()))

const settled = () => new Promise((resolve) => setTimeout(resolve, 5))

/** A form over a config that a save merges into, as the engine's answer does. */
function form<T>(
  use: (props: {
    config: Config
    confirm: (title: string, apply: () => void) => void
    save: (patch: Config) => Promise<void>
  }) => T,
  initial: Config,
) {
  const [config, setConfig] = createSignal(initial)
  const saves: Config[] = []
  const state = createRoot((dispose) => {
    cleanups.push(dispose)
    return use({
      get config() {
        return config()
      },
      confirm: (_, apply) => apply(),
      save: async (patch) => {
        saves.push(patch)
        setConfig((current) => ({
          ...current,
          ...patch,
          budget: {
            subagents: { ...current.budget?.subagents, ...patch.budget?.subagents },
            workflow: { ...current.budget?.workflow, ...patch.budget?.workflow },
          },
        }))
      },
    })
  })
  return { state, saves, setConfig }
}

test("typed workflow limits stay when another setting is saved, and the untouched ones follow the config", async () => {
  const app = form(useWorkflowForm, { budget: { workflow: { max_agents: 50, minutes: 30 } } })
  await settled()
  app.state.setDraft("max_agents", "20")
  app.state.setDraft("usd", "2.50")
  app.state.pickMode("allow")
  await settled()
  app.state.toggle(false)
  await settled()
  expect(app.saves).toHaveLength(2)
  expect(app.state.draft).toMatchObject({ max_agents: "20", usd: "2.50", minutes: "30" })
  app.setConfig((config) => ({ ...config, budget: { workflow: { max_agents: 60, minutes: 45 } } }))
  await settled()
  expect(app.state.draft).toMatchObject({ max_agents: "20", minutes: "45" })
})

test("saved workflow limits show as they were saved, and a reset drops what was typed", async () => {
  const app = form(useWorkflowForm, { budget: { workflow: { max_agents: 50, usd: 5 } } })
  await settled()
  app.state.setDraft("max_agents", " 1,000 ")
  app.state.save()
  await settled()
  expect(app.state.draft.max_agents).toBe("1000")
  app.state.setDraft("max_agents", "7")
  app.state.setDraft("minutes", "9")
  app.state.setDraft("usd", "8")
  app.state.reset()
  await settled()
  // Reset leaves the saved spend as it is, and the field shows it.
  expect(app.state.draft).toMatchObject({ max_agents: "100", minutes: "120", usd: "5" })
  // Again, with nothing left for the config to change.
  app.state.setDraft("minutes", "9")
  app.state.reset()
  await settled()
  expect(app.state.draft.minutes).toBe("120")
})

test("typed subagent limits stay when the config changes elsewhere", async () => {
  const app = form(useSubagentLimits, { budget: { subagents: { running: 4, per_request: 10, usd: 3 } } })
  await settled()
  app.state.setDraft("running", "6")
  app.setConfig((config) => ({
    ...config,
    permission: { workflow: "allow" },
    budget: { subagents: { running: 4, per_request: 12, usd: 3 } },
  }))
  await settled()
  expect(app.state.draft).toEqual({ running: "6", perRequest: "12", usd: "3" })
  app.state.reset()
  await settled()
  expect(app.state.draft).toEqual({ running: "8", perRequest: "32", usd: "25" })
  // Nothing to reset: a refused number must not stay and look saved.
  app.state.setDraft("usd", "0,50")
  app.state.save()
  expect(app.state.error()).toBe(STRAY_COMMA)
  app.state.reset()
  expect(app.state.draft.usd).toBe("25")
  expect(app.saves).toHaveLength(1)
})

test("a limit saved as it was shows as saved, so a later change elsewhere reaches its field", async () => {
  const agents = form(useSubagentLimits, { budget: { subagents: { usd: 5 } } })
  const runs = form(useWorkflowForm, { budget: { workflow: { usd: 5 } } })
  await settled()
  agents.state.setDraft("usd", "5.00")
  runs.state.setDraft("usd", "5.00")
  for (const app of [agents, runs]) {
    app.state.save()
    expect(app.state.draft.usd).toBe("5")
    expect(app.saves).toEqual([])
    app.setConfig({ budget: { subagents: { usd: 2 }, workflow: { usd: 2 } } })
  }
  await settled()
  expect(agents.state.draft.usd).toBe("2")
  expect(runs.state.draft.usd).toBe("2")
})

test("one spend limit is saved beside what the ledger holds now, not what this window read first", async () => {
  const ledger: { policy: SpendPolicy; fail: boolean } = {
    policy: { interactive: { perDay: { usd: 10 } }, unattended: {} },
    fail: false,
  }
  const total = { costUsd: 0, tokens: 0, runs: 0, unmeasuredRuns: 0 }
  const summary: SpendSummary = { at: "", day: "", month: "", all: { day: total, month: total }, policy: ledger.policy }
  const api: SpendLimitsApi = {
    limits: async () => {
      if (ledger.fail) throw new Error("The ledger cannot be read.")
      return ledger.policy
    },
    setLimits: async (next) => (ledger.policy = { ...ledger.policy, ...next }),
    status: async () => summary,
    recent: async () => [],
  }
  const spend = createRoot((dispose) => {
    cleanups.push(dispose)
    return useSpendLimits(api)
  })
  await settled()
  // Another window lowers the day's cap.
  ledger.policy = { interactive: { perDay: { usd: 2 } }, unattended: {} }
  expect(await spend.setLimit("interactive", "perRun", "1")).toBe(true)
  expect(ledger.policy.interactive).toEqual({ perDay: { usd: 2 }, perRun: { usd: 1 } })
  // A decimal comma is refused without a page's own words too.
  expect(await spend.setLimit("interactive", "perRun", "0,50")).toBe(false)
  expect(spend.problem()?.text).toBe(STRAY_COMMA)
  expect(ledger.policy.interactive.perRun).toEqual({ usd: 1 })
  // A Warn at another window cleared does not come back with the next cap.
  expect(await spend.setWarnAt("interactive", "50")).toBe(true)
  ledger.policy = { interactive: { perDay: { usd: 2 }, perRun: { usd: 1 } }, unattended: {} }
  expect(await spend.setLimit("interactive", "perMonth", "9")).toBe(true)
  expect(ledger.policy.interactive.perMonth).toEqual({ usd: 9 })
  // One typed before there is any cap waits for the first.
  expect(await spend.setWarnAt("unattended", "60")).toBe(true)
  expect(await spend.setLimit("unattended", "perDay", "4")).toBe(true)
  expect(ledger.policy.unattended).toEqual({ perDay: { usd: 4, warnAt: 0.6 } })
  // Not readable: nothing is written over, and the field says why.
  ledger.fail = true
  expect(await spend.setLimit("interactive", "perRun", "3")).toBe(false)
  expect(spend.problem()).toEqual({ column: "interactive", field: "perRun", text: "The ledger cannot be read." })
  expect(ledger.policy.interactive.perRun).toEqual({ usd: 1 })
})
