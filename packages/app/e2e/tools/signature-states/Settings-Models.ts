// Settings-Models board states. U17 made this file with the default state (the frame and the navigation); U38A added
// menu=review-model and local=true. `shell` is always `takeover`. The models are stand-ins (signature-scenarios/models.ts).

import { modelsSample } from "../signature-scenarios/models"
import { SETTINGS_NAV_MASKS, openSettings, settingsSample } from "../signature-scenarios/settings"
import { SIDEBAR_KEY, type BoardStates } from "./types"

const open = openSettings("models")
const sample = settingsSample("general")
const page = '[data-vxs-models="page"]'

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
  always: { shell: "takeover" },
  base: {
    masks: SETTINGS_NAV_MASKS,
    ...open,
    scenario: "models",
    scenarioOptions: { ...open.scenarioOptions, ...sample.scenarioOptions, bars: true },
    storage: {
      ...modelsSample(sample.storage ?? {}),
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }),
    },
    actions: [...(open.actions ?? []), { do: "wait", selector: `${page} [data-origin] [data-state="ready"]` }],
  },
  tweaks: {
    menu: {
      none: {},
      // The board scrolls the page to its end for this one.
      "review-model": {
        scenarioOptions: { menu: true },
        actions: [
          { do: "click", selector: '[data-vxs-settings="page"] h1' },
          { do: "press", key: "End" },
          { do: "click", selector: `${page} [data-role="review"] [data-part="chip"]` },
          { do: "wait", selector: "[data-vxs-models-menu]" },
          // Opening it puts the caret in the search field, whose border then shows it; the board draws it at rest.
          { do: "click", selector: '[data-vxs-models-menu] [data-part="foot"]' },
        ],
      },
    },
    local: {
      false: {},
      true: {
        // The board lists the models of refused providers, which the engine does not: this compares the drawing only.
        scenarioOptions: { local: true, refusedModels: true },
        actions: [{ do: "wait", selector: `${page} [data-part="off"]` }],
      },
    },
  },
}

export default states
