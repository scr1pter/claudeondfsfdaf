// Plan board states (docs/vector/design/signature/canvas/Plan.dc.html; tweaks in build/maps/board-index.md): the Plan
// pane beside the chat, in the six states of a plan and in edit mode.
//
// The app is shot at the board's window size, 1520 x 900, with the Signature flag on. The conversation is
// signature-scenarios/plan.ts: the state is worked out by the app from the stored messages. The pane opens through the
// header's Panels menu, after Changes, which the board's strip shows beside it in every state but `empty`.

import { cloudHost, liveSample } from "./More"
import type { WantedControl } from "../signature-controls"
import { SIDEBAR_KEY, type Action, type BoardStates } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const sample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", oncall: { needs: 1, working: 2, until: "6:00 PM" }, vectorscope: 3 },
  live: liveSample,
  tree: { hosts: [cloudHost] },
})
// The board's chat column is 481 wide (383 to 864): the width a person drags it to.
const LAYOUT_KEY = "vector.global.dat:layout"
const layout = JSON.stringify({ session: { width: 481 } })

const pick = (label: string): Action[] => [
  { do: "click", selector: '[data-vxs-tool="panels"]' },
  { do: "click", selector: `[data-vxs-panels-menu] [role="menuitemradio"]:has-text("${label}")` },
]
// The pick hands the focus back to the Panels button; a click on the pane's title takes the ring away.
const openPlan: Action[] = [
  ...pick("Plan"),
  { do: "wait", selector: '#review-panel:not([inert]) [data-vxs-screen="plan"] [data-part="body"] > *' },
  { do: "click", selector: '[data-vxs-screen="plan"] [data-part="toolbar"] [data-slot="title"]' },
]
const beside: Action[] = [
  ...pick("Changes"),
  { do: "wait", selector: '#review-panel:not([inert]) [data-vxs-part="panel-strip"]' },
  ...openPlan,
]
const state = (value: string, actions = beside) => ({ scenarioOptions: { state: value }, actions })

const states: BoardStates = {
  board: "Plan",
  viewport: { width: 1520, height: 900 },
  defaults: { state: "ready", edit: "false" },
  base: {
    route: "session",
    scenario: "plan",
    scenarioOptions: { modes: true },
    storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }), [SAMPLE_KEY]: sample, [LAYOUT_KEY]: layout },
    masks: [],
  },
  tweaks: {
    state: {
      ready: state("ready"),
      drafting: state("drafting"),
      running: state("running"),
      done: state("done"),
      stopped: state("stopped"),
      empty: state("empty", openPlan),
    },
    edit: {
      false: {},
      true: {
        actions: [
          { do: "click", selector: '[data-plan-action="edit"]' },
          { do: "wait", selector: '[data-vxs-screen="plan"] [data-editing]' },
        ],
      },
    },
  },
}

/** What differs from the board on purpose. Each is tested in e2e/signature/plan.spec.ts or plan-edit.spec.ts. */
export const controls: WantedControl[] = [
  ...["Open plan file", "Copy as Markdown", "Open in editor"].map((name) => ({
    problem: "different" as const,
    name,
    state: "state=drafting",
    reason: "Off until the plan is written: there is no file and nothing to copy yet.",
  })),
  {
    problem: "different",
    role: "menuitem",
    name: "Earlier versions",
    reason: "Off while the plan has only one version; with an earlier one it lists them.",
  },
  ...[1, 2, 3, 4, 5, 6].flatMap((step) =>
    (["extra", "dead"] as const).map((problem) => ({
      problem,
      role: "button",
      name: `Move step ${step}`,
      reason: "The board's handle is only drawn. This one is dragged or moved with the arrow keys, so a click does nothing.",
    })),
  ),
  {
    problem: "dead",
    role: "button",
    name: "Open plan",
    reason: "It opens the pane, which is open already in this state.",
  },
]

export default states
