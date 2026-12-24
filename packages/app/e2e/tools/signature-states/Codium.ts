// Codium board states (docs/vector/design/signature/canvas/Codium.dc.html). U49 holds the `view` values the cloud
// computer has: `watch` (the default here is the board's own) and `control`. U32 holds the other four: `morning` and
// `jobs` over the same chat with its pane closed, `alert` and `limit` over the Warn session.
//
// Three things on the board are samples no service sends, so they are masked: the picture inside the computer's screen
// (with the board's ghost pointer), the step the run is on (the app names the run's title there), and a chat row that
// lies behind the form. The chat's own transcript rows are outside this unit's regions.

import { cloudHost, liveSample } from "./More"
import { USED_UP } from "../signature-scenarios/codium"
import { SIDEBAR_KEY, type BoardStates, type StatePatch } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const sample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", oncall: { needs: 1, working: 2, until: "6:00 PM" }, vectorscope: 3 },
  live: liveSample,
  tree: { hosts: [cloudHost] },
})
const RUN = `hs_${"a".repeat(26)}`
const title = "Reproduce Windows packaging limit"

/** The screen beside the chat, for `watch` and `control`. */
const pane = {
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
} satisfies StatePatch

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
  },
  tweaks: {
    view: {
      watch: {
        actions: pane.actions,
        masks: [
          ...pane.masks,
          { x: 1096, y: 124, width: 312, height: 26, note: "the run's step: a sample no service sends" },
        ],
      },
      control: {
        ...pane,
        scenarioOptions: { runs: [{ id: RUN, state: "takeover", title }] },
      },
      // The form as a person fills it in: from "Run on my cloud computer", with the board's sample job.
      morning: {
        scenario: "codium",
        actions: [
          { do: "click", selector: '[data-action="prompt-host"]' },
          { do: "click", selector: '[data-vxs-chips="host"] [role="menuitem"]' },
          { do: "click", selector: '[data-component="hosted-start"] [role="tab"]:nth-child(2)' },
          {
            do: "type",
            selector: '[data-vxs-codium="morning"] [data-slot="what"]',
            text: "Upgrade the site’s framework on vectordev.ai and open a draft pull request.",
          },
          {
            do: "type",
            selector: '[data-vxs-codium="morning"] [data-slot="criteria"]',
            text: "The site builds\nEvery page test passes\nThe home page looks the same",
          },
          { do: "type", selector: '[data-vxs-codium="morning"] input[type="time"]', text: "06:00" },
          // The board draws no field in focus.
          { do: "click", selector: '[data-vxs-codium="morning"] [data-part="title"]' },
        ],
        // The gate reads words that lie behind the form too. The form itself is empty here.
        masks: [{ x: 655, y: 212, width: 135, height: 12, note: "a chat row of the board's, hidden behind the form" }],
      },
      jobs: {
        scenario: "codium",
        actions: [
          { do: "click", selector: '[data-vxs-cloud="bars"] [data-slot="jobs"]' },
          { do: "wait", selector: '[data-vxs-codium="jobs"] [data-state="reported"]' },
          { do: "click", selector: '[data-vxs-codium="jobs"] [data-part="title"]' },
        ],
      },
      // The alert goes off as the plan is read: at once by opening Settings, Usage. The toast stays as Settings closes.
      alert: {
        scenario: "codium",
        scenarioOptions: { chat: true, plan: { left: 0.2 } },
        settings: { codium: { alert80: true } },
        actions: [
          { do: "click", selector: '[data-action="prompt-codium-ring"]' },
          { do: "wait", selector: '[data-vxs-codium="mark"]' },
          { do: "press", key: "Escape" },
          { do: "wait", selector: 'body:not(:has([role="dialog"]))' },
          // The keyboard goes back to the ring, whose tooltip shows then.
          { do: "click", selector: '[data-component="prompt-input"]' },
        ],
      },
      limit: {
        scenario: "codium",
        scenarioOptions: { chat: true, plan: { left: 0 }, refused: USED_UP },
        actions: [{ do: "wait", selector: '[data-vxs-codium="limit"]' }],
      },
    },
  },
}

/** What the button check (signature-controls.ts) finds different, on purpose. */
export const controls = [
  {
    problem: "different" as const,
    role: "button",
    name: "Choose another model",
    state: "view=limit",
    reason: "It opens the message box's own model menu, so it cannot say whether that is open.",
  },
  {
    problem: "extra" as const,
    name: "You’ve used 80% of this month’s Codium usage",
    state: "view=alert",
    reason: "The toast itself, which listens for a swipe that puts it away.",
  },
]

export default states
