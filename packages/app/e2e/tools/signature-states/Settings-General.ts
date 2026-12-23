// Settings-General board states. U17 checks the frame and the navigation: page=general, branches=true and false.
// U37A adds page=providers and gates page=general whole, U37B appearance and browser, U42A usage and agents.
// `shell` is always `route`: the board's full-window `takeover` is a comparison view and is not built.

import { openSettings, settingsPage, settingsSample } from "../signature-scenarios/settings"
import { SIDEBAR_KEY, type BoardStates } from "./types"

const open = openSettings("general")
const sample = settingsSample("general")

const states: BoardStates = {
  board: "Settings-General",
  viewport: { width: 1360, height: 860 },
  defaults: {
    glass: "50",
    accent: "#9274EC",
    page: "general",
    shell: "route",
    branches: "false",
  },
  base: {
    ...open,
    scenario: "settings",
    scenarioOptions: { ...open.scenarioOptions, ...sample.scenarioOptions },
    storage: { ...sample.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }) },
  },
  tweaks: {
    page: {
      general: {},
      usage: { ...settingsPage("usage"), scenario: "settings-usage", settings: { codium: { alert80: true } } },
      agents: { ...settingsPage("subagents"), scenario: "settings-usage" },
    },
    branches: { false: {}, true: settingsSample("branches") },
  },
}

export default states
