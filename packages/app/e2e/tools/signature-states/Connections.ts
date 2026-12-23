// Connections board states (docs/vector/design/signature/canvas/Connections.dc.html; its tweaks: `filter`, `selected`,
// `local` and `dialog`). Gate it with the stage alone, --region 383,0,1137,900: the sidebar is the More board's.
//
// The rows come from the scenario's data through the screen's own model. What a web build cannot read is in the dev
// sample under `connections` (signature/screens/connections/sample.ts): it stands in for the readers, not the rows.

import { cloudHost, liveSample } from "./More"
import type { Action, BoardStates } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"

const token = { kind: "token", fields: [], docsUrl: "", docsLabel: "" }
const plugin = (id: string, name: string, blurb: string, category: string, rest: Record<string, unknown> = {}) => ({
  id,
  name,
  blurb,
  category,
  logo: "github",
  fill: "",
  auth: { kind: "none" },
  ...rest,
})

export const connections = {
  hands: {
    state: "busy",
    app: "Vector Dev",
    session: "ses_warn",
    permissions: { screen: "Granted", accessibility: "Granted" },
    mode: "Alongside me",
    screenshots: "Until the task ends",
    always: ["Vector Dev"],
  },
  cloud: {
    running: [{ id: "cloud-packaging", title: "Reproduce Windows packaging limit", minutes: 4 }],
    queued: [{ title: "Upgrade the site’s framework on vectordev.ai", at: "6:00" }],
    used: 0.03,
    overnight: true,
  },
  autoReview: { state: "on", path: ".github/workflows/vector.yml", url: "https://github.com/vectordevai/vector" },
  lastReview: { verdict: "blocking", minutes: 4, about: "PR #2184", today: 3 },
  available: 31,
  plugins: [
    plugin(
      "issues",
      "Issue tracker",
      "Read and update issues, link them to sessions, and open new ones from findings.",
      "Issue tracking",
      { auth: token },
    ),
    plugin(
      "board",
      "Project board",
      "See the cards on your board and move them as Vector finishes the work.",
      "Issue tracking",
    ),
    plugin(
      "docsearch",
      "Docs search",
      "Search your product docs and bring the right page into the agent’s context.",
      "Docs and knowledge",
    ),
    plugin(
      "wiki",
      "Team wiki",
      "Read pages from your team’s wiki so the agent follows your own conventions.",
      "Docs and knowledge",
      { badge: "community" },
    ),
    plugin(
      "errors",
      "Error monitor",
      "Pull recent errors and stack traces into a session to reproduce and fix them.",
      "Monitoring",
      { auth: token },
    ),
    plugin("logs", "Log search", "Query recent logs from your services while Vector debugs a failure.", "Monitoring"),
    plugin(
      "designfiles",
      "Design files",
      "Open frames from your design files and compare them with what Vector built.",
      "Design",
      { soon: true },
    ),
    plugin(
      "tokens",
      "Design tokens",
      "Keep colours and spacing in code in step with your design tokens.",
      "Design",
      { soon: true, badge: "community" },
    ),
  ],
}

const row = (id: string) => `[data-vxs-connections="table"] [data-tool="${id}"] button[data-cell="tool"]`
// The board has no pointer over it, so the pointer rests on the title after a press.
const rest: Action = { do: "hover", selector: '[data-vxs-connections="header"] h1' }
const press = (id: string): Action[] => [{ do: "click", selector: row(id) }, rest]
const place = (name: string): Action[] => [
  { do: "click", selector: `[data-vxs-connections="places"] button:has-text("${name}")` },
  rest,
]

const states: BoardStates = {
  board: "Connections",
  viewport: { width: 1520, height: 900 },
  defaults: { filter: "all", selected: "vectorscope", local: "false", dialog: "none" },
  base: {
    route: "/place/connections",
    scenario: "connections",
    storage: {
      [SAMPLE_KEY]: JSON.stringify({
        account: { name: "You", plan: "Max" },
        verbs: { automations: "2:00", vectorscope: 3 },
        live: liveSample,
        more: { connected: true },
        tree: { hosts: [cloudHost] },
        connections,
      }),
    },
    // The last rows to arrive.
    actions: [
      { do: "wait", selector: '[data-tool="skills"]' },
      { do: "wait", selector: '[data-tool="workflow:release-checklist"]' },
      { do: "wait", selector: '[data-tool="research"]' },
      { do: "wait", selector: '[data-tool="vectorscope"] + [data-row="detail"] [data-part="loops"]' },
    ],
    masks: [],
  },
  tweaks: {
    filter: {
      all: {},
      computer: { actions: place("This computer") },
      actions: { actions: place("GitHub Actions") },
      vectorcloud: { actions: place("Vector cloud") },
      remote: { actions: place("Remote") },
    },
    selected: {
      vectorscope: {},
      hands: { actions: press("hands") },
      // Closing the open row first brings this one into view: a press on a row under the edge would scroll the list.
      cloud: { actions: [...press("vectorscope"), ...press("cloud")] },
      none: { actions: press("vectorscope") },
    },
    local: { false: {}, true: { scenarioOptions: { local: true } } },
    dialog: {
      none: {},
      // Each dialog has an address of its own; the buttons that open them are in e2e/signature/connections.spec.ts.
      // Opened that way the keyboard's ring is on Close; a press on the title takes it off, as the board has none.
      mcp: {
        route: "/place/connections/mcp",
        actions: [{ do: "click", selector: '[data-dialog="mcp"] h2' }],
      },
      plugins: {
        route: "/place/connections/plugins",
        actions: [{ do: "click", selector: '[data-dialog="plugins"] h2' }],
      },
    },
  },
}

export default states

/** Differences the button check (signature-controls.ts) may find here, each with its reason. */
export const controls = [
  {
    problem: "extra" as const,
    role: "button",
    name: "Remove Error monitor",
    state: "dialog=plugins",
    reason: "The board gives a plugin that waits for a sign-in no way out; today's dialog has Remove. It shows on hover.",
  },
  ...["Project board", "Docs search", "Team wiki", "Log search"].map((name) => ({
    problem: "dead" as const,
    role: "button",
    name: `Connect ${name}`,
    state: "dialog=plugins",
    reason: "A stand-in card with a neutral name and no server to add. connections.spec.ts connects the catalog's own.",
  })),
]
