// Vectorscope-Review board states (docs/vector/design/signature/canvas/Vectorscope-Review.dc.html): one review run
// (U28), pull request #2184 opened from the list with its two kept runs, at the board's window size, 1520 x 901.

import home from "./Vectorscope-Home"
import type { BoardStates } from "./types"

const part = (name: string) => `[data-vxs-part="${name}"]`
const open = [
  { do: "wait" as const, selector: part("vs-automatic-row") },
  { do: "click" as const, selector: `${part("vs-pull-row")}:has-text("#2184")` },
  { do: "wait" as const, selector: part("vr-filters") },
  { do: "click" as const, selector: `${part("vs-check")}[data-failed] button` },
  { do: "wait" as const, selector: part("vs-check-copy") },
]
/** The board is drawn with no pointer on it. The page's title does not answer to one. */
const away = { do: "hover" as const, selector: `${part("vr-head")} h2` }
/** Back to the top of the page after a click further down it. */
const top = [
  { do: "click" as const, selector: `${part("vr-head")} h2` },
  { do: "press" as const, key: "Home" },
]
const severity = (name: string) => ({
  actions: [{ do: "click" as const, selector: `${part("vr-filters")} [data-slot="item"][data-severity="${name}"]` }],
})
const evidence = (name: string) => ({
  actions: [{ do: "click" as const, selector: `${part("vr-evidence-chip")}:has([data-evidence="${name}"])` }],
})

const states: BoardStates = {
  board: "Vectorscope-Review",
  // The board's window grows by the line under its header strip.
  viewport: { width: 1520, height: 901 },
  defaults: { state: "done", filter: "all", evidence: "any", peek: "true", menu: "none", glass: "50", accent: "#9274EC" },
  base: { ...home.base, scenarioOptions: { review: true }, actions: open },
  tweaks: {
    state: {
      done: {},
      running: {
        scenarioOptions: {
          holdCheck: true,
          reports: [
            {
              summary: "Two findings.",
              findings: ["blocking", "concern"].map((name) => ({
                title: `A ${name} finding`,
                severity: name,
                line: 2,
                path: "packages/engine/src/cli/cmd/review.render.ts",
              })),
            },
          ],
        },
        actions: [
          { do: "click", selector: `${part("vr-bar")} ${part("vr-again")}` },
          { do: "wait", selector: `${part("vr-running")}:has-text("Double-checking")` },
          away,
        ],
      },
      posted: {
        actions: [
          { do: "click", selector: part("vr-comment") },
          { do: "wait", selector: part("vr-posted") },
          ...top,
        ],
      },
    },
    filter: { all: {}, blocking: severity("blocking"), concerns: severity("concern"), nits: severity("nit") },
    evidence: { any: {}, checked: evidence("checked"), missing: evidence("missing"), stale: evidence("stale") },
    peek: { true: {}, false: { actions: [{ do: "click", selector: `button${part("vr-location")}[aria-expanded="true"]` }, away] } },
    menu: {
      none: {},
      dismiss: {
        actions: [
          { do: "click", selector: `${part("vr-section")}[data-severity="concern"] ${part("vr-dismiss")}` },
          { do: "wait", selector: part("vr-dismiss-menu") },
          // The board's page stays at its top, with the menu below what shows.
          away,
        ],
      },
      runs: {
        actions: [
          { do: "click", selector: part("vr-runs") },
          { do: "wait", selector: part("vr-runs-menu") },
        ],
      },
    },
  },
}

export default states
