// Settings-More board states. U17 makes this file with the default state (the frame and the navigation with every
// row); each page unit adds its own values of page, dialog and state. Another page than Hands is one
// value: `page: { trust: settingsPage("trust") }`.

import { permissions } from "../signature-scenarios/settings-hands"
import { openSettings, settingsPage, settingsSample } from "../signature-scenarios/settings"
import { desktopCommands, sample as u41 } from "../signature-scenarios/settings-u41"
import { SIDEBAR_KEY, type BoardStates, type StatePatch } from "./types"

const open = openSettings("hands")
const sample = settingsSample("more")

/** The GitHub and Playbooks pages read a fake desktop bridge and engine (U39B). */
const data = (page: string, extra: Record<string, unknown> = {}): StatePatch => ({
  scenario: "settings-github",
  scenarioOptions: { ...settingsPage(page).scenarioOptions, ...extra },
})
const github = data("github")
const playbooks = data("playbooks")
/** The Hands page over the fake computer platform (U39A). */
const hands = (extra: Record<string, unknown> = {}): StatePatch => ({
  scenario: "settings-hands",
  scenarioOptions: { ...settingsPage("hands").scenarioOptions, ...extra },
})
/** The setup dialog, opened as a person opens it: from the switch of a computer where Hands is still off (U39A). */
const setup = (status: "granted" | "denied", actions: StatePatch["actions"] = []): StatePatch => ({
  ...hands({ computer: { prefs: { enabled: false }, permissions: permissions(status) } }),
  actions: [
    { do: "click", selector: `[data-vxs-hands] [data-component="vxs-switch"] [data-slot="control"]` },
    { do: "click", selector: `[data-component="computer-onboarding"] button:has-text("Turn on"):not([disabled])` },
    { do: "wait", selector: `[data-component="computer-onboarding"] button:has-text("Continue")` },
    ...actions,
  ],
})
/** The Vector Local page over the Local API answered from memory (U39A). */
const local = (options: Record<string, unknown> = {}, actions: StatePatch["actions"] = []): StatePatch => ({
  scenario: "settings-local",
  scenarioOptions: { ...settingsPage("local").scenarioOptions, local: options },
  actions: [
    // The board draws both servers answered. While Vector Local is off, each is asked only on its button.
    ...(options.off
      ? (["gpu-box", "This computer"] as const).map(
          (name) => ({ do: "click", selector: `[data-vxs-local] button[aria-label="Check ${name}"]` }) as const,
        )
      : []),
    { do: "wait", selector: `[data-vxs-local] [data-part="reach"] [data-tone="ready"]` },
    ...actions,
  ],
})
const step = (value: string) => data("github", { github: value })

/** Remote and Production read fake desktop bridges and a fake plan (U40A). */
const remote = (page: string, extra: Record<string, unknown> = {}): StatePatch => ({
  scenario: "settings-remote",
  scenarioOptions: { ...settingsPage(page).scenarioOptions, ...extra },
})

/** Servers, Repository trust and Spend limits read fake servers, trust answers and a spend ledger (U40B). */
const u40b = (page: string, servers = "single"): StatePatch => ({
  scenario: "settings-servers",
  scenarioOptions: { settings: page, servers },
})
// The app's content policy reports each check of the board's plain http address, which can stop the shot, so only
// Edit server, which shows the address, has it.
const env = u40b("servers", "offline")

const at = (month: number, day: number) => Date.UTC(2026, month - 1, day, 12)
// The roadmap board's ballot, last quarter's totals and an Ultra account that has not nominated yet.
const roadmap = {
  quarter: "2026-q4",
  ballot: {
    quarter: "2026-q4",
    opensAt: at(10, 1),
    closesAt: at(12, 31),
    open: true,
    candidates: [
      {
        id: "replay",
        title: "Session replay",
        detail: "Step back through a finished session, one tool call at a time.",
      },
      { id: "saved", title: "Saved prompts", detail: "Keep prompts you reuse and insert them with /." },
      { id: "offline", title: "Offline docs search", detail: "Search Vector\u2019s docs without a connection." },
      {
        id: "summary",
        title: "Pull request summaries",
        detail: "A short summary of what changed at the top of every Vectorscope review.",
      },
    ],
  },
  results: {
    quarter: "2026-q3",
    closedAt: at(10, 1),
    minimum: 20,
    published: true,
    counted: 100,
    totals: [
      { id: "search", title: "Faster file search", votes: 46 },
      { id: "dictation", title: "Dictation in more languages", votes: 31 },
      { id: "copy", title: "Copy a session as Markdown", votes: 23 },
    ],
    choice: "search",
  },
  vote: { allowed: true },
  nominate: { allowed: true },
}

const updater = (state: Record<string, unknown>) => ({ storage: u41({ updater: { version: "2.0.0", state } }) })

const states: BoardStates = {
  board: "Settings-More",
  viewport: { width: 1520, height: 900 },
  defaults: {
    page: "hands",
    dialog: "none",
    state: "none",
  },
  base: {
    ...open,
    scenario: "settings",
    scenarioOptions: { ...open.scenarioOptions, ...sample.scenarioOptions },
    storage: { ...sample.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }) },
  },
  tweaks: {
    page: {
      hands: hands(),
      local: local(),
      github,
      playbooks,
      remote: remote("remote"),
      production: remote("production"),
      env,
      trust: u40b("trust"),
      spend: u40b("spend"),
      // U41. The overrides stand for what the board lists as unassigned or re-keyed by the person.
      keys: {
        ...settingsPage("shortcuts"),
        scenario: "settings-u41",
        storage: desktopCommands,
        settings: { keybinds: { "prompt.mode.normal": "none" } },
      },
      notify: {
        ...settingsPage("notifications"),
        storage: u41({}, { phoneAlerts: true }),
        settings: {
          notifications: { errors: true, events: { usage: true }, quietHours: { start: "22:00", end: "07:00" } },
        },
      },
      a11y: { ...settingsPage("accessibility"), settings: { appearance: { reduceAnimations: false } } },
      roadmap: { ...settingsPage("roadmap"), storage: u41({ roadmap }) },
      updates: {
        ...settingsPage("about"),
        scenario: "settings-u41",
        storage: u41({ updater: { version: "2.0.0", state: { status: "up-to-date" } } }),
      },
    },
    state: {
      "hands-record": {
        ...hands(),
        actions: [
          { do: "click", selector: `[data-vxs-hands] button:has-text("Change")` },
          { do: "wait", selector: `[data-vxs-hands] [data-part="recorder"]` },
        ],
      },
      "local-check": local({}, [
        { do: "click", selector: `[data-vxs-local] [data-section="vxs.settings.local.check"] button` },
        { do: "wait", selector: `[data-vxs-local] [data-layer="log"]` },
        { do: "press", key: "F7" },
      ]),
      "github-signin": step("signin"),
      "github-bind": step("bind"),
      "github-workflow": {
        ...step("workflow"),
        actions: [
          { do: "click", selector: `[data-vxs-github] [data-vxs-settings="select"]` },
          { do: "click", selector: `[data-vxs-settings="select-menu"] [data-vxs="menu-item"]:nth-child(2)` },
        ],
      },
      "github-preview": {
        ...step("preview"),
        actions: [
          { do: "click", selector: `[data-vxs-github] [data-vxs-settings="select"]` },
          { do: "click", selector: `[data-vxs-settings="select-menu"] [data-vxs="menu-item"]:first-child` },
          {
            do: "type",
            selector: `[data-vxs-github] input[placeholder="provider/model"]`,
            text: "company/coder-large",
          },
          { do: "type", selector: `[data-vxs-github] input[placeholder="PROVIDER_API_KEY"]`, text: "COMPANY_API_KEY" },
          { do: "click", selector: `[data-vxs-github] [data-part="setup-actions"] button:first-child` },
          { do: "wait", selector: `[data-vxs-github] [data-part="preview"]` },
          { do: "click", selector: `[data-vxs-settings="content"] h1` },
        ],
      },
      // A board applies one of these only on the page its name starts with, so each is checked as a pair.
      "keys-recording": { scenarioOptions: { record: "sidebar.toggle" } },
      "keys-conflict": { scenarioOptions: { record: "sidebar.toggle", press: { key: "k", code: "KeyK", meta: true } } },
      "updates-downloading": updater({ status: "downloading", version: "2.0.1", percent: 62 }),
      "updates-ready": updater({ status: "ready", version: "2.0.1" }),
      "updates-failed": updater({ status: "error", message: "Vector couldn’t install the update." }),
    },
    dialog: {
      // Only the dialog's Finish turns Hands on, so behind it the switch is off where the board draws it on.
      "hands-setup": setup("denied"),
      "hands-try": setup("granted", [
        { do: "click", selector: `[data-component="computer-onboarding"] button:has-text("Continue")` },
        { do: "wait", selector: `[data-component="computer-onboarding"] button:has-text("Finish")` },
        { do: "click", selector: `[data-component="computer-onboarding"] h2` },
      ]),
      "local-setup": local({ off: true }, [
        { do: "click", selector: `[data-vxs-local] [data-part="links"] button:first-child` },
        { do: "wait", selector: `.vxs-local-setup [data-list="found"] label` },
      ]),
      "local-allow": local({ updates: true }, [
        { do: "click", selector: `[data-vxs-local] button[aria-label="Allow Updates…"]` },
        { do: "wait", selector: `.vxs-local-allow` },
        { do: "click", selector: `.vxs-local-allow h2` },
      ]),
      "network-log": local({}, [
        { do: "click", selector: `[data-vxs-local] [data-section="vxs.settings.local.log"] button` },
        { do: "wait", selector: `.vxs-local-log [data-decision]` },
        { do: "click", selector: `.vxs-local-log h2` },
      ]),
      "add-server": {
        ...env,
        actions: [
          { do: "click", selector: `[data-vxs-settings="content"] button:has-text("Add server")` },
          { do: "wait", selector: `[data-vxs="dialog"] input:focus` },
          { do: "click", selector: `[data-vxs="dialog"] h2` },
        ],
      },
      "edit-server": {
        ...u40b("servers", "board"),
        actions: [
          { do: "click", selector: `button[aria-label="Options for build-box"]` },
          { do: "click", selector: `[data-vxs="menu-item"]:has-text("Edit")` },
          { do: "wait", selector: `[data-vxs="dialog"] input:focus` },
          // The board draws no focus.
          { do: "click", selector: `[data-vxs="dialog"] h2` },
        ],
      },
      "github-run": {
        ...github,
        actions: [
          { do: "click", selector: `[data-vxs-github] button:has-text("Run in GitHub")` },
          {
            do: "type",
            selector: `.vxs-github-run textarea`,
            text: "Fix the flaky timeout in the settings search test.",
          },
          { do: "click", selector: `.vxs-github-run [data-part="label"]:has-text("Include repository Brain")` },
          { do: "click", selector: `.vxs-github-run button:has-text("Preview Brain")` },
          { do: "wait", selector: `.vxs-github-run pre` },
        ],
      },
      "stop-work": {
        ...playbooks,
        scenarioOptions: { ...playbooks.scenarioOptions, working: true },
        actions: [
          { do: "type", selector: `[data-vxs-playbooks] input[id$="max_agents"]`, text: "100" },
          { do: "click", selector: `[data-vxs-playbooks] button:has-text("Save workflow limits")` },
          { do: "wait", selector: `[data-vxs="dialog"]` },
        ],
      },
      pair: {
        ...remote("remote", { scans: true }),
        actions: [
          { do: "click", selector: `[data-vxs-settings="content"] button:has-text("Pair a phone")` },
          { do: "wait", selector: `[data-vxs="dialog"]:has-text("482 913")` },
        ],
        masks: [
          {
            x: 537,
            y: 295,
            width: 148,
            height: 148,
            note: "pairing code: the board draws a made-up pattern, the app the real code",
          },
        ],
      },
    },
  },
  pairs: [
    { page: "keys", state: "keys-recording" },
    { page: "keys", state: "keys-conflict" },
    { page: "updates", state: "updates-downloading" },
    { page: "updates", state: "updates-ready" },
    { page: "updates", state: "updates-failed" },
  ],
}

export default states
