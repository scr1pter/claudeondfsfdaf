// More board states (docs/vector/design/signature/canvas/More.dc.html; tweaks in build/maps/board-frame.md 12.3).
//
// The board is 1600 x 1000 with a 1520 x 900 window and a true 264 px sidebar. Every state opens the Warn session.
// `open=more` (the default) opens the More menu with Agent Dashboard hovered. The More menu's conditional rows follow
// the sidebar sample (signature-scenarios/sidebar-sample.ts: coordinated runs, connected workspace) and the
// onboarding flags (Getting started 2/3). The footer always shows Update on this board, so the sample has an update
// waiting. Deploy states are dropped (FRAME 15); `open=getting` and the dialogs belong to their own units.

import { sampleStorage, type SidebarSample } from "../signature-scenarios/sidebar-sample"
import type { BoardStates, StatePatch } from "./types"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"
const ONBOARDING_KEY = "vector.onboarding.v1"

const board: Partial<SidebarSample> = {
  runs: { total: 2, running: 2 },
  connections: true,
  update: { version: "2.0.1" },
}
const sample = (patch: Partial<SidebarSample>): StatePatch => ({ storage: sampleStorage({ ...board, ...patch }) })

const openMore: StatePatch = {
  actions: [
    { do: "click", selector: '[data-vxs-sidebar] [data-component="vxs-sb-verb"][aria-haspopup="menu"]' },
    { do: "wait", selector: '[data-vxs-sb-menu="more"]' },
    { do: "hover", selector: '[data-vxs-sb-menu="more"] [data-vxs="menu-item"]' },
  ],
}

const states: BoardStates = {
  board: "More",
  viewport: { width: 1520, height: 900 },
  defaults: { open: "more", runs: "true", connect: "true", setup: "true", menu: "none" },
  base: {
    route: "session",
    scenario: "base",
    storage: {
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 264 }),
      // Getting started shows 2 of 3: a model is connected and a repository is open; no first task yet.
      [ONBOARDING_KEY]: JSON.stringify({ tour: true, providerVerified: true }),
      ...sampleStorage(board),
    },
    masks: [],
  },
  tweaks: {
    open: { more: openMore },
    runs: { true: {}, false: sample({ runs: { total: 0, running: 0 } }) },
    connect: { true: {}, false: sample({ connections: false }) },
    setup: { true: {}, false: { storage: { [ONBOARDING_KEY]: JSON.stringify({ tour: true, dismissed: true }) } } },
    menu: {
      none: {},
      // The board opens Help › Docs (the Help drawer, its own unit) and closes the More menu. Until the drawer exists
      // the state shows the sidebar with nothing open and masks the drawer.
      help: {
        actions: [
          { do: "press", key: "Escape" },
          // Leave focus on plain text, so the More row shows no focus ring.
          { do: "click", selector: '[data-vxs-sb="live"] [data-part="title"]' },
        ],
        masks: [{ x: 1120, y: 0, width: 400, height: 900, note: "Help drawer (U36)" }],
      },
    },
  },
}

export default states
