// SessionTools board states (docs/vector/design/signature/canvas/SessionTools.dc.html): the session views no other
// board draws. The app is shot at the board's window size, 1520 x 900, with the Signature flag on.
//
// U34B: view=editor (the board's default) and view=terminal. U34A adds its views, U34C the docks, U35 the overlays:
// each adds its own values to `tweaks` and its own data to signature-scenarios/session-tools.ts or a file that wraps it.
// The default state needs U34B's session-tools.ts; the docks bring their own data (session-docks.ts).

import { cloudHost, liveSample } from "./More"
import { SIDEBAR_KEY, type BoardStates, type StatePatch } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const sample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", oncall: { needs: 1, working: 2, until: "6:00 PM" }, vectorscope: 3 },
  live: liveSample,
  tree: { hosts: [cloudHost] },
})

// U34C. The composer and what stands above it are the gate's part of these two views: the transcript over them is the
// session page's (U13). `docks` is y 425 to 900 of the window, `docks2` y 590 to 900 (--region).
const QUESTION = '[data-vxs-composer="question"]'
const docks: StatePatch = {
  scenario: "session-docks",
  scenarioOptions: { header: true, composer: true, status: "busy", question: true, queue: "waiting" },
  actions: [
    { do: "wait", selector: QUESTION },
    { do: "click", selector: `${QUESTION} [role="radio"]` },
    // The board has no pointer over the dock and no focus ring in it.
    { do: "click", selector: `${QUESTION} [data-slot="title"]` },
    { do: "hover", selector: "[data-vxs-header]" },
  ],
}
const docks2: StatePatch = {
  scenario: "session-docks",
  scenarioOptions: { header: true, budget: true, revert: true, interrupted: true },
  actions: [{ do: "wait", selector: '[data-component="session-interrupted-dock"]' }],
}

const states: BoardStates = {
  board: "SessionTools",
  viewport: { width: 1520, height: 900 },
  defaults: { view: "editor", overlay: "none" },
  base: {
    route: "session",
    scenario: "session-tools",
    scenarioOptions: { started: { ses_warn: 240 } },
    storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }), [SAMPLE_KEY]: sample },
    masks: [],
  },
  tweaks: {
    view: { docks, docks2 },
    overlay: { none: {} },
  },
}

export default states
