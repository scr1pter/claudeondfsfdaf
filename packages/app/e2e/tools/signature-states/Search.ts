// Search board states (docs/vector/design/signature/canvas/Search.dc.html), U23.
//
// The gate is the palette on its scrim: --region 631,96,642,482. The rows are the app's own commands, files and sessions,
// so the words inside the list differ from the board's samples; build/status/u23.md says which.

import { SIDEBAR_KEY, type Action, type BoardStates } from "./types"
import { cloudHost, liveSample } from "./More"

const SAMPLE_KEY = "vector.signature.sample.v1"
const sample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", vectorscope: 3 },
  live: liveSample,
  tree: { hosts: [cloudHost] },
})
const FIELD = '[data-vxs-screen="palette"] input'
const open: Action[] = [
  { do: "press", key: "Meta+k" },
  { do: "wait", selector: FIELD },
]
// The board's three recent files, opened from the palette as a person does. The open one stands first.
const recent = ["ai-review", "model-evidence.ts", "review.render"].flatMap((text): Action[] => [
  ...open,
  { do: "type", selector: FIELD, text },
  { do: "click", selector: '[data-vxs-screen="palette"] [data-kind="file"]' },
])
const states: BoardStates = {
  board: "Search",
  viewport: { width: 1520, height: 900 },
  defaults: { query: "model", scope: "all", glass: "50", accent: "#9274EC" },
  base: {
    route: "session",
    scenario: "search",
    storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }), [SAMPLE_KEY]: sample },
  },
  tweaks: {
    query: {
      model: {
        actions: [
          ...open,
          { do: "type", selector: FIELD, text: "model" },
          { do: "wait", selector: '[data-vxs-screen="palette"] [data-kind="session"]' },
          { do: "wait", selector: '[data-vxs-screen="palette"] [data-kind="file"]' },
        ],
      },
      empty: { actions: [...recent, ...open] },
    },
    scope: {
      all: {},
      files: {
        actions: [
          { do: "press", key: "Meta+p" },
          { do: "wait", selector: '[data-vxs-screen="palette"] [data-kind="file"]' },
        ],
      },
    },
    glass: { "50": {} },
    accent: { "#9274EC": {} },
  },
  pairs: [{ query: "empty", scope: "files" }],
}

export default states
