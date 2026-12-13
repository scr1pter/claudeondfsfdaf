// More board states (docs/vector/design/signature/canvas/More.dc.html; tweaks in build/maps/board-frame.md 12.3).
//
// The app is shot at the board's window size, 1520 x 900, with the Signature flag on. This file holds the states of
// the sidebar's own parts (U08): the More menu with its optional rows, and the footer. The board's default has the
// More menu open with the first row hovered, so every state opens it the same way. Other units add the states of
// their parts (the dialogs, the host menus) to `tweaks`.
//
// Sidebar parts with no real feed in a web build read the board's sample values (signature/data/sample.ts, dev builds
// only): the account, the waiting update, the verb counts, the coordinated runs count, the connected workspace.

import type { BoardStates } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const ONBOARDING_KEY = "vector.onboarding.v1"

const sample = (more: { runs: boolean; connect: boolean }) => ({
  storage: {
    [SAMPLE_KEY]: JSON.stringify({
      account: { name: "You", plan: "Codium Max" },
      update: { version: "2.0.1" },
      verbs: { automations: "2:00", oncall: { needs: 1, working: 2, until: "6:00 PM" }, vectorscope: 3 },
      live: [
        { title: "Vectorscope review · PR #2184", state: "running", kind: "scope", ago: 1, age: 41 },
        { title: "Reproduce Windows packaging limit", state: "running", kind: "cloud", ago: 4, age: 40 },
      ],
      more: { ...(more.runs ? { runs: { total: 2, running: 2 } } : {}), connected: more.connect },
    }),
  },
})

const states: BoardStates = {
  board: "More",
  viewport: { width: 1520, height: 900 },
  defaults: { open: "more", runs: "true", connect: "true", setup: "true", menu: "none" },
  base: {
    route: "session",
    scenario: "base",
    // Getting started shows by default: the model step and the open repository are done, the first task is not.
    storage: {
      ...sample({ runs: true, connect: true }).storage,
      [ONBOARDING_KEY]: JSON.stringify({ tour: true, providerVerified: true }),
    },
    actions: [
      { do: "click", selector: '[data-vxs-part="sidebar-verbs"] [aria-haspopup]' },
      { do: "wait", selector: '[data-vxs-sidebar-menu="more"]' },
      { do: "hover", selector: '[data-vxs-sidebar-menu="more"] [data-vxs="menu-item"]' },
    ],
    masks: [],
  },
  tweaks: {
    open: { more: {} },
    runs: { true: {}, false: sample({ runs: false, connect: true }) },
    connect: { true: {}, false: sample({ runs: true, connect: false }) },
    // Getting started shows until its three steps are done or it is hidden.
    setup: {
      true: {},
      false: { storage: { [ONBOARDING_KEY]: JSON.stringify({ tour: true, providerVerified: true, dismissed: true }) } },
    },
    // The board's Help state has the Help drawer open over the main column and the More menu closed: Escape closes
    // the menu the base opened, and a click on the Live title takes the focus ring off the More row.
    menu: {
      none: {},
      help: {
        actions: [
          { do: "press", key: "Escape" },
          { do: "click", selector: '[data-vxs-part="live"] [data-slot="title"]' },
        ],
      },
    },
  },
}

export default states
