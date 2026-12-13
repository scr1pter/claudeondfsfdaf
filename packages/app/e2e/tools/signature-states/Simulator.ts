// Simulator board states (docs/vector/design/signature/canvas/Simulator.dc.html; tweaks in build/maps/board-frame.md
// 12.2): the frame with a pane open beside the chat.
//
// The app is shot at the board's window size, 1520 x 900, with the Signature flag on. This file holds the state the
// panel host (U15) checks: the frame effects of an open pane (the chat column at 600, the panel's frame and strip,
// the hairline under the header). The iOS Simulator pane itself does not exist yet, so the app opens Context in its
// place: the chip's glyph and label, and with them where the "+" and the close sit, differ until the Simulator unit
// adds its pane and its own states (the device, the session, the docks) here.

import { SIDEBAR_KEY, type BoardStates } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const sample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", oncall: { needs: 1, working: 2, until: "6:00 PM" }, vectorscope: 3 },
  live: [
    { title: "Vectorscope review · PR #2184", state: "running", kind: "scope", ago: 1, age: 41 },
    { title: "Reproduce Windows packaging limit", state: "running", kind: "cloud", ago: 4, age: 40 },
  ],
})

const states: BoardStates = {
  board: "Simulator",
  viewport: { width: 1520, height: 900 },
  defaults: { state: "driving", logs: "false" },
  base: {
    route: "session",
    scenario: "panels",
    // The board's agent is at work (status "Working", Stop).
    scenarioOptions: { status: "busy" },
    // This board draws a fixed 264 px sidebar.
    storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 264 }), [SAMPLE_KEY]: sample },
    // The Panels menu opens the stand-in pane beside the chat.
    actions: [
      { do: "click", selector: '[data-vxs-tool="panels"]' },
      { do: "click", selector: '[data-vxs-panels-menu] [role="menuitemradio"]:has-text("Context")' },
      { do: "wait", selector: '#review-panel:not([inert]) [data-vxs-part="panel-strip"]' },
    ],
    masks: [],
  },
  tweaks: {
    state: { driving: {} },
  },
}

export default states
