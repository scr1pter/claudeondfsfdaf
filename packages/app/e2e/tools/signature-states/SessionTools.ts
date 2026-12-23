// SessionTools board states (docs/vector/design/signature/canvas/SessionTools.dc.html): the session views no other
// board draws. The app is shot at the board's window size, 1520 x 900, with the Signature flag on.
//
// U35: the overlays, in session-overlays.ts. The views (editor, terminal, context and the docks) are U34's.

import { cloudHost, liveSample } from "./More"
import { overlays } from "./session-overlays"
import { SIDEBAR_KEY, type BoardStates } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const sample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", oncall: { needs: 1, working: 2, until: "6:00 PM" }, vectorscope: 3 },
  live: liveSample,
  tree: { hosts: [cloudHost] },
})

const states: BoardStates = {
  board: "SessionTools",
  viewport: { width: 1520, height: 900 },
  defaults: { view: "editor", overlay: "none" },
  base: {
    route: "session",
    scenario: "sidebar",
    scenarioOptions: { header: true, started: { ses_warn: 240 } },
    storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }), [SAMPLE_KEY]: sample },
    masks: [],
  },
  tweaks: {
    overlay: overlays,
  },
}

export default states
