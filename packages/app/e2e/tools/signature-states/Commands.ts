// Commands board states (docs/vector/design/signature/canvas/Commands.dc.html). U43A checks `menu`, `palette` and
// `cloud`; U43B adds `firstrun`, `running` and `mode`. Both add only their own lines.
//
// The gate for the menu is the stage under the header: --region 383,87,1137,813.

import { cloudHost, liveSample } from "./More"
import { SIDEBAR_KEY, type BoardStates } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const sample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", oncall: { needs: 1, working: 2, until: "6:00 PM" }, vectorscope: 3 },
  live: liveSample,
  tree: { hosts: [cloudHost] },
})

const states: BoardStates = {
  board: "Commands",
  viewport: { width: 1520, height: 900 },
  defaults: { state: "menu", mode: "screen" },
  base: {
    route: "session",
    scenario: "commands",
    // Hands is not set up on this Mac yet, and the plan has a cloud computer.
    scenarioOptions: { hands: {}, engineHands: { available: true }, cloud: {} },
    storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }), [SAMPLE_KEY]: sample },
  },
  tweaks: {
    state: {
      menu: {
        actions: [
          { do: "click", selector: '[data-component="prompt-input"]' },
          { do: "type", selector: '[data-component="prompt-input"]', text: "/" },
          { do: "wait", selector: '[data-vxs-composer="popover"] [role="option"]' },
        ],
        // The drawn words promise a move that does not exist yet (build/features/commands.md 2 and 9).
        masks: [
          { x: 677, y: 537, width: 560, height: 18, note: "the /cloud row's words wait for U43C" },
          // The owner named the command /computeragent, a longer word than the drawn /computer, which moves its words.
          { x: 621, y: 509, width: 400, height: 18, note: "/computeragent stands where the board draws /computer" },
        ],
      },
    },
  },
}

export default states
