// Commands board states (docs/vector/design/signature/canvas/Commands.dc.html). U43A checks `menu`, `palette` and
// `cloud`; U43B adds `firstrun`, `running` and `mode`. Both add only their own lines.
//
// The gate for the menu is the stage under the header: --region 383,87,1137,813.

import { cloudHost, liveSample } from "./More"
import { SIDEBAR_KEY, type Action, type BoardStates } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const sample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", oncall: { needs: 1, working: 2, until: "6:00 PM" }, vectorscope: 3 },
  live: liveSample,
  tree: { hosts: [cloudHost] },
})

const EDITOR = '[data-component="prompt-input"]'
// The draft, then the pill in front of it, as a person puts it there. Picking it while it is off opens the question.
const pill: Action[] = [
  { do: "click", selector: EDITOR },
  { do: "type", selector: EDITOR, text: "put the five Codium bugs into a new note in Notes" },
  { do: "press", key: "Home" },
  ...[..."@hands"].map((key): Action => ({ do: "press", key })),
  // Clicked, because Enter may come before the list has filtered and pick another row.
  { do: "click", selector: '[data-computer-row="feature"]' },
]

const states: BoardStates = {
  board: "Commands",
  viewport: { width: 1520, height: 900 },
  defaults: { state: "menu", mode: "screen" },
  base: {
    route: "session",
    scenario: "commands",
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
        // Hands is not set up on this Mac yet, and the plan has a cloud computer.
        scenarioOptions: { hands: {}, engineHands: { available: true }, cloud: {} },
        // The drawn words promise a move that does not exist yet (build/features/commands.md 2 and 9).
        masks: [
          { x: 677, y: 537, width: 560, height: 18, note: "the /cloud row's words wait for U43C" },
          // The owner named the command /computeragent, a longer word than the drawn /computer, which moves its words.
          { x: 621, y: 509, width: 400, height: 18, note: "/computeragent stands where the board draws /computer" },
        ],
      },
      // U23, U43A.4. The same rows in ⌘K: --region 631,96,642,264.
      palette: {
        scenarioOptions: { hands: {}, engineHands: { available: true }, cloud: {} },
        actions: [
          { do: "press", key: "Meta+k" },
          { do: "type", selector: '[data-vxs-screen="palette"] input', text: "use" },
          { do: "wait", selector: '[data-vxs-screen="palette"] [data-kind="command"]' },
        ],
      },
      // U43B. The dialog alone: --region 512,264,496,372.
      firstrun: {
        scenario: "hands",
        actions: [...pill, { do: "wait", selector: '[data-vxs-screen="hands-setup"]:not([aria-busy])' }],
        masks: [
          { x: 630, y: 812, width: 430, height: 30, note: "the draft's pill inside the editor (composer)" },
          { x: 350, y: 578, width: 20, height: 18, note: "the project's count in the tree (sidebar)" },
        ],
      },
      running: {
        scenario: "hands",
        scenarioOptions: { status: "busy", run: "screen" },
        // The Tasks card (U19) is not opened yet, so the chat stands 160 further right than drawn.
        actions: [{ do: "wait", selector: '[data-slot="vxs-hands-thumb"]' }],
      },
    },
    // U43B. Vector set beside the app it works in. The board draws the docked window 1180 wide; a state can't set that
    // size, so the numbers in build/status/u43b.md come from a shot at 1180 x 900.
    mode: {
      alongside: { scenarioOptions: { status: "busy", run: "alongside" } },
    },
  },
}

export default states
