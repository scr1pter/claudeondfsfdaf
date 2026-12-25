// Browser B board states (docs/vector/design/signature/canvas/Browser-B.dc.html, props at line 1188): the Browser's
// full view (U21). The page takes the stage and the chat floats over it in a card.
//
// Each state is reached the way a user reaches it: Browser is opened beside the chat, then "Expand to full view" is
// pressed. The page is the board's own drawing (signature-scenarios/browser-page.ts), as in Browser A's states.

import { SIDEBAR_KEY, type Action, type BoardStates, type Mask } from "./types"

const PHASE = (phase: string): Action => ({ do: "wait", selector: `[data-vxs-browser][data-phase="${phase}"]` })
// What stands inside the card is the session's own transcript, docks and composer, which other units draw: the app has
// a row per call where the board has one group with pictures, and the composer keeps the app's order of tools and its
// effort chip. The card itself, its header, the rows, the page and the step over it are compared.
const CHAT: Mask = { x: 1125, y: 385, width: 378, height: 498, note: "the session's own transcript, docks and composer" }
// The board draws a step's picture as live text, the app as a picture; and Vector opens its tab in front, so the app
// says "Opened in a new tab" where the board says "in a background tab".
const STEPS: Mask[] = [
  { x: 1166, y: 393, width: 58, height: 315, note: "the pictures of the steps" },
  { x: 1232, y: 632, width: 224, height: 24, note: "\"Opened in a new tab\", where the board says background" },
]
// Off the button that was pressed.
const AWAY: Action = { do: "hover", selector: '[data-vxs-part="browser-tabs"] > [data-slot="gap"]' }

const states: BoardStates = {
  board: "Browser-B",
  viewport: { width: 1520, height: 900 },
  defaults: { state: "driving", card: "chat" },
  base: {
    route: "session",
    scenario: "browser",
    scenarioOptions: { browser: "driving", tabs: false, stage: true },
    storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }) },
    actions: [
      { do: "click", selector: '[data-vxs-tool="panels"]' },
      { do: "click", selector: '[data-vxs-panels-menu] [role="menuitemradio"]:has-text("Browser")' },
      { do: "click", selector: '#review-panel:not([inert]) [data-vxs-browser] [data-slot="mode"]' },
      { do: "wait", selector: '[data-vxs-part="card-header"]' },
      AWAY,
    ],
    masks: [],
  },
  tweaks: {
    state: {
      driving: { actions: [PHASE("driving")] },
      control: {
        scenarioOptions: { browser: "control" },
        actions: [
          { do: "click", selector: '[data-vxs-part="browser-run"] button:has-text("Take over")' },
          PHASE("control"),
          AWAY,
        ],
      },
      waiting: { scenarioOptions: { browser: "waiting" }, actions: [PHASE("waiting")] },
      idle: { scenarioOptions: { browser: "idle" }, actions: [PHASE("idle")] },
      empty: {
        scenarioOptions: { browser: "empty" },
        actions: [{ do: "wait", selector: '[data-vxs-browser] [data-slot="card"]' }],
      },
    },
    card: {
      chat: { masks: [CHAT] },
      steps: {
        masks: STEPS,
        actions: [
          { do: "click", selector: '[data-vxs-part="card-header"] button:has-text("Steps")' },
          { do: "wait", selector: '[data-vxs-part="card-steps"]' },
          AWAY,
        ],
      },
      minimized: {
        actions: [
          { do: "click", selector: '[data-vxs-part="card-header"] button[aria-label="Minimize chat"]' },
          { do: "wait", selector: '[data-vxs-part="card-pill"]' },
          AWAY,
        ],
      },
    },
  },
}

export default states
