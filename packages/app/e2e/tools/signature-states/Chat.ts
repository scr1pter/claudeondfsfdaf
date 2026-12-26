// Chat board states (docs/vector/design/signature/canvas/Chat.dc.html; tweaks in build/maps/board-frame.md 1.1).
//
// The app is shot at the board's window size, 1360 x 860, with the Signature flag on. The patches say how the app is
// put into each state. Where the frame has no user-facing control for a tweak yet, the patch writes the tweak into
// `vector.signature.tweaks.v1` (a JSON object, dev builds only); the unit that builds that part of the frame reads it
// or, when the part has a real setting, swaps the patch for that setting. Keys the frame names itself (the sidebar
// store, the glass mirror) use the names from the build plan; the unit that owns them corrects a name here if it
// differs.

import { SIM_ID } from "../signature-scenarios/simulator"
import { cloudHost, liveSample } from "./More"
import { SIDEBAR_KEY, type Action, type BoardStates, type StatePatch } from "./types"

const TWEAKS_KEY = "vector.signature.tweaks.v1"
// The frame's stores (U07, signature/frame/stores.tsx): Persist.global keys, which the web build keeps in localStorage
// as "vector.global.dat:<key>" holding JSON. A partial object is merged with the store's defaults.
const APPEARANCE_KEY = "vector.global.dat:shell.appearance"
// The board's sample values for the sidebar parts with no real feed in a web build (signature/data/sample.ts, dev builds
// only): the account, the verb counts, Live's review and cloud run, and the Cloud computer's sessions (More.ts). The
// app draws six verbs, with Artifacts fourth, where most boards draw On-call (it comes after the release). This board draws
// five, so everything below Automations sits 30 px lower in the app. More has six: compare the sidebar with that one.
const SAMPLE_KEY = "vector.signature.sample.v1"
const sample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", vectorscope: 3 },
  live: liveSample,
  tree: { hosts: [cloudHost] },
})
const tweak = (name: string, value: unknown): StatePatch => ({
  storage: { [TWEAKS_KEY]: JSON.stringify({ [name]: value }) },
})

const states: BoardStates = {
  board: "Chat",
  viewport: { width: 1360, height: 860 },
  defaults: {
    view: "session",
    sidebar: "expanded",
    pickers: "below",
    attach: "left",
    effort: "true",
    active: "purple",
    founding: "false",
    glass: "50",
    accent: "#9274EC",
  },
  base: {
    route: "session",
    // The tree's data (signature-scenarios/sidebar.ts) over the header's (branch, changed files, Codium usage). The open
    // session was started last here, so while it works Live lists it under the others.
    scenario: "conversation",
    scenarioOptions: { header: true, started: { ses_warn: 35 }, without: [SIM_ID] },
    storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }), [SAMPLE_KEY]: sample },
    // The board's version string and the old More lists are not drawn by the app yet; later units add masks.
    masks: [],
  },
  tweaks: {
    view: {
      // The board shows the conversation's start; the app opens at its end.
      session: {
        actions: [
          { do: "click", selector: '[data-vxs-transcript] [data-component="text-part"]' },
          { do: "press", key: "Home" },
          { do: "hover", selector: '[data-vxs-composer="box"]' },
        ],
      },
      // U12: while the agent works the composer's own data is added (signature-scenarios/composer.ts): the turn's
      // start, the running task's step and a queued helper, as the board's work line and stop menu write them.
      running: { scenarioOptions: { composer: true, status: "busy" } },
      // The dock takes focus when it appears (FRAME 7.1.2, "not drawn"): a click on its title puts the ring away.
      permission: {
        scenarioOptions: { composer: true, status: "busy", permission: true },
        actions: [{ do: "click", selector: '[data-vxs-composer="permission"] [data-slot="title"]' }],
      },
      // U14: the repository is on `main` here (signature-scenarios/new-session.ts). The composer takes the caret when
      // the screen opens; the board draws it before that, so a click on the headline puts the caret away.
      new: {
        route: "new-session",
        scenario: "new-session",
        actions: [
          { do: "wait", selector: '[data-vxs-part="new-dock"] [data-component="prompt-input"]' },
          { do: "click", selector: '[data-vxs-part="new-hero"] h1' },
        ],
      },
    },
    sidebar: {
      expanded: {},
      // Sidebar store (frame/sidebar-store.ts): "expanded", "rail" or "hidden".
      // The rail's tiles come from the tree's data. The review and the cloud run are no sessions of this Mac (five
      // tiles, as on the board); the sample gives both to the Live count (the badge and the header's pill read one
      // list) and the cloud run to the Cloud computer.
      rail: { storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "rail", width: 383 }) } },
      hidden: { storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "hidden", width: 383 }) } },
    },
    pickers: { below: {}, inside: tweak("pickers", "inside") },
    attach: { left: {}, right: tweak("attach", "right") },
    // The models carry no effort levels, so the chip is not shown (base scenario).
    effort: { true: {}, false: { scenarioOptions: { effort: false } } },
    active: { purple: {}, neutral: tweak("active", "neutral") },
    founding: { false: {}, true: tweak("founding", true) },
    // Glass is the "Translucent sidebar" switch (board-index 24): 50 is on, 0 is off. Other values are not checked.
    // Both are gated: the board draws its sidebar over a wallpaper (fill alpha 0.86 and a blur at 50, solid at 0), and
    // signature-run draws that same wallpaper behind the app (signature-shot.ts, "The wall"), so at 50 the app's own
    // fill and blur are compared over the same thing. At 0 the sidebar is solid on both sides and the wall is unseen.
    glass: { "50": {}, "0": { storage: { [APPEARANCE_KEY]: JSON.stringify({ translucent: false }) } } },
    // The accent is fixed at #9274EC (B2): only the default is checked.
    accent: { "#9274EC": {} },
  },
  pairs: [
    // The composer's chips follow `pickers` on the New session state too (7.2).
    { view: "new", pickers: "inside" },
    // The header moves with the hidden sidebar on the New session state (4.1).
    { view: "new", sidebar: "hidden" },
    // The pressed toolbar button follows `active` while the agent works.
    { view: "running", active: "neutral" },
  ],
}

// U12: the two composer surfaces that only an action opens. The board has no tweak for either, and signature-run
// shoots the board by its tweaks alone, so these are not tweak values: a tool that presses the same things on the
// board (type "/" in `#vx-prompt`, press "Choose what to stop") runs these on the app and compares the two.
export const composer: Record<"slash" | "stop", Action[]> = {
  // The "/" popover: type "/" in the editor.
  slash: [
    { do: "click", selector: '[data-component="prompt-input"]' },
    { do: "type", selector: '[data-component="prompt-input"]', text: "/" },
    { do: "wait", selector: '[data-vxs-composer="popover"]' },
  ],
  // The stop menu, on view=running or view=permission: the chevron beside Stop, then the pointer off it (the board
  // draws the open button's fill, which its hover fill would cover).
  stop: [
    { do: "click", selector: '[data-action="prompt-stop-menu"]' },
    { do: "wait", selector: '[data-vxs-composer="stop"]' },
    { do: "hover", selector: '[data-component="prompt-input"]' },
  ],
}

const tool = (name: string): Action => ({ do: "click", selector: `[data-vxs-tool="${name}"]` })
const tasks = (press: string): Action[] => [tool("tasks"), { do: "click", selector: `#vector-bg-tasks ${press}` }]
const mode: Action = { do: "click", selector: ".session-review-v2-mode" }
const shows = (name: string): Action => ({ do: "click", selector: `[role="option"]:has-text("${name}")` })
const dictate: Action = { do: "click", selector: '[data-action="prompt-mic"]' }

/**
 * Screens that a press opens, by their number in build/board-screens.md: what stands behind the header's buttons, the
 * failed session, dictation and the effort. As with `composer` the board has no tweak for them. Each comes on top of
 * the default state, with the data of signature-scenarios/chat-panels.ts.
 */
export const screens: Record<string, Pick<StatePatch, "scenarioOptions"> & { actions: Action[] }> = {
  "058": { actions: [{ do: "click", selector: '[data-vxs-sidebar] :text("Give the packaging dry-run")' }] },
  "060": { actions: tasks('button[title="Pop out"]') },
  "061": { actions: tasks('button[title="Expand"]') },
  "062": { actions: tasks('[aria-expanded]:has-text("Finished")') },
  "063": { actions: [tool("changes"), mode] },
  "065": {
    actions: [
      tool("changes"),
      { do: "click", selector: '[data-slot="session-review-v2-file-row"]:has-text("evidence-state.ts")' },
    ],
  },
  "069": {
    actions: [tool("terminal"), { do: "click", selector: '#terminal-panel [role="tab"]:has-text("typecheck")' }],
  },
  "074": {
    scenarioOptions: { speech: true },
    actions: [
      dictate,
      { do: "click", selector: 'button[aria-label="Stop dictation"]' },
      { do: "wait", selector: '[data-component="prompt-input"]:has-text("rebased")' },
    ],
  },
  "076": {
    actions: [
      { do: "click", selector: 'button:has-text("Balanced")' },
      { do: "click", selector: '[role="radiogroup"][aria-label="Model effort"] [role="radio"]' },
    ],
  },
  "094": { actions: [tool("changes"), mode, shows("Branch changes")] },
  "095": { actions: [tool("changes"), mode, shows("Last turn changes")] },
}

export default states
