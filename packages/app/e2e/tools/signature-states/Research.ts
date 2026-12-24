// Research board states (docs/vector/design/signature/canvas/Research.dc.html, U33): the plan above the message box,
// the run with the Sources pane beside the chat, and the finished report.
//
// The app is shot at the board's window size, 1520 x 900. `running` opens Sources from the same event a citation sends.
// The picture of a research browser is the page it is on, never the app's own drawing, so its inside is not compared.

import { cloudHost, liveSample } from "./More"
import { SIDEBAR_KEY, type BoardStates } from "./types"

const states: BoardStates = {
  board: "Research",
  viewport: { width: 1520, height: 900 },
  defaults: { view: "running" },
  base: {
    route: "session",
    scenario: "research",
    storage: {
      // The board's chat is 481 px wide beside a pane; the app starts at 600.
      "vector.global.dat:layout": JSON.stringify({ session: { width: 481 } }),
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }),
      "vector.signature.sample.v1": JSON.stringify({
        account: { name: "You", plan: "Max" },
        verbs: { automations: "2:00", oncall: { needs: 1, working: 2, until: "6:00 PM" }, vectorscope: 3 },
        live: liveSample,
        tree: { hosts: [cloudHost] },
      }),
    },
  },
  tweaks: {
    view: {
      plan: {
        scenarioOptions: { phase: "plan" },
        actions: [{ do: "wait", selector: '[data-vxs-research="plan"]' }],
      },
      running: {
        scenarioOptions: { phase: "running" },
        actions: [
          { do: "click", selector: '[data-vxs-tool="panels"]' },
          { do: "click", selector: '[data-vxs-panels-menu] [role="menuitemradio"]:has-text("Sources")' },
          { do: "wait", selector: '[data-vxs-research="sources"] [data-slot="entry"]' },
        ],
        masks: [{ x: 878, y: 192, width: 629, height: 278, note: "the page in a research browser" }],
      },
      report: {
        scenarioOptions: { phase: "report" },
        actions: [
          // The board's strip has the run's Sources beside Artifacts.
          { do: "click", selector: '[data-vxs-tool="panels"]' },
          { do: "click", selector: '[data-vxs-panels-menu] [role="menuitemradio"]:has-text("Sources")' },
          { do: "wait", selector: '[data-vxs-research="sources"] [data-slot="entry"]' },
          { do: "click", selector: '[data-vxs-research="report-card"] button:has-text("Open")' },
          { do: "wait", selector: '[data-vxs-screen="artifacts"] [data-vxs-research="article"]' },
          // Off the button in the chat, where the click left the pointer.
          { do: "hover", selector: '[data-vxs-part="panel-strip-rest"]' },
        ],
      },
    },
  },
}

/** Wanted differences for the button check (signature-controls.ts, U57). */
export const controls = [
  {
    problem: "dead" as const,
    role: "button",
    name: "Open the report",
    reason: "It brings the report to the front of the Sources pane; while the report is already open nothing moves.",
  },
]

export default states
