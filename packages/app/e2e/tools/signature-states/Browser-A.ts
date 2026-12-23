// Browser A board states (docs/vector/design/signature/canvas/Browser-A.dc.html, props at line 1067): the Browser
// beside the chat (U20). The page itself is the desktop's native view; the scenario stands in for it with the board's
// own drawing (signature-scenarios/browser.ts).
//
// The board draws the chat column at 585, where an open pane starts it at 600, so the states seed that width. "control"
// is reached the way a user reaches it: the run is on, and "Take over" is pressed. The board's `glass` and `accent`
// tweaks belong to the frame and to Settings.

import { SIDEBAR_KEY, type BoardStates } from "./types"

const STEPS_KEY = "vector.signature.browser.steps.v1"

const states: BoardStates = {
  board: "Browser-A",
  viewport: { width: 1520, height: 900 },
  defaults: { state: "driving", steps: "true", tabs: "true" },
  base: {
    route: "session",
    scenario: "browser",
    scenarioOptions: { browser: "driving", tabs: true },
    storage: {
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }),
      "vector.global.dat:layout": JSON.stringify({ session: { width: 585 } }),
    },
    actions: [
      { do: "click", selector: '[data-vxs-tool="panels"]' },
      { do: "click", selector: '[data-vxs-panels-menu] [role="menuitemradio"]:has-text("Browser")' },
      { do: "wait", selector: "#review-panel:not([inert]) [data-vxs-browser]" },
      // Off the row the menu was picked from: the panel's buttons lie under it.
      { do: "hover", selector: '[data-vxs-part="browser-tabs"] > [data-slot="gap"]' },
    ],
    masks: [],
  },
  tweaks: {
    state: {
      driving: { actions: [{ do: "wait", selector: '[data-vxs-browser][data-phase="driving"]' }] },
      empty: {
        scenarioOptions: { browser: "empty" },
        actions: [{ do: "wait", selector: '[data-vxs-browser] [data-slot="card"]' }],
      },
      idle: { scenarioOptions: { browser: "idle" }, actions: [{ do: "wait", selector: '[data-vxs-browser][data-phase="idle"]' }] },
      control: {
        scenarioOptions: { browser: "control" },
        actions: [
          { do: "click", selector: '[data-vxs-part="browser-run"] button:has-text("Take over")' },
          { do: "wait", selector: '[data-vxs-browser][data-phase="control"]' },
          // Off the button that took its place.
          { do: "hover", selector: '[data-vxs-part="browser-tabs"] > [data-slot="gap"]' },
        ],
      },
      waiting: {
        scenarioOptions: { browser: "waiting" },
        actions: [{ do: "wait", selector: '[data-vxs-browser][data-phase="waiting"]' }],
      },
    },
    steps: {
      // The board draws a step's picture as live text, the app as a picture. Two words in them are tall enough for the
      // copy check to read (the title in row 1's picture and in row 6's); these two spots leave them out of it.
      true: {
        masks: [
          { x: 1012, y: 716, width: 10, height: 5, note: "the title drawn in step 1's picture" },
          { x: 1022, y: 895, width: 10, height: 5, note: "the title drawn in step 6's picture" },
          // Vector opens its tab in front, so the app does not say "in a background tab" as the board does.
          { x: 1078, y: 884, width: 410, height: 16, note: "\"Opened in a new tab\", where the board says background" },
        ],
      },
      false: { storage: { [STEPS_KEY]: "closed 220" } },
    },
    tabs: { true: {}, false: { scenarioOptions: { tabs: false } } },
  },
  pairs: [
    { state: "idle", tabs: "false" },
    { state: "idle", steps: "false" },
    { state: "control", steps: "false" },
    { state: "waiting", steps: "false" },
  ],
}

export default states
