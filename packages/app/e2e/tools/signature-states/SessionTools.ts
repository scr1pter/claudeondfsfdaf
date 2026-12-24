// SessionTools board states (docs/vector/design/signature/canvas/SessionTools.dc.html): the session views no other
// board draws. The app is shot at the board's window size, 1520 x 900, with the Signature flag on.
//
// Accepted, not faults, in the button check: the board's status chip opens the server configurations, in the app only
// with Settings > "Server status" on, which is off by default (standing decision). And the board's Search opens with
// "evidenceState" typed in, the app's with an empty field: with the same word typed both list the same lines.
//
// U34B: view=editor (the board's default) and view=terminal. U34A: view=notfound and view=child. U34C the docks, U35 the overlays:
// each adds its own values to `tweaks` and its own data to signature-scenarios/session-tools.ts or a file that wraps it.

import { cloudHost, liveSample } from "./More"
import { overlays } from "./session-overlays"
import { SIDEBAR_KEY, type Action, type BoardStates } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const sample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", oncall: { needs: 1, working: 2, until: "6:00 PM" }, vectorscope: 3 },
  live: liveSample,
  tree: { hosts: [cloudHost] },
})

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

export default states
