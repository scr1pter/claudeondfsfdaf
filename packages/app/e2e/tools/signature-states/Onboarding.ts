// Onboarding board states (docs/vector/design/signature/canvas/Onboarding.dc.html): the first run.
//
// The app is shot at the board's window size, 1520 x 900, with the Signature flag on. U14 holds step=welcome, a new
// session with the "Get set up" card over the composer. The dialogs, the launch screen and the error pages belong to
// the units that build them, which add their values here. The board's header has a hairline under it and the Chat
// board's (view=new, the same screen) has none, so the stage is compared below it (`--region 383,45,1137,855`).

import { SIDEBAR_KEY, type BoardStates } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"

const states: BoardStates = {
  board: "Onboarding",
  viewport: { width: 1520, height: 900 },
  defaults: { step: "welcome" },
  base: {
    route: "new-session",
    scenario: "new-session",
    scenarioOptions: { first: true },
    // Signed out: no account and no counts beside the verbs.
    storage: {
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }),
      [SAMPLE_KEY]: JSON.stringify({ live: [] }),
    },
    masks: [],
  },
  tweaks: {
    step: {
      welcome: {
        actions: [
          { do: "wait", selector: '[data-vxs-part="new-dock"] [data-component="prompt-input"]' },
          { do: "click", selector: '[data-vxs-part="new-hero"] h1' },
        ],
      },
    },
  },
}

export default states
