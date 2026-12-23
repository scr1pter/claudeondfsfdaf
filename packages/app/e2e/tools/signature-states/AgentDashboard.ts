// AgentDashboard board states (docs/vector/design/signature/canvas/AgentDashboard.dc.html). The installed agent's
// session and its opening card are in agent-session.ts (U25B); the dashboard's own views belong to U25A.

import { agentSessionPairs, agentSessionTweaks, agentSessionViews } from "./agent-session"
import { cloudHost, liveSample } from "./More"
import { SIDEBAR_KEY, type BoardStates } from "./types"

const states: BoardStates = {
  board: "AgentDashboard",
  viewport: { width: 1520, height: 900 },
  defaults: { view: "board", card: "none", conflict: "true", messages: "true", picker: "false", failed: "false" },
  base: {
    storage: {
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }),
      "vector.signature.sample.v1": JSON.stringify({
        account: { name: "You", plan: "Max" },
        verbs: { automations: "2:00", oncall: { needs: 1, working: 2, until: "6:00 PM" }, vectorscope: 3 },
        live: liveSample,
        tree: { hosts: [cloudHost] },
      }),
    },
  },
  tweaks: { view: agentSessionViews, ...agentSessionTweaks },
  pairs: agentSessionPairs,
}

export default states
