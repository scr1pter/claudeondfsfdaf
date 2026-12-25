// Browser C board states (docs/vector/design/signature/canvas/Browser-C.dc.html, props at line 1054): Inspect (U22A).
// The page and the desktop's element picker are stand-ins (signature-scenarios/browser.ts); what is picked, noted,
// drawn and listed is the panel's own.
//
// Each state is reached the way a user reaches it: Browser is opened from the Panels menu, Inspect is turned on from its
// More menu, the device or the drawer's tab is chosen, and an element is picked on the page and given a note.

import { SIDEBAR_KEY, type Action, type BoardStates, type Mask } from "./types"

const TOOLS = '[data-vxs-part="browser-controls"]'
const DRAWER = '[data-vxs-part="inspect-drawer"]'
/** Off whatever was pressed last. */
const away: Action = { do: "hover", selector: '[data-vxs-part="browser-tabs"] > [data-slot="gap"]' }
const open: Action[] = [
  { do: "click", selector: '[data-vxs-tool="panels"]' },
  { do: "click", selector: '[data-vxs-panels-menu] [role="menuitemradio"]:has-text("Browser")' },
  { do: "wait", selector: "#review-panel:not([inert]) [data-vxs-browser]" },
  { do: "click", selector: '[data-vxs-browser] button[aria-label="More"]' },
  { do: "click", selector: '[role="menuitem"]:has-text("Inspect device sizes and console")' },
  { do: "wait", selector: DRAWER },
  away,
]
const NOTE = "The name wraps under the badge at 375 px"

/**
 * While an element is picked the page is a picture of itself, so its words are drawn and not text. The pixels are
 * compared as everywhere; only these words, by the middle of each on the board, are left out of the copy check. The
 * driving, control and waiting states show the same page live, with its words checked.
 */
const drawn = (middles: [x: number, y: number][]): Mask[] =>
  middles.map(([x, y]) => ({
    x: x - 4,
    y: y - 4,
    width: 8,
    height: 8,
    words: true,
    note: "word in the page's picture",
  }))

/** The idle scene has a picked card in the message, with its note open while pick mode is on. */
const picked: Action[] = [
  { do: "click", selector: `${TOOLS} button[aria-label="Pick an element"]` },
  { do: "wait", selector: "#fake-native-view[data-picking]" },
  { do: "click", selector: "#fake-native-view .plan-card.pro" },
  { do: "wait", selector: '[data-vxs-part="inspect-note"]' },
  { do: "type", selector: '[data-vxs-part="inspect-note"] textarea', text: NOTE },
  { do: "type", selector: '[data-component="prompt-input"]', text: "keep the badge on one line" },
  // Off the page and the field.
  away,
]
const states: BoardStates = {
  board: "Browser-C",
  viewport: { width: 1520, height: 900 },
  // In the order the steps are taken: the element is picked on the device it is shown on.
  defaults: { device: "phone", drawer: "console", state: "idle", pick: "true" },
  base: {
    route: "session",
    scenario: "browser",
    scenarioOptions: { browser: "idle", inspect: true },
    storage: {
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }),
      "vector.global.dat:layout": JSON.stringify({ session: { width: 560 } }),
    },
    actions: open,
    masks: [],
  },
  tweaks: {
    state: {
      idle: {
        actions: picked,
        masks: drawn([
          [1129, 159],
          [1217, 159],
          [1250, 159],
          [1288, 159],
          [1331, 159],
          [1172, 205],
          [1197, 229],
          [1137, 270],
          [1159, 357],
          [1155, 405],
          [1135, 424],
          [1157, 511],
          [1137, 560],
          [1159, 647],
          [1139, 696],
        ]),
      },
      empty: {
        scenarioOptions: { browser: "empty" },
        actions: [{ do: "wait", selector: '[data-vxs-browser] [data-slot="card"]' }],
      },
      driving: {
        scenarioOptions: { browser: "driving" },
        actions: [{ do: "wait", selector: '[data-vxs-browser][data-phase="driving"]' }],
      },
      control: {
        scenarioOptions: { browser: "control" },
        actions: [
          { do: "click", selector: '[data-vxs-part="inspect-status"] button:has-text("Take over")' },
          { do: "wait", selector: '[data-vxs-browser][data-phase="control"]' },
          away,
        ],
      },
      waiting: {
        scenarioOptions: { browser: "waiting" },
        actions: [{ do: "wait", selector: '[data-vxs-browser][data-phase="waiting"]' }],
      },
    },
    device: {
      phone: {},
      tablet: {
        masks: drawn([
          [1048, 156],
          [1317, 156],
          [1345, 156],
          [1377, 156],
          [1413, 156],
          [1089, 194],
          [1101, 213],
          [1054, 246],
          [1071, 315],
          [1252, 246],
          [1287, 246],
          [1270, 315],
          [1054, 354],
          [1071, 423],
          [1255, 354],
          [1272, 423],
        ]),
        actions: [{ do: "click", selector: `${TOOLS} button[aria-label="Tablet 768"]` }],
      },
      desktop: {
        masks: drawn([
          [986, 262],
          [1400, 262],
          [1422, 262],
          [1447, 262],
          [1475, 262],
          [1025, 293],
          [1028, 309],
          [991, 334],
          [1005, 388],
          [1119, 334],
          [1146, 334],
          [1132, 388],
          [1249, 334],
          [1262, 388],
          [1378, 334],
          [1392, 388],
        ]),
        actions: [{ do: "click", selector: `${TOOLS} button[aria-label="Desktop 1280"]` }],
      },
      fit: {
        masks: drawn([
          [998, 166],
          [1295, 166],
          [1343, 166],
          [1397, 166],
          [1460, 166],
          [1060, 234],
          [1096, 268],
          [1010, 327],
          [1041, 454],
          [1036, 524],
          [1006, 551],
          [1039, 678],
        ]),
        actions: [{ do: "click", selector: `${TOOLS} button[aria-label="Fit to the panel"]` }],
      },
    },
    drawer: {
      console: {},
      network: { actions: [{ do: "click", selector: `${DRAWER} [role="tab"]:has-text("Network")` }, away] },
      // The app reads the output of a server it started, so this one is started here.
      server: {
        scenarioOptions: { stopped: true },
        actions: [
          { do: "click", selector: `${DRAWER} [role="tab"]:has-text("Server log")` },
          { do: "click", selector: `${DRAWER} button[aria-label="Start vector-web"]` },
          { do: "wait", selector: `${DRAWER} li:has-text("page reload")` },
          { do: "wait", selector: `${DRAWER} button[aria-label="Stop vector-web"]` },
          away,
        ],
      },
      closed: {
        masks: drawn([
          [1105, 163],
          [1214, 163],
          [1254, 163],
          [1301, 163],
          [1354, 163],
          [1158, 220],
          [1188, 249],
          [1115, 300],
          [1142, 407],
          [1137, 467],
          [1112, 490],
          [1139, 598],
          [1115, 659],
          [1142, 766],
          [1116, 826],
        ]),
        actions: [{ do: "click", selector: `${DRAWER} button[aria-label="Collapse the drawer"]` }, away],
      },
    },
    pick: {
      true: {},
      // The page is live again, with its words checked.
      false: { allWords: true, actions: [{ do: "click", selector: '[data-vxs-browser] button:has-text("Done")' }, away] },
    },
  },
}

export default states
