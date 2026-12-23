// Artifacts board states (docs/vector/design/signature/canvas/Artifacts.dc.html): the Artifacts pane beside the chat.
//
// The app is shot at the board's window size, 1520 x 900, with the Signature flag on, on the board's own project and
// sessions (signature-scenarios/artifacts.ts). That scenario stops the clock at 12:00, two hours after base.ts's.
//
// The pane keeps the person's own names and removals in the browser, so they are seeded here (RENAMES and HIDDEN say
// why each is needed). The chat column's width is seeded too: the boards draw it 481 px wide with this pane open, and
// the app opens every pane beside a 600 px chat until U07B gives each its opening width.

import { cloudHost, liveSample } from "./More"
import { ARTIFACTS_KEY, HIDDEN, RENAMES } from "../signature-scenarios/artifacts"
import { SIDEBAR_KEY, type Action, type BoardStates, type Mask } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const sample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", vectorscope: 3 },
  live: liveSample,
  tree: { hosts: [cloudHost] },
})
const store = JSON.stringify({ titles: RENAMES, hidden: HIDDEN, scope: "project", type: "all" })

const openPane = (label: string): Action[] => [
  { do: "click", selector: '[data-vxs-tool="panels"]' },
  { do: "click", selector: `[data-vxs-panels-menu] [role="menuitemradio"]:has-text("${label}")` },
]

// Off the pane, where the last click left the pointer on a row or a group's head.
const PARK: Action = { do: "hover", selector: '[data-vxs-part="panel-strip-rest"]' }
const PANE = '[data-vxs-screen="artifacts"]'

// The board draws a 48 x 30 sketch of each picture; the app shows the real picture, fitted into that size.
// Only the inside of the 1 px frame is left out, at the board's own row positions for each scope. In preview and empty
// the project's four lie on plain ground: beside the phone and beside the text.
const thumbs = (rows: number[]): Mask[] =>
  rows.map((y) => ({
    x: 882,
    y,
    width: 46,
    height: 28,
    note: "a list thumb's picture: the board draws a sketch of the page, the app the real screenshot",
  }))
// The whole second line, as a text is compared as one piece. It is as wide as the app's file name, the longer of the two.
const detail = (y: number, says: string): Mask => ({
  x: 938,
  y,
  width: 184,
  height: 14,
  note: `"${says}" has no source in the app, which shows the file name`,
})

// The board writes the previewed page out as text; in the app it is a picture, which the copy check cannot read. A text
// is left out when its centre lies in a mask, so 2 x 2 px on each centre drop the words from the copy check and leave
// the picture itself compared. The check empties each word as it goes and the words below move up, so these are the
// centres at that moment, not the drawn ones.
const pictured = [
  [1036, 175],
  [1100, 237],
  [1134, 239],
  [1047, 277],
  [1191, 339],
  [1044, 411],
  [1191, 473],
  [1047, 545],
  [1078, 544],
  [1191, 627],
  [1049, 699],
  [1191, 761],
].map(
  ([x, y]): Mask => ({
    x: x!,
    y: y!,
    width: 2,
    height: 2,
    note: "a word inside the previewed screenshot: text on the board, part of a picture in the app",
  }),
)

const states: BoardStates = {
  board: "Artifacts",
  viewport: { width: 1520, height: 900 },
  defaults: { view: "list", scope: "project" },
  base: {
    route: "session",
    scenario: "artifacts",
    storage: {
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }),
      "vector.global.dat:layout": JSON.stringify({ session: { width: 481 } }),
      [SAMPLE_KEY]: sample,
      [ARTIFACTS_KEY]: store,
    },
    // The strip lists panes in the order they were opened, and the board has a Browser chip before Artifacts.
    actions: [
      ...openPane("Browser"),
      // The Browser pane draws its own rows in the strip's place, so the strip is back only with Artifacts.
      { do: "wait", selector: "#review-panel:not([inert]) [data-vxs-browser]" },
      ...openPane("Artifacts"),
      { do: "wait", selector: PANE },
    ],
  },
  tweaks: {
    view: {
      list: {
        actions: [{ do: "wait", selector: `${PANE} [aria-label^="Report: What people ask about Codium"]` }, PARK],
        // The diagram's row in This project and in This session (which leaves the other scope's place empty), and the
        // notes' row.
        masks: [detail(339, "3 widths"), detail(307, "3 widths"), detail(475, "4 findings")],
      },
      preview: {
        actions: [
          { do: "click", selector: `${PANE} [aria-label^="Page: Plan cards, phone layout"]` },
          { do: "wait", selector: `${PANE} [aria-label="Back to Artifacts"]` },
          PARK,
        ],
        masks: pictured,
      },
      empty: {
        scenarioOptions: { empty: true },
        actions: [{ do: "wait", selector: `${PANE} >> text=Nothing to look at yet` }],
      },
    },
    scope: {
      project: { masks: thumbs([173, 223, 273, 409]) },
      session: {
        actions: [{ do: "click", selector: `${PANE} button:has-text("This session")` }, PARK],
        masks: thumbs([141, 191, 241]),
      },
    },
  },
}

export default states
