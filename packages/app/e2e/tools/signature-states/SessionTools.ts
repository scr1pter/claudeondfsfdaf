// SessionTools board states (docs/vector/design/signature/canvas/SessionTools.dc.html): the session views no other
// board draws. The app is shot at the board's window size, 1520 x 900, with the Signature flag on.
//
// Accepted, not faults, in the button check: the board's status chip opens the server configurations, in the app only
// with Settings > "Server status" on, which is off by default (standing decision). And the board's Search opens with
// "evidenceState" typed in, the app's with an empty field: with the same word typed both list the same lines.
//
// U34B: view=editor (the board's default) and view=terminal. U34A: view=context, view=notfound and view=child. U34C
// the docks, U35 the overlays:
// each adds its own values to `tweaks` and its own data to signature-scenarios/session-tools.ts or a file that wraps it.
// The docks bring their own data (session-docks.ts), as does U34A (session-context.ts).

import { cloudHost, liveSample } from "./More"
import type { WantedControl } from "../signature-controls"
import { overlays } from "./session-overlays"
import { SIDEBAR_KEY, type Action, type BoardStates, type StatePatch } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const sample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", oncall: { needs: 1, working: 2, until: "6:00 PM" }, vectorscope: 3 },
  live: liveSample,
  tree: { hosts: [cloudHost] },
})

// U34C. The composer and what stands above it are the gate's part of these two views: the transcript over them is the
// session page's (U13). `docks` is y 425 to 900 of the window, `docks2` y 590 to 900 (--region).
const QUESTION = '[data-vxs-composer="question"]'
// A suggestion needs text in the box, and the board's box is empty: the text is masked.
const EDITOR = '[data-component="prompt-input"]'
const TYPED = {
  x: 636,
  y: 810,
  width: 560,
  height: 34,
  note: "what was typed: the board shows the suggestion over an empty box",
}
const SEND = { x: 1272, y: 812, width: 30, height: 30, note: "the send button: with text in the box it sends" }
const docks: StatePatch = {
  scenario: "session-docks",
  scenarioOptions: { header: true, composer: true, status: "busy", question: true, queue: "waiting" },
  actions: [
    { do: "wait", selector: QUESTION },
    { do: "type", selector: EDITOR, text: "Run typecheck in parallel; run the app tests; run the packaging dry-run" },
    { do: "wait", selector: '[data-vxs-composer="suggestion"]' },
    { do: "click", selector: `${QUESTION} [role="radio"]` },
    // The board has no pointer over the dock and no focus ring in it.
    { do: "click", selector: `${QUESTION} [data-slot="title"]` },
    { do: "hover", selector: "[data-vxs-header]" },
  ],
  masks: [TYPED, SEND],
}
const docks2: StatePatch = {
  scenario: "session-docks",
  scenarioOptions: { header: true, budget: true, revert: true, interrupted: true, tried: true },
  actions: [
    { do: "wait", selector: '[data-component="session-interrupted-dock"]' },
    { do: "type", selector: EDITOR, text: "Fix the crash on start" },
    { do: "wait", selector: '[data-vxs-composer="suggestion"]' },
    { do: "click", selector: "[data-vxs-header]" },
  ],
  masks: [
    TYPED,
    SEND,
    {
      x: 754,
      y: 772,
      width: 230,
      height: 16,
      note: "the model: the board names a Codium one, which the app never suggests",
    },
  ],
}

// U34A. The gate's part of this view is the pane under its strip (--region 865,87,655,813).
const context: StatePatch = {
  scenario: "session-context",
  scenarioOptions: { header: true },
  actions: [
    // The ring opens its pop-up; the pane is in the Panels menu too.
    { do: "click", selector: '[data-vxs-tool="panels"]' },
    { do: "click", selector: '[data-vxs-panels-menu] [role="menuitemradio"]:has-text("Context")' },
    { do: "wait", selector: "[data-vxs-context]" },
    { do: "hover", selector: "[data-vxs-header]" },
  ],
}
const row = (path: string) => `[data-vxs-code-editor] [role="treeitem"][title="${path}"]`
const COMPONENTS = "packages/app/src/components"
const FEATURE = "packages/app/src/features/pull-requests"

/** Opens the editor on the file Vector edits, then the board's two other tabs, and comes back to the first. */
const openEditor: Action[] = [
  { do: "click", selector: '[data-vxs-part="sidebar-chrome"] button[aria-label="Editor"]' },
  { do: "wait", selector: row(`${FEATURE}/ai-review.ts`) },
  { do: "click", selector: row(`${FEATURE}/pull-requests.tsx`) },
  { do: "click", selector: row(COMPONENTS) },
  { do: "click", selector: row(`${COMPONENTS}/menu.tsx`) },
  { do: "click", selector: row(COMPONENTS) },
  { do: "click", selector: '[data-vxs-code-editor] [role="tab"]:has-text("ai-review.ts")' },
  { do: "wait", selector: "[data-vxs-code-editor] .vector-agent-cursor-label" },
  // The board has no pointer over its tabs.
  { do: "hover", selector: '[data-vxs-part="editor-path"]' },
]

const states: BoardStates = {
  board: "SessionTools",
  viewport: { width: 1520, height: 900 },
  defaults: { view: "editor", overlay: "none" },
  base: {
    route: "session",
    scenario: "session-tools",
    scenarioOptions: { started: { ses_warn: 240 } },
    storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }), [SAMPLE_KEY]: sample },
    masks: [],
  },
  tweaks: {
    view: {
      docks,
      docks2,
      context,
      editor: { scenarioOptions: { status: "busy" }, actions: openEditor },
      terminal: {
        scenarioOptions: { terminals: true },
        actions: [
          { do: "click", selector: '[data-vxs-tool="terminal"]' },
          { do: "wait", selector: '#terminal-panel [role="tab"]:has-text("dev server")' },
          { do: "click", selector: '#terminal-panel [role="tab"]:has-text("dev server")' },
          { do: "hover", selector: '[data-vxs-part="terminal-body"]' },
        ],
      },
      notfound: { scenario: "session-views", scenarioOptions: { view: "missing" } },
      child: { scenario: "session-views", scenarioOptions: { view: "child" } },
    },
    overlay: overlays,
  },
}

/** What the button check (signature-controls.ts) may find on one side only. */
export const controls: WantedControl[] = [
  {
    problem: "extra",
    role: "button",
    name: "Session details",
    state: "view=context",
    reason: "what today's Context tab lists and the board leaves out (the ledger, the token mix, model economics)",
  },
  {
    problem: "different",
    role: "button",
    name: "Send",
    state: "view=docks",
    reason: "the suggestion needs text in the box, and with text the button sends while a turn runs, as today",
  },
  {
    problem: "different",
    role: "button",
    name: "Send",
    state: "view=docks2",
    reason: "the suggestion needs text in the box, and with text the button can send",
  },
]

export default states
