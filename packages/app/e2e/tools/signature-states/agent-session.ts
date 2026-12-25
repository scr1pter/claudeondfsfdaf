// The AgentDashboard board's states for one installed agent (U25B): the session, its model picker, and the opening card
// before and after loading failed. AgentDashboard.ts spreads these into its own tweaks, so the board's other views stay
// in that file.

import type { StatePatch } from "./types"

export const agentSessionViews = {
  agent: {
    scenario: "agent-session",
    route: "session",
    actions: [{ do: "wait", selector: '[data-vxs-agent="edited"]' }],
  },
  opening: {
    scenario: "agent-session",
    route: "session",
    scenarioOptions: { workspace: "loading" },
    actions: [{ do: "wait", selector: '[data-vxs-agent="opening"]' }],
  },
} satisfies Record<string, StatePatch>

export const agentSessionTweaks = {
  picker: {
    true: { actions: [{ do: "click", selector: '[data-action="external-agent-model"]' }] },
  },
  failed: {
    true: {
      scenarioOptions: { workspace: "missing" },
      actions: [{ do: "wait", selector: '[data-vxs-agent="opening"] [role="alert"]' }],
    },
  },
} satisfies Record<string, Record<string, StatePatch>>

/** `picker` belongs to the session and `failed` to the opening card. */
export const agentSessionPairs: Record<string, string>[] = [
  { view: "agent", picker: "true" },
  { view: "opening", failed: "true" },
]
