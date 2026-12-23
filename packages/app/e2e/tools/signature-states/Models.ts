// The Models board's states (U24). U24A owns the picker: view=picker and view=search, for each account, on Vector Local,
// and with today's free limit used. The gate runs on the picker's own rectangle (--region); the chat behind it is the
// Chat board's.
//
// The board draws the models it does not name as grey bars. Those rows are real ones here, so each state masks them; the
// rectangles are in window pixels at 1520x900. The board draws the search without the focus; here it has it, so the
// states end with a click on a caption, which takes nothing else with it.

import type { BoardStates } from "./types"

const CHIP = '[data-chip="model"]'
const PICKER = '[data-vxs-picker="popover"]'
const REST = { do: "click", selector: `${PICKER} [data-slot="caption"]` } as const

const states: BoardStates = {
  board: "Models",
  viewport: { width: 1520, height: 900 },
  defaults: { view: "picker", account: "codium", local: "false", limit: "false" },
  base: {
    route: "session",
    scenario: "model-picker",
    actions: [
      { do: "wait", selector: CHIP },
      { do: "click", selector: CHIP },
      { do: "wait", selector: `${PICKER} [data-slot="row"]` },
      REST,
    ],
  },
  tweaks: {
    view: {
      search: { actions: [{ do: "type", selector: `${PICKER} input`, text: "sonnet" }, REST] },
    },
    account: {
      free: {
        scenarioOptions: { account: "free" },
        masks: [
          {
            x: 1062,
            y: 485,
            width: 304,
            height: 84,
            note: "free models 2 to 4, grey bars on the board; their tags and context sizes go with them",
          },
        ],
      },
      keys: {
        scenarioOptions: { account: "keys" },
        masks: [
          {
            x: 947,
            y: 491,
            width: 294,
            height: 112,
            note: "the key's models 2 to 5, grey bars on the board; their context sizes go with them",
          },
        ],
      },
    },
    local: { true: { scenarioOptions: { local: true } } },
    limit: { true: { scenarioOptions: { limit: true } } },
  },
  // Not a pair of the gate: account=free,limit=true. The limit's notice stands above the free models, so their grey bars
  // are 52 px lower there (y 537), and a pair cannot have a mask of its own.
}

/** Wanted differences for the button check (U57). */
export const controls = [
  {
    problem: "extra",
    role: "button",
    name: "Clear search",
    reason: "Today's picker has it, and nothing today's screen can do may get lost.",
  },
]

export default states
