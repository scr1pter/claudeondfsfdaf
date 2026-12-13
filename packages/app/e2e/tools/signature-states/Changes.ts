// Changes board states (docs/vector/design/signature/canvas/Changes.dc.html): the Changes side panel beside the chat.
//
// The app is shot at the board's window size, 1520 x 900, with the Signature flag on. This file holds the states of
// the panel host (U15): the frame, the strip and the widths with the panel open on its list. The panel's contents
// (the reader, the expanded rows, the empty state, the modes) belong to the Changes unit, which adds its values here.

import { SIDEBAR_KEY, type BoardStates } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const sample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", vectorscope: 3 },
  live: [
    { title: "Vectorscope review · PR #2184", state: "running", kind: "scope", ago: 1, age: 41 },
    { title: "Reproduce Windows packaging limit", state: "running", kind: "cloud", ago: 4, age: 40 },
  ],
})

const states: BoardStates = {
  board: "Changes",
  viewport: { width: 1520, height: 900 },
  defaults: { view: "list", mode: "git", glass: "50", accent: "#9274EC" },
  base: {
    route: "session",
    // The header sample plus the six changed files the strip's badge counts (signature-scenarios/panels.ts).
    scenario: "panels",
    // The board draws its sidebar as wide as its Live rows (as Chat does); signature-run seeds the width it measures.
    storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }), [SAMPLE_KEY]: sample },
    // The header's Changes button opens the panel on its list.
    actions: [
      { do: "click", selector: '[data-vxs-tool="changes"]' },
      { do: "wait", selector: "#review-panel:not([inert])" },
    ],
    masks: [],
  },
  tweaks: {
    view: { list: {} },
  },
}

export default states
