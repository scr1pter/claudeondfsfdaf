// Codium board states (docs/vector/design/signature/canvas/Codium.dc.html). U49 holds the `view` values the cloud
// computer has: `watch` (the default here is the board's own) and `control`. U32 adds its own entries (limit, queue,
// morning, jobs and the plan's) beside them.
//
// Three things on the board are samples no service sends, so they are masked: the picture inside the computer's screen
// (with the board's ghost pointer), the step the run is on (the app names the run's title there), and nothing else in
// the pane. The chat's own transcript rows are outside this unit's regions.

import { cloudHost, liveSample } from "./More"
import { SIDEBAR_KEY, type BoardStates } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const sample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", oncall: { needs: 1, working: 2, until: "6:00 PM" }, vectorscope: 3 },
  live: liveSample,
  tree: { hosts: [cloudHost] },
})
const RUN = `hs_${"a".repeat(26)}`
const title = "Reproduce Windows packaging limit"

const states: BoardStates = {
  board: "Codium",
  viewport: { width: 1520, height: 900 },
  defaults: { view: "watch" },
  base: {
    route: "session",
    // The chat rests: the board's line over the bar ("4m · Codium · Using the cloud computer") is the run's own, and
    // while the chat works the chat's line stands there.
    scenario: "cloud",
    storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }), [SAMPLE_KEY]: sample },
    actions: [
      // The pane first: the side panel takes the width of the first pane in it. Then the board's Changes chip beside it.
      { do: "click", selector: '[data-vxs-cloud="bar"] [data-slot="watch"]' },
      { do: "wait", selector: "[data-native-view]" },
      { do: "click", selector: '[data-vxs-tool="changes"]' },
      { do: "wait", selector: '[data-vxs-part="panel-body"][data-pane="review"]' },
      { do: "click", selector: '#review-panel [role="tab"]:has([data-pane="cloud-computer"])' },
      { do: "wait", selector: "[data-native-view]" },
      { do: "wait", selector: '[data-vxs-cloud="bar"] [data-slot="watch"][aria-pressed="true"]' },
      // The board's message box is two lines tall (its placeholder wraps), and the bar stands on the box.
      { do: "click", selector: '[data-component="prompt-input"]' },
      { do: "press", key: "Shift+Enter" },
    ],
    masks: [{ x: 896, y: 315, width: 594, height: 370, note: "the picture inside the computer's screen" }],
  },
  tweaks: {
    view: {
      watch: {
        masks: [{ x: 1096, y: 124, width: 312, height: 26, note: "the run's step: a sample no service sends" }],
      },
      control: {
        scenarioOptions: { runs: [{ id: RUN, state: "takeover", title }] },
      },
    },
  },
}

export default states
