// Brain board states (U29A). tab=chat and tab=consent are U29B's: that unit adds its values here.
import { openSettings, settingsSample } from "../signature-scenarios/settings"
import { SIDEBAR_KEY, type BoardStates, type StatePatch } from "./types"

const open = openSettings("memory")
const sample = settingsSample("more")
const tab = (value: string): StatePatch => ({
  actions: [
    { do: "click", selector: `[data-brain="tabs"] [data-tab="${value}"]` },
    { do: "wait", selector: `[data-vxs-brain][data-tab="${value}"]` },
  ],
})

const states: BoardStates = {
  board: "Brain",
  viewport: { width: 1520, height: 900 },
  defaults: { tab: "skills", guard: "false" },
  base: {
    ...open,
    scenario: "brain",
    scenarioOptions: { ...open.scenarioOptions, ...sample.scenarioOptions },
    storage: { ...sample.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }) },
  },
  tweaks: {
    tab: {
      skills: tab("skills"),
      memory: { actions: [{ do: "wait", selector: '[data-brain="item"]' }] },
      insights: tab("insights"),
      documents: tab("documents"),
      document: {
        actions: [
          ...tab("documents").actions!,
          { do: "click", selector: '[data-brain="link"]' },
          { do: "wait", selector: '[data-brain="record"]' },
          { do: "click", selector: '[data-brain="record"]:nth-of-type(2) button' },
          { do: "wait", selector: '[data-brain="record"] textarea' },
        ],
      },
      backup: tab("backup"),
    },
    guard: { false: {}, true: { scenarioOptions: { held: true } } },
  },
}

export default states
