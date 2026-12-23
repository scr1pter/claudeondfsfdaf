// Workflows board states (docs/vector/design/signature/canvas/Workflows.dc.html). One block per surface, so each unit
// adds its own: `review` and `merge` are U26C's; drawer and launcher U26A's; workflow and race U26B's.
//
// Compare a surface alone with --region: the review sheet is 620,0,900,900; the selective review 280,142,960,616. What
// lies behind them, dimmed, belongs to other units.

import { SWARM_AGENT } from "../signature-scenarios/workflow-review"
import { SIDEBAR_KEY, type Action, type BoardStates, type StatePatch } from "./types"

/** The board opens with the first and the last file approved, and the first in front. */
const approve: Action[] = [
  { do: "click", selector: ".vxs-rv-approve" },
  { do: "click", selector: '.vxs-rv-file:has-text("menu.test.ts")' },
  { do: "click", selector: ".vxs-rv-approve" },
  { do: "click", selector: '.vxs-rv-file:has-text("menu.tsx")' },
]
/** Opens the review as a person does today: More, Coordinated runs, an agent's "Review & merge". */
export const openReview: Action[] = [
  { do: "click", selector: '[data-vxs-part="sidebar-verbs"] button:has-text("More")' },
  { do: "click", selector: '[role="menuitem"]:has-text("Coordinated runs")' },
  { do: "hover", selector: 'button:has-text("Swarm worker 2"):has-text("3 files")' },
  { do: "click", selector: 'button:text-matches("^\\\\s*Review (&|and) merge")' },
  { do: "wait", selector: '[data-vxs-review="sheet"] .vxs-rv-result' },
]

const review: StatePatch = {
  scenario: "workflow-review",
  actions: [
    ...openReview,
    ...approve,
    // The sheet scrolled down to reach the files; the board shows its top.
    { do: "click", selector: '.vxs-rv-result[aria-current="true"]' },
    { do: "press", key: "Home" },
    { do: "click", selector: ".vxs-rv-title" },
  ],
}
const merge: StatePatch = {
  scenario: "workflow-review",
  scenarioOptions: { open: { workspace: SWARM_AGENT } },
  actions: [
    { do: "wait", selector: '[data-vxs-review="dialog"] .vxs-rv-file' },
    ...approve,
    { do: "click", selector: ".vxs-rv-dialog-name" },
  ],
}

const states: BoardStates = {
  board: "Workflows",
  viewport: { width: 1520, height: 900 },
  defaults: { surface: "drawer", drawer: "running", launcher: "agent", workflow: "form" },
  base: {
    route: "session",
    storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }) },
  },
  tweaks: {
    surface: { review, merge },
  },
}

export default states
