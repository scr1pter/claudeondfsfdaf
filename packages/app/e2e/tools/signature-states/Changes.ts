// Changes board states (docs/vector/design/signature/canvas/Changes.dc.html): the Changes side panel beside the chat.
//
// The app is shot at the board's window size, 1520 x 900, with the Signature flag on. `view` is what the panel shows
// (the list, a row expanded, the reader, nothing to show) and `mode` which changes it lists (U18); the panel host's
// frame and strip (U15) show in every state.

import { SIDEBAR_KEY, type Action, type BoardStates } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const sample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", vectorscope: 3 },
  live: [
    { title: "Vectorscope review · PR #2184", state: "running", kind: "scope", ago: 1, age: 41 },
    { title: "Reproduce Windows packaging limit", state: "running", kind: "cloud", ago: 4, age: 40 },
  ],
})

const row = (name: string) => `[data-slot="session-review-v2-file-row"]:has-text("${name}")`
const SNIPPET = '[data-slot="session-review-v2-snippet"]'
// Expand the row, open its reader, go Back (the row stays expanded) and close it again.
const READ_LAST: Action[] = [
  { do: "click", selector: row("pull-requests.tsx") },
  { do: "click", selector: SNIPPET },
  { do: "click", selector: '[data-slot="session-review-v2-back"]' },
  { do: "click", selector: row("pull-requests.tsx") },
]
// Leaves the pointer off the panel, so no row is drawn hovered.
const PARK: Action = { do: "hover", selector: '[data-vxs-tool="changes"]' }

const states: BoardStates = {
  board: "Changes",
  viewport: { width: 1520, height: 900 },
  defaults: { view: "list", mode: "git", glass: "50", accent: "#9274EC" },
  base: {
    route: "session",
    // The header sample plus the board's six changed files, their patches and its comment
    // (signature-scenarios/changes.ts).
    scenario: "changes",
    scenarioOptions: { chat: true },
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
    view: {
      // The board marks pull-requests.tsx as the file read last: open its reader and come back, as a person would.
      list: { actions: [...READ_LAST, PARK] },
      expanded: {
        actions: [
          ...READ_LAST,
          { do: "click", selector: row("pull-requests.tsx") },
          // The board draws the snippet under the pointer, which is when "Open diff" shows.
          { do: "hover", selector: SNIPPET },
        ],
      },
      // A row opens on its snippet; the snippet opens the reader.
      reader: {
        actions: [
          { do: "click", selector: row("ai-review.ts") },
          { do: "click", selector: SNIPPET },
          { do: "wait", selector: '[data-slot="session-review-v2-diff-card"]' },
        ],
        // Only the words the two comparisons mark: the board's were set by hand, the app's come from the real diff.
        // The words under these are read line by line in e2e/signature/changes-reader.spec.ts.
        masks: [
          { x: 1272, y: 197, width: 174, height: 14, note: "word highlight, removed line 143" },
          { x: 1214, y: 217, width: 66, height: 14, note: "word highlight, !verified" },
          { x: 1141, y: 351, width: 37, height: 14, note: "word highlight, stale" },
          { x: 1387, y: 559, width: 59, height: 14, note: "word highlight, removed verified" },
          { x: 1387, y: 599, width: 110, height: 14, note: "word highlight, evidence === \"c" },
          { x: 1076, y: 619, width: 52, height: 14, note: "word highlight, hecked\"" },
        ],
      },
      empty: { scenarioOptions: { empty: true } },
    },
    mode: {
      git: {},
      branch: {
        actions: [
          { do: "click", selector: ".session-review-v2-mode" },
          { do: "click", selector: '[role="option"]:has-text("Branch changes")' },
        ],
      },
      turn: {
        actions: [
          { do: "click", selector: ".session-review-v2-mode" },
          { do: "click", selector: '[role="option"]:has-text("Last turn changes")' },
        ],
      },
    },
  },
}

export default states
