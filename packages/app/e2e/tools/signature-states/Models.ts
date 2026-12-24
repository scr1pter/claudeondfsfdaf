// The Models board's states (U24). U24A owns the picker: view=picker and view=search, for each account, on Vector Local,
// and with today's free limit used. The gate runs on the picker's own rectangle (--region); the chat behind it is the
// Chat board's.
//
// The board draws the models it does not name as grey bars. Those rows are real ones here, so each state masks them; the
// rectangles are in window pixels at 1520x900. The board draws the search without the focus; here it has it, so the
// states end with a click on a caption, which takes nothing else with it.
//
// U24B: the training question (view=training), Manage models (view=manage) and what a session sent on Vector Local
// (view=sent, the same picture with local=true). Each is compared on its own rectangle too.

import type { BoardStates, StatePatch } from "./types"

const CHIP = '[data-chip="model"]'
const PICKER = '[data-vxs-picker="popover"]'
const REST = { do: "click", selector: `${PICKER} [data-slot="caption"]` } as const
const MANAGE = '[data-vxs-models="manage"]'
const TRAINING = '[data-vxs-models="training"]'
const SENT = {
  scenarioOptions: { local: true, sent: {} },
  actions: [
    { do: "press", key: "Escape" },
    { do: "click", selector: '[data-action="prompt-local-pill"]' },
    { do: "wait", selector: '[data-vxs-models="sent"] li' },
  ],
} satisfies StatePatch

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
      manage: {
        actions: [
          { do: "click", selector: `${PICKER} [data-option-key="action:manage-models"]` },
          { do: "wait", selector: `${MANAGE} [data-slot="row"]` },
          { do: "click", selector: `${MANAGE} h2` },
        ],
      },
      training: {
        scenarioOptions: { account: "free", accepted: false },
        actions: [
          { do: "press", key: "Escape" },
          { do: "type", selector: '[data-component="prompt-input"]', text: "Tidy the release notes" },
          { do: "press", key: "Enter" },
          { do: "wait", selector: TRAINING },
        ],
      },
      sent: SENT,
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
    local: { true: { scenarioOptions: { local: true, sent: {} } } },
    limit: { true: { scenarioOptions: { limit: true } } },
  },
  pairs: [{ local: "true", view: "sent" }],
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
  {
    problem: "dead",
    role: "button",
    name: "Sign in to Vector",
    state: "account=keys",
    reason:
      "It asks the desktop app to sign in, and a web build has no account bridge. e2e/signature/models.spec.ts has it.",
  },
  ...["Vector Codium", "Free models inside of Vector", "Your API key", "Custom provider", "Vector Local"].map(
    (name) => ({
      problem: "extra",
      role: "switch",
      name: `${name}: show all in the picker`,
      state: "view=manage",
      reason: "Today's dialog has a switch for each provider.",
    }),
  ),
  {
    problem: "extra",
    role: "button",
    name: "Connect a provider…",
    state: "view=manage",
    reason: "Today's dialog has it.",
  },
  {
    problem: "dead",
    role: "button",
    name: "Don't send",
    state: "view=training",
    reason: "Closing the question and keeping the message is its job.",
  },
]

export default states
