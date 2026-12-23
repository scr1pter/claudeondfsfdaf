// Settings-Account board states. U17 makes this file with the default state (the frame and the navigation); U38B adds
// every other value. `shell` is always `route`.

import { openSettings, settingsSample } from "../signature-scenarios/settings"
import { SIDEBAR_KEY, type BoardStates } from "./types"

const open = openSettings("account")
const sample = settingsSample("general")

const states: BoardStates = {
  board: "Settings-Account",
  viewport: { width: 1360, height: 860 },
  defaults: {
    glass: "50",
    accent: "#9274EC",
    shell: "route",
    branches: "false",
    signedIn: "true",
    plans: "true",
    change: "none",
    payment: "none",
    codium: "plan",
    founding: "false",
    delete: "false",
  },
  base: {
    ...open,
    scenario: "settings",
    scenarioOptions: { ...open.scenarioOptions, ...sample.scenarioOptions },
    storage: { ...sample.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }) },
  },
  tweaks: {
    branches: { false: {}, true: settingsSample("branches") },
  },
}

export default states
