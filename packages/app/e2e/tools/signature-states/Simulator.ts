// Simulator board states (docs/vector/design/signature/canvas/Simulator.dc.html; tweaks in build/maps/board-frame.md
// 12.2): the frame with the iOS Simulator pane beside the chat, in all eight states, and its logs.
//
// The app is shot at the board's window size, 1520 x 900, with the Signature flag on and the fake simulator behind the
// pane (signature-scenarios/simulator.ts). The board's chat column is 481 wide, so the app's is set to that.
//
// The sample app on the phone is a picture in the app and live HTML on the board. Its words are therefore missing from
// the app's copy in the two states that show it, and the exact-copy check lists them; nothing here hides that.
//
// The header (U10B) is checked here on a board that draws the Panels button: the session is the board's own
// (signature-scenarios/simulator.ts: its title, `main`, at work, no changed file and no background task), so row 1's
// title and its four tools sit where the board draws them, with Panels lit and Changes not. The tree (U09) lists the
// same session among the other repositories' and the Cloud computer's.

import { cloudHost, liveSample } from "./More"
import type { SimulatorBoardState } from "../signature-scenarios/simulator-parts"
import { SIDEBAR_KEY, type Action, type BoardStates, type StatePatch } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const sample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", oncall: { needs: 1, working: 2, until: "6:00 PM" }, vectorscope: 3 },
  live: liveSample,
  tree: { hosts: [cloudHost] },
})

const PANE = '#review-panel:not([inert]) [data-vxs-screen="simulator"]'
const ready: Action = { do: "wait", selector: `${PANE} [data-part="caption"]` }

/** The agent uses the simulator, so the pane opens by itself. */
function shown(simulator: SimulatorBoardState): StatePatch {
  return { scenarioOptions: { simulator }, actions: [ready] }
}

/** The person opens it from the Panels menu. */
function opened(simulator: SimulatorBoardState, status: "busy" | "idle" = "busy"): StatePatch {
  return {
    scenarioOptions: { simulator, status },
    actions: [
      { do: "click", selector: '[data-vxs-tool="panels"]' },
      { do: "click", selector: '[data-vxs-panels-menu] [role="menuitemradio"]:has-text("iOS Simulator")' },
      ready,
    ],
  }
}

const states: BoardStates = {
  board: "Simulator",
  viewport: { width: 1520, height: 900 },
  defaults: { state: "driving", logs: "false" },
  base: {
    route: "session",
    // The tree's data (signature-scenarios/sidebar.ts) around the board's own session (simulator.ts).
    scenario: "sidebar",
    scenarioOptions: { status: "busy", panels: true, open: "sim" },
    storage: {
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }),
      [SAMPLE_KEY]: sample,
      "vector.global.dat:layout": JSON.stringify({ session: { width: 481 } }),
    },
    masks: [],
  },
  tweaks: {
    state: {
      driving: shown("driving"),
      control: shown("control"),
      permission: opened("permission"),
      building: shown("building"),
      idle: opened("idle"),
      failed: opened("failed", "idle"),
      off: opened("off"),
      noapp: opened("noapp"),
    },
    logs: {
      false: {},
      // The open drawer leaves the device 487 px: the pane draws it at 0.752.
      true: { scenarioOptions: { scale: 0.752 }, actions: [{ do: "click", selector: `${PANE} [aria-expanded="false"]:has-text("Logs")` }] },
    },
  },
  pairs: [{ state: "failed", logs: "true" }],
}

export default states
