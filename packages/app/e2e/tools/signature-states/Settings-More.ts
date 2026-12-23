// Settings-More board states. U17 makes this file with the default state (the frame and the navigation with every
// row); each page unit adds its own values of page, dialog and state. Another page than Hands is one
// value: `page: { trust: settingsPage("trust") }`.

import { openSettings, settingsSample } from "../signature-scenarios/settings"
import { SIDEBAR_KEY, type BoardStates } from "./types"

const open = openSettings("hands")
const sample = settingsSample("more")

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
    page: { hands: {} },
  },
}

export default states
