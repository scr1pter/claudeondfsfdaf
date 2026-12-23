// Workflows board states (docs/vector/design/signature/canvas/Workflows.dc.html).
//
// U26A: the coordinated runs drawer (surface=drawer, --region 600,0,920,900) and the agent launcher (surface=launcher;
// the panel's own box: agent 480,136,560,628, together 480,71,560,758, run 480,249,560,402, installed 480,231,560,438).
// The other surfaces add their own values to `tweaks.surface` and their own tweaks.

import { OBJECTIVE } from "../signature-scenarios/workflow-runs"
import { cloudHost, liveSample } from "./More"
import { SIDEBAR_KEY, type Action, type BoardStates, type StatePatch } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const sample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", vectorscope: 3 },
  live: liveSample,
  // With no run the app hides the More row; the sample keeps the way in for the empty drawer.
  more: { runs: { total: 3, running: 1 } },
  tree: { hosts: [cloudHost] },
})

// More, then Coordinated runs. A click on a title leaves no focus ring, no caret and no hovered row.
const openRuns: Action[] = [
  { do: "click", selector: '[data-vxs-part="sidebar-verbs"] [aria-haspopup]' },
  { do: "click", selector: "[data-vector-nav-coordinated-runs]" },
  { do: "wait", selector: '.vxs-runs [data-part="workspace"]' },
  { do: "click", selector: ".vxs-runs h2" },
]
const title: Action = { do: "click", selector: '.vxs-launcher [data-part="title"]' }
const NAME = "#vector-agent-workspace-name"

const launcher: Record<string, StatePatch> = {
  agent: {},
  together: {
    actions: [{ do: "click", selector: '.vxs-launcher [data-part="card"]:last-child' }, title],
  },
  run: {
    actions: [
      { do: "click", selector: ".vxs-launcher [data-strong] > button:last-child" },
      { do: "type", selector: NAME, text: "Menu keyboard pass" },
      { do: "type", selector: ".vxs-launcher textarea", text: OBJECTIVE },
      title,
    ],
  },
  installed: {
    actions: [
      { do: "click", selector: ".vxs-launcher [data-vector-host-locally-tile]" },
      { do: "wait", selector: '.vxs-launcher [data-part="host"][data-on]' },
      title,
    ],
  },
}

const states: BoardStates = {
  board: "Workflows",
  viewport: { width: 1520, height: 900 },
  defaults: {
    surface: "drawer",
    drawer: "running",
    launcher: "agent",
    workflow: "form",
    glass: "50",
    accent: "#9274EC",
  },
  base: {
    route: "session",
    scenario: "workflow-runs",
    storage: {
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }),
      [SAMPLE_KEY]: sample,
    },
    masks: [],
  },
  tweaks: {
    surface: {
      drawer: { actions: openRuns },
      // "New coordinated run" opens the launcher; its other half is one agent.
      launcher: {
        actions: [
          ...openRuns,
          { do: "click", selector: '.vxs-runs header [data-component="vxs-button"]' },
          { do: "click", selector: ".vxs-launcher [data-strong] > button:first-child" },
          { do: "wait", selector: '.vxs-launcher [data-part="cards"]' },
          { do: "type", selector: NAME, text: "Fix focus order" },
          title,
        ],
      },
    },
    drawer: {
      running: {},
      failed: {
        actions: [
          { do: "click", selector: '.vxs-runs [data-part="run"]:last-child' },
          { do: "click", selector: ".vxs-runs h2" },
        ],
      },
      empty: { scenarioOptions: { runs: "none" } },
    },
  },
  pairs: Object.keys(launcher).map((value) => ({ surface: "launcher", launcher: value })),
}

// A launcher state only exists with surface=launcher (`pairs`), so its values are not listed on their own.
Object.defineProperty(states.tweaks, "launcher", { value: launcher })

export default states
