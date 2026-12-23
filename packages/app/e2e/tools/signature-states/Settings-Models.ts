// Settings-Models board states. U17 makes this file with the default state (the frame and the navigation); U38A adds
// menu=review-model and local=true. `shell` is always `route`.

import { openSettings, settingsSample } from "../signature-scenarios/settings"
import { SIDEBAR_KEY, type BoardStates } from "./types"

const open = openSettings("models")
const sample = settingsSample("general")

const states: BoardStates = {
  board: "Settings-Models",
  viewport: { width: 1360, height: 860 },
  defaults: {
    glass: "50",
    accent: "#9274EC",
    shell: "route",
    menu: "none",
    local: "false",
  },
  base: {
    ...open,
    scenario: "settings",
    scenarioOptions: { ...open.scenarioOptions, ...sample.scenarioOptions },
    storage: { ...sample.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }) },
  },
  tweaks: {
    menu: { none: {} },
  },
}

export default states
