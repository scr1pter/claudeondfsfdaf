// More board states (docs/vector/design/signature/canvas/More.dc.html; tweaks in build/maps/board-frame.md 12.3).
//
// The app is shot at the board's window size, 1520 x 900, with the Signature flag on. This file holds the states of
// the sidebar's own parts: the More menu with its optional rows and the footer (U08), the tree and its menus (U09).
// The board's default has the More menu open with the first row hovered, so every state opens it the same way; a
// state of another menu closes it first. The tree's data is signature-scenarios/sidebar.ts on top of base.ts; the
// dialogs and the Help drawer (U36) add theirs in signature-scenarios/getting-help.ts.
//
// Sidebar parts with no real feed in a web build read the board's sample values (signature/data/sample.ts, dev builds
// only): the account, the waiting update, the verb counts, the coordinated runs count, the connected workspace.

import type { Action, BoardStates } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const ONBOARDING_KEY = "vector.onboarding.v1"

// The Cloud computer's own sessions have no feed in a web build; the tree lists them from the sample (every board
// that draws the tree draws this group, so the other boards' states import it). With a third host (build-box,
// offline) the host row becomes the Hosts switcher and the tree draws one host at a time.
export const cloudHost = {
  name: "Cloud computer",
  kind: "cloud",
  groups: [
    {
      name: "Morning queue",
      label: true,
      sessions: [{ title: "Upgrade the site’s framework on vectordev.ai", state: "queued", time: "6:00" }],
    },
    {
      name: "vector",
      sessions: [{ id: "cloud-packaging", title: "Reproduce Windows packaging limit", state: "running", ago: 4 }],
    },
  ],
}
// The two Live items that are no session of this Mac: a review, and the Cloud computer's own session, which Live draws
// in place of its row in the group above.
export const liveSample = [
  { title: "Vectorscope review · PR #2184", state: "running", kind: "scope", ago: 1, age: 41 },
  {
    title: "Reproduce Windows packaging limit",
    state: "running",
    kind: "cloud",
    ago: 4,
    age: 40,
    session: "cloud-packaging",
  },
]
const box = { name: "build-box", kind: "server", offline: true }

const sample = (more: { runs: boolean; connect: boolean; hosts3?: boolean; version?: string }) => ({
  storage: {
    [SAMPLE_KEY]: JSON.stringify({
      account: { name: "You", plan: "Max" },
      update: { version: "2.0.1" },
      verbs: { automations: "2:00", oncall: { needs: 1, working: 2, until: "6:00 PM" }, vectorscope: 3 },
      live: liveSample,
      more: { ...(more.runs ? { runs: { total: 2, running: 2 } } : {}), connected: more.connect },
      tree: { hosts: more.hosts3 ? [cloudHost, box] : [cloudHost] },
      // The desktop app has the Remote page, so the Hosts menu offers Pair a phone.
      settings: { pages: { remote: true }, ...(more.version ? { version: more.version } : {}) },
    }),
  },
})

// Escape closes the More menu the base opened, and a click on the Live title takes the focus ring off the More row.
const closeMore: Action[] = [
  { do: "press", key: "Escape" },
  { do: "click", selector: '[data-vxs-part="live"] [data-slot="title"]' },
]
// A row of the Help menu in the sidebar's footer.
const openHelp = (row: string): Action[] => [
  ...closeMore,
  { do: "click", selector: '[data-vxs-part="sidebar-footer"] [data-tour="nav-getting-started"]' },
  { do: "click", selector: `[data-vxs-sidebar-menu="help"] [data-vxs="menu-item"]:has-text("${row}")` },
]
const openProjectMenu: Action[] = [
  ...closeMore,
  { do: "hover", selector: '[data-vxs-part="tree-project"]' },
  { do: "click", selector: '[data-vxs-part="tree-project"] [aria-haspopup]' },
  { do: "wait", selector: '[data-vxs-sidebar-menu="project"]' },
]

const states: BoardStates = {
  board: "More",
  viewport: { width: 1520, height: 900 },
  defaults: { open: "more", runs: "true", connect: "true", setup: "true", menu: "none" },
  base: {
    route: "session",
    scenario: "sidebar",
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
    // Getting started opens from its own row, under a scrim that covers the whole window. The board's guide has a
    // Deploy row, which the app does not have (FRAME 15): what follows it stands one row higher.
    open: {
      more: {},
      getting: {
        actions: [
          {
            do: "click",
            selector: '[data-vxs-sidebar-menu="more"] [data-vxs="menu-item"]:has-text("Getting started")',
          },
          { do: "wait", selector: '[data-vxs-dialog="getting-started"]' },
        ],
        masks: [
          { x: 480, y: 734, width: 560, height: 63, note: "the board's Deploy row, and the row that takes its place" },
        ],
      },
    },
    // No masks. The board's open More menu has one row more than the app draws (Deploy, U08; FRAME 15), so on the
    // board its lower edge and shadow lie over the tree's right margin (352,384 31 x 68). The tree band is gated whole
    // where the menu is closed (menu=help) and, in the default state, in the two rectangles around that corner.
    runs: { true: {}, false: sample({ runs: false, connect: true }) },
    connect: { true: {}, false: sample({ runs: true, connect: false }) },
    // Getting started shows until its three steps are done or it is hidden.
    setup: {
      true: {},
      false: { storage: { [ONBOARDING_KEY]: JSON.stringify({ tour: true, providerVerified: true, dismissed: true }) } },
    },
    // The board's Help state has the Help drawer open over the main column and the More menu closed.
    menu: {
      none: {},
      help: {
        scenario: "getting-help",
        actions: [
          ...openHelp("Docs"),
          { do: "wait", selector: '[data-vxs-help] [data-slot="free-models-training-consent"]' },
          // The app puts the caret in the question field; the board draws it at rest.
          { do: "click", selector: "[data-vxs-help] h2" },
        ],
      },
      feedback: {
        scenario: "getting-help",
        scenarioOptions: { desktopReport: true },
        actions: [
          ...openHelp("Send feedback"),
          { do: "wait", selector: '[data-vxs-dialog="feedback"] textarea:focus' },
          { do: "click", selector: '[data-vxs-dialog="feedback"] [data-part="title"]' },
        ],
      },
      // The notes open by themselves after an update, over whatever the person was looking at.
      notes: {
        ...sample({ runs: true, connect: true, version: "2.0.0" }),
        scenario: "getting-help",
        scenarioOptions: { notes: true },
        actions: [...closeMore, { do: "wait", selector: '[data-vxs-dialog="release-notes"]' }],
      },
      update: {
        scenario: "getting-help",
        scenarioOptions: { agents: 3 },
        actions: [
          ...closeMore,
          { do: "click", selector: '[data-vxs-part="update"]' },
          { do: "wait", selector: '[data-vxs-dialog="update"]' },
        ],
      },
      // The tree's menus (U09). Each opens from its own row: the host row's "+" and "View", the host row itself with
      // three hosts, the vector repository's "More" and the open session's "More".
      hostadd: {
        actions: [
          ...closeMore,
          { do: "hover", selector: '[data-vxs-part="tree-host-head"]' },
          { do: "click", selector: '[data-vxs-part="tree-host-head"] [data-component="vxs-tree-action"]' },
          { do: "wait", selector: '[data-vxs-sidebar-menu="host-add"]' },
        ],
      },
      hosts: {
        ...sample({ runs: true, connect: true, hosts3: true }),
        actions: [
          ...closeMore,
          { do: "click", selector: '[data-vxs-part="tree-host-head"] [data-component="vxs-tree-host"]' },
          { do: "wait", selector: '[data-vxs-sidebar-menu="hosts"]' },
        ],
      },
      view: {
        actions: [
          ...closeMore,
          { do: "hover", selector: '[data-vxs-part="tree-host-head"]' },
          { do: "click", selector: '[data-vxs-part="tree-host-head"] [data-component="vxs-tree-view"]' },
          { do: "wait", selector: '[data-vxs-sidebar-menu="view"]' },
        ],
      },
      // On the board Vector ignores the vector repository's own settings, so its menu offers to trust it.
      project: {
        scenarioOptions: { trusted: false },
        actions: [
          ...openProjectMenu,
          { do: "wait", selector: '[data-vxs-sidebar-menu="project"] [data-vxs="menu-item"]:nth-of-type(6)' },
        ],
      },
      edit: {
        actions: [
          ...openProjectMenu,
          {
            do: "click",
            selector: '[data-vxs-sidebar-menu="project"] [aria-haspopup="dialog"] + [aria-haspopup="dialog"]',
          },
          { do: "wait", selector: ".vxs-sidebar-dialog" },
        ],
      },
      row: {
        actions: [
          ...closeMore,
          { do: "hover", selector: '[data-vxs-part="tree-row"][data-selected]' },
          { do: "click", selector: '[data-vxs-part="tree-row"][data-selected] [aria-haspopup]' },
          { do: "wait", selector: '[data-vxs-sidebar-menu="row"]' },
        ],
      },
    },
  },
}

export default states

/** Wanted differences for the button check (signature-controls.ts), each with its reason. */
export const controls = [
  {
    problem: "dead" as const,
    role: "button",
    name: "Restart now",
    state: "menu=update",
    reason:
      "The web build has no updater to install with; getting-help.spec.ts puts one in its place and counts one install.",
  },
  {
    problem: "dead" as const,
    role: "button",
    name: "Don’t show these in the future",
    state: "menu=notes",
    reason:
      "It turns the release notes off in the settings, which nothing on the screen shows; getting-help.spec.ts reads it back.",
  },
  ...[
    ["Close release notes", "menu=notes"],
    ["Close Report a bug", "menu=feedback"],
    ["Close Getting started", "open=getting"],
  ].map(([name, state]) => ({
    problem: "unsure" as const,
    role: "button",
    name,
    state,
    reason: "Closing is all it does.",
  })),
  ...["menu=hostadd", "menu=project"].map((state) => ({
    problem: "extra" as const,
    role: "menuitem",
    name: "New workspace…",
    state,
    reason:
      "The way to the launcher (audit 1, finding 5): the Workflows and Search boards draw it, this board does not.",
  })),
]
