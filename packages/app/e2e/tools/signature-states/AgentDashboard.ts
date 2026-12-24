// Agent Dashboard board states (docs/vector/design/signature/canvas/AgentDashboard.dc.html). U25A: the board, the list,
// the empty state, a review that waits, the conflict and the messages. U25B's one agent (view=agent and opening, picker
// and failed) is in agent-session.ts.
//
// The dashboard opens from the sidebar's More menu, as a person opens it. Region of the stage: 384,0,1136,900.

import { agentSessionPairs, agentSessionTweaks, agentSessionViews } from "./agent-session"
import { cloudHost, liveSample } from "./More"
import { SIDEBAR_KEY, type Action, type BoardStates } from "./types"

const sample = (cloud: boolean) => ({
  storage: {
    "vector.signature.sample.v1": JSON.stringify({
      account: { name: "You", plan: "Max" },
      verbs: { automations: "2:00", oncall: { needs: 1, working: 2, until: "6:00 PM" }, vectorscope: 3 },
      live: liveSample,
      tree: { hosts: [cloudHost] },
      ...(cloud
        ? {
            agents: {
              cloud: [
                {
                  title: "Reproduce Windows packaging limit",
                  activity: "Running the packaging dry run",
                  progress: 25,
                  age: 4,
                },
              ],
            },
          }
        : {}),
    }),
  },
})

const open: Action[] = [
  { do: "click", selector: '[data-vxs-part="sidebar-verbs"] [aria-haspopup]' },
  { do: "wait", selector: '[data-vxs-sidebar-menu="more"]' },
  { do: "click", selector: '[data-tour="nav-agent-dashboard"]' },
  { do: "wait", selector: '[data-vxs-place="agent-dashboard"] [data-vxs="route-header"]' },
  // The pointer rests where the menu's row was: move it to a part of the page that draws no hover.
  { do: "hover", selector: '[data-vxs-place="agent-dashboard"] [data-vxs="route-header"] h1' },
]

const states: BoardStates = {
  board: "AgentDashboard",
  viewport: { width: 1520, height: 900 },
  defaults: { view: "board", card: "none", conflict: "true", messages: "true", picker: "false", failed: "false" },
  base: {
    route: "session",
    scenario: "agent-dashboard",
    storage: {
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }),
      ...sample(true).storage,
    },
  },
  tweaks: {
    view: {
      board: { actions: [...open, { do: "wait", selector: '[data-agent="pw_swarm2"]' }] },
      list: {
        actions: [
          ...open,
          { do: "click", selector: '[data-vxs-agents="root"] [data-component="vxs-segmented"] [title="List"]' },
          { do: "wait", selector: '[data-vxs-agents="row"][data-agent="pw_swarm2"]' },
        ],
      },
      empty: {
        ...sample(false),
        scenarioOptions: { empty: true },
        actions: [...open, { do: "wait", selector: '[data-vxs-agents="empty"]' }],
      },
      ...agentSessionViews,
    },
    card: {
      review: {
        scenarioOptions: { review: "ask" },
        actions: [{ do: "wait", selector: '[data-vxs-agents="review"] [role="group"]' }],
      },
    },
    conflict: { false: { scenarioOptions: { conflict: false } } },
    messages: { false: { scenarioOptions: { messages: false } } },
    ...agentSessionTweaks,
  },
  // The board reads both only in the agent's own view.
  dependent: ["picker", "failed"],
  pairs: agentSessionPairs,
}

export default states
