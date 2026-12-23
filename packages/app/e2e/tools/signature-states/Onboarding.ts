// Onboarding board states (docs/vector/design/signature/canvas/Onboarding.dc.html): the first run.
//
// The app is shot at the board's window size, 1520 x 900, with the Signature flag on. U14 holds step=welcome, a new
// session with the "Get set up" card over the composer. The dialogs belong to the units that build them, which add
// their values here. The board's header has a hairline under it and the Chat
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
      // U30B, the startup screens. They need the desktop's own start, so they are shot on a fixture that has it
      // (e2e/fixtures/signature-startup.tsx says what each word after the ? does). launch and error are the page's own
      // launch screen (features/launch), at a start where the desktop is not ready yet. The app draws launch once more
      // after a server switch; startup.spec.ts holds that one to this one, pixel for pixel.
      launch: {
        route: "/e2e/fixtures/signature-startup.html?hold=1",
        actions: [{ do: "wait", selector: '#vector-launch:is([data-state="veiled"], [data-state="slow"])' }],
        launching: true,
      },
      error: {
        route: "/e2e/fixtures/signature-startup.html?hold=1&fail=1",
        actions: [{ do: "wait", selector: '#vector-launch[data-state="failed"]' }],
        launching: true,
      },
      unreachable: {
        route: "/e2e/fixtures/signature-startup.html",
        scenarioOptions: { offline: true, other: "down" },
        actions: [{ do: "wait", selector: '[data-vxs-startup="unreachable"]' }],
      },
      crash: {
        route: "/e2e/fixtures/signature-startup.html?crash=1",
        actions: [{ do: "wait", selector: '[data-vxs-startup="crash"]' }],
      },
    },
  },
}

export default states
