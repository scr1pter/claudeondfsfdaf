// Automations board states (docs/vector/design/signature/canvas/Automations.dc.html, U31B).
//
// The app is shot at the board's window size, 1520 x 900, with the Signature flag on, a stand-in for the desktop
// scheduler and the board's clock (signature-scenarios/automations.ts). The form is filled in and sent as a person
// would do it. The unit's own region is the stage, x 383 to 1520: the sidebar and its Live strip have their own gates.
import { cloudHost, liveSample } from "./More"
import type { Action, BoardStates } from "./types"

const fill: Action[] = [
  { do: "click", selector: '[data-vxs-auto="new"]' },
  {
    do: "type",
    selector: "#vxs-auto-task",
    text: "Review the scope-evidence branch against main with Vectorscope. List anything blocking and open the findings in this session.",
  },
  { do: "type", selector: "#vxs-auto-name", text: "Nightly branch review" },
  { do: "click", selector: '[data-component="vxs-auto-session"]' },
  { do: "click", selector: '[role="menuitemradio"]:has-text("Continue: Warn on review model evidence")' },
  { do: "type", selector: "#vxs-auto-time", text: "2:00 AM" },
]
// A click on plain words takes the focus ring off the last field.
const settle: Action = { do: "click", selector: '[data-vxs-auto="intro"]' }

const states: BoardStates = {
  board: "Automations",
  viewport: { width: 1520, height: 900 },
  defaults: { view: "list", glass: "50", accent: "#9274EC" },
  base: {
    route: "/place/automations",
    scenario: "automations",
    storage: {
      "vector.signature.sample.v1": JSON.stringify({
        account: { name: "You", plan: "Max" },
        verbs: { vectorscope: 3 },
        live: liveSample,
        tree: { hosts: [cloudHost] },
      }),
    },
    actions: [{ do: "wait", selector: '[data-vxs-auto="root"]' }],
  },
  tweaks: {
    view: {
      list: { actions: [{ do: "wait", selector: '[data-automation="nightly"]' }] },
      create: {
        scenarioOptions: { view: "create" },
        actions: [{ do: "wait", selector: '[data-automation="morning"]' }, ...fill, settle],
      },
      created: {
        scenarioOptions: { view: "created" },
        actions: [
          { do: "wait", selector: '[data-automation="morning"]' },
          ...fill,
          { do: "click", selector: '[data-vxs-auto="create"]' },
          { do: "wait", selector: '[data-vxs-auto="pill"]' },
        ],
      },
      empty: {
        scenarioOptions: { view: "empty" },
        actions: [{ do: "wait", selector: '[data-vxs-auto="empty"]' }],
      },
    },
    glass: { "50": {} },
    accent: { "#9274EC": {} },
  },
}

/** Wanted differences for the button check (signature-controls.ts, U57). */
export const controls = ["Once", "Every day", "Weekdays", "Weekly"].map((name) => ({
  problem: "different" as const,
  name,
  state: "view=create",
  reason:
    "The board draws Repeat as radio buttons; the shared segmented control is a named group of pressed buttons, as everywhere in the redesign.",
}))

export default states
