// Settings-More board states. U17 makes this file with the default state (the frame and the navigation with every
// row); each page unit adds its own values of page, dialog and state. Another page than Hands is one
// value: `page: { trust: settingsPage("trust") }`.

import { openSettings, settingsPage, settingsSample } from "../signature-scenarios/settings"
import { desktopCommands, sample as u41 } from "../signature-scenarios/settings-u41"
import { SIDEBAR_KEY, type BoardStates } from "./types"

const open = openSettings("hands")
const sample = settingsSample("more")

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
      hands: {},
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
    // A board applies one of these only on the page its name starts with, so each is checked as a pair.
    state: {
      "keys-recording": { scenarioOptions: { record: "sidebar.toggle" } },
      "keys-conflict": { scenarioOptions: { record: "sidebar.toggle", press: { key: "k", code: "KeyK", meta: true } } },
      "updates-downloading": updater({ status: "downloading", version: "2.0.1", percent: 62 }),
      "updates-ready": updater({ status: "ready", version: "2.0.1" }),
      "updates-failed": updater({ status: "error", message: "Vector couldn’t install the update." }),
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
