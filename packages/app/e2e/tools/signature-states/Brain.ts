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

/** What the button check finds in the app and not on the board, on purpose (signature-controls.ts). */
export const controls = [
  {
    problem: "extra",
    role: "button",
    name: "docs/vector/release/README.md",
    state: "tab=documents",
    reason: "the board draws this name as plain text; the app can open every document it read",
  },
  {
    problem: "extra",
    role: "button",
    name: "What people ask about Codium",
    state: "tab=documents",
    reason: "today's page opens the report of a research run; the run's name does it here",
  },
  {
    problem: "extra",
    role: "button",
    name: "source at revision d8c86521",
    state: "tab=documents",
    reason: "today's page links the model's source; the board draws the words only",
  },
  {
    problem: "extra",
    role: "button",
    name: "More actions for Codium tiers v3.pdf",
    state: "tab=documents",
    reason: "pause, read again, replace and forget from today's page; shown on hover and focus",
  },
  {
    problem: "extra",
    role: "button",
    name: "More actions for docs/vector/release/README.md",
    state: "tab=documents",
    reason: "pause, read again, replace and forget from today's page; shown on hover and focus",
  },
] as const

export default states
