// Chat board states (docs/vector/design/signature/canvas/Chat.dc.html; tweaks in build/maps/board-frame.md 1.1).
//
// The app is shot at the board's window size, 1360 x 860, with the Signature flag on. The patches say how the app is
// put into each state. Where the frame has no user-facing control for a tweak yet, the patch writes the tweak into
// `vector.signature.tweaks.v1` (a JSON object, dev builds only); the unit that builds that part of the frame reads it
// or, when the part has a real setting, swaps the patch for that setting. Keys the frame names itself (the sidebar
// store, the glass mirror) use the names from the build plan; the unit that owns them corrects a name here if it
// differs.

import { cloudHost } from "./More"
import { SIDEBAR_KEY, type Action, type BoardStates, type StatePatch } from "./types"

const TWEAKS_KEY = "vector.signature.tweaks.v1"
// The frame's stores (U07, signature/frame/stores.tsx): Persist.global keys, which the web build keeps in localStorage
// as "vector.global.dat:<key>" holding JSON. A partial object is merged with the store's defaults.
const APPEARANCE_KEY = "vector.global.dat:shell.appearance"
// U08: the board's sample values for sidebar parts with no real feed in a web build (signature/data/sample.ts, dev
// builds only): the account, the verb counts, the review and cloud rows of the Live strip. The app draws six verbs
// and this board five (no On-call, FRAME 14 item 1), so below Automations the app's sidebar sits 30 px lower.
const SAMPLE_KEY = "vector.signature.sample.v1"
const sample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", vectorscope: 3 },
  live: [
    { title: "Vectorscope review · PR #2184", state: "running", kind: "scope", ago: 1, age: 41 },
    { title: "Reproduce Windows packaging limit", state: "running", kind: "cloud", ago: 4, age: 40 },
  ],
})
// U09: the rail's tiles are the tree's rows, so its state also seeds the Cloud computer's sessions (More.ts).
const railSample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", vectorscope: 3 },
  live: [
    { title: "Vectorscope review · PR #2184", state: "running", kind: "scope", ago: 1, age: 41 },
    { title: "Reproduce Windows packaging limit", state: "running", kind: "cloud", ago: 4, age: 40 },
  ],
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
    // base.ts plus the header's data (branch, changed files, Codium usage, the Live items): signature-scenarios/header.ts.
    scenario: "header",
    // The Chat board draws its sidebar `flex: 1 1 264px` with no min-width, so the Live rows' nowrap titles widen it to
    // 383 px (measured in the rendered board; More and Simulator use a fixed 264). The app's default stays 264 (plan
    // 1.3, FRAME 3); the Chat states seed the board's rendered width so the stage lines up. Owner decision pending.
    // 383 is the width with SF Pro: signature-run replaces it with the width the board draws on the machine it runs on.
    storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }), [SAMPLE_KEY]: sample },
    // The board's version string and the old More lists are not drawn by the app yet; later units add masks.
    masks: [],
  },
  tweaks: {
    view: {
      session: {},
      // U12: while the agent works the composer's own data is added (signature-scenarios/composer.ts): the turn's
      // start, the running task's step and a queued helper, as the board's work line and stop menu write them.
      running: { scenario: "composer", scenarioOptions: { status: "busy" } },
      // The dock takes focus when it appears (FRAME 7.1.2, "not drawn"): a click on its title puts the ring away.
      permission: {
        scenario: "composer",
        scenarioOptions: { status: "busy", permission: true },
        actions: [{ do: "click", selector: '[data-vxs-composer="permission"] [data-slot="title"]' }],
      },
      new: { route: "new-session" },
    },
    sidebar: {
      expanded: {},
      // Sidebar store (frame/sidebar-store.ts): "expanded", "rail" or "hidden".
      // The rail's tiles come from the tree's data (U09): signature-scenarios/sidebar.ts on top of the header's. That
      // file leaves out the two sessions header.ts stands in for the review and the cloud run (they are no rows of
      // this Mac's tree: five tiles, as on the board); the sample gives both to the Live count (the badge reads four)
      // and the cloud run to the Cloud computer. The header's own Live source knows sessions only, so its pill counts
      // two fewer running here than the board until it reads data/live-items.ts.
      rail: {
        scenario: "sidebar",
        scenarioOptions: { header: true },
        storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "rail", width: 383 }), [SAMPLE_KEY]: railSample },
      },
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

export default states
