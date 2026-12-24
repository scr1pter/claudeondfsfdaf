// Settings-General board states. U17 checks the frame and the navigation: page=general, branches=true and false.
// U37A adds page=providers and gates page=general whole, U37B appearance and browser, U42A usage and agents.
// `shell` is always `takeover`: Settings takes the whole window. `route` is the board's older proposal.

import { SETTINGS_NAV_MASKS, openSettings, settingsPage, settingsSample } from "../signature-scenarios/settings"
import { SIDEBAR_KEY, type BoardStates } from "./types"

const open = openSettings("general")
const sample = settingsSample("general")

// General's page also shows the desktop's usage counts switch, on, and LLM-as-a-judge turned on.
function withUsageSharing(patch: ReturnType<typeof settingsSample>) {
  return Object.fromEntries(
    Object.entries(patch.storage ?? {}).map(([key, value]) => {
      const stored = JSON.parse(value) as { settings: object }
      return [key, JSON.stringify({ ...stored, settings: { ...stored.settings, usageSharing: true } })]
    }),
  )
}

function withDesktopBrowser(patch: ReturnType<typeof settingsSample>) {
  return {
    ...Object.fromEntries(
      Object.entries(withUsageSharing(patch)).map(([key, value]) => {
        const stored = JSON.parse(value) as { settings: object }
        return [key, JSON.stringify({ ...stored, settings: { ...stored.settings, desktopBrowser: true } })]
      }),
    ),
    [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }),
    "vector.shell.open-links.v1": "vector",
  }
}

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
  always: { shell: "takeover" },
  base: {
    masks: SETTINGS_NAV_MASKS,
    ...open,
    scenario: "settings-general",
    scenarioOptions: { ...open.scenarioOptions, ...sample.scenarioOptions },
    settings: { general: { llmJudge: true } },
    storage: { ...withUsageSharing(sample), [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }) },
  },
  tweaks: {
    page: {
      general: {},
      usage: { ...settingsPage("usage"), scenario: "settings-usage", settings: { codium: { alert80: true } } },
      agents: { ...settingsPage("subagents"), scenario: "settings-usage" },
      providers: {
        ...settingsPage("providers"),
        // The board draws the popular providers as skeleton bars.
        masks: [480, 529, 577].map((y) => ({ x: 682, y: y - 17, width: 420, height: 34, note: "provider names" })),
      },
      appearance: settingsPage("appearance"),
      // Profile and Links are about the desktop's own browser, and the board has links opening in Vector's.
      browser: { ...settingsPage("browser"), storage: withDesktopBrowser(sample) },
    },
    branches: {
      false: {},
      true: { ...settingsSample("branches"), storage: withUsageSharing(settingsSample("branches")) },
    },
  },
}

export default states
