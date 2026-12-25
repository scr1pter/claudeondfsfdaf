// The Settings boards' data (U17): the sidebar's own scenario, and a way to open a Settings page.
//
// Opening a place by its address goes to Home until U07B's place fix is merged, and nothing in the frame opens
// Settings before the rest of U07B is, so F9 goes to the wanted page inside the running app, as `ctx.openPlace` does.
// Nothing in the app listens to F9. When both are merged, a state can use `route: "/place/settings/<page>"`.
//
// A state file's base spreads `openSettings(page)` once. Its other pages use `settingsPage(page)`, which changes only
// where F9 goes (a patch's actions are added to the base's, so a second `openSettings` would press F9 twice). A page
// unit wraps this scenario when its page needs data of its own (signature-scenarios/<name>.ts).

import { cloudHost, liveSample } from "../signature-states/More"
import type { StatePatch } from "../signature-states/types"
import type { Scenario } from "./base"
import sidebarScenario from "./sidebar"
import { SIM_ID } from "./simulator"

const SAMPLE_KEY = "vector.signature.sample.v1"

/** Which rows a board's navigation has. Playbooks and Vectorscope have none; Vector everywhere is on no board. */
export type SettingsBoard = "general" | "branches" | "more"
const branchPages = ["roadmap", "remote", "production", "hands"]
const rows = (board: SettingsBoard) => ({
  account: true,
  spend: true,
  // No board draws these three.
  everywhere: false,
  permissions: false,
  zdr: false,
  github: board === "more",
  ...Object.fromEntries(branchPages.map((id) => [id, board !== "general"])),
})

/**
 * What a Settings board draws that a web build does not know: the account, the desktop's version, the rows this
 * account's plan and the desktop app bring, and Memory's count (Settings-More only).
 */
export function settingsSample(board: SettingsBoard): StatePatch {
  return {
    scenarioOptions: { board },
    storage: {
      [SAMPLE_KEY]: JSON.stringify({
        account: { name: "You", plan: "Max" },
        verbs: {
          automations: "2:00",
          vectorscope: 3,
          ...(board === "more" ? { oncall: { needs: 1, working: 2, until: "6:00 PM" } } : {}),
        },
        live: liveSample,
        tree: { hosts: [cloudHost] },
        settings: {
          version: board === "more" ? "2.0" : "1.99.113",
          desktop: true,
          pages: rows(board),
          counts: board === "more" ? { memory: 3 } : {},
        },
      }),
    },
  }
}

/** Opens a page from the session the scenario starts on. For a state file's base: `openSettings("general")`. */
export function openSettings(page: string): StatePatch {
  return {
    route: "session",
    scenarioOptions: { settings: page },
    actions: [
      { do: "wait", selector: "[data-vxs-sidebar]" },
      { do: "press", key: "F9" },
      { do: "wait", selector: `[data-vxs-settings="content"] h1` },
    ],
  }
}

/** Another page, for a tweak's value: `page: { models: settingsPage("models") }`. */
export function settingsPage(page: string): StatePatch {
  return { scenarioOptions: { settings: page } }
}

type Options = Parameters<typeof sidebarScenario>[0] & { settings?: string; board?: SettingsBoard }

export default function scenario(options: Options = {}): Scenario {
  // The simulator session is on Settings-More's sidebar only.
  const inner = sidebarScenario(options.board === "more" ? options : { ...options, without: [SIM_ID] })
  return {
    ...inner,
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await page.addInitScript(
        (target) => {
          window.addEventListener("keydown", (event) => {
            if (event.key !== "F9") return
            history.pushState(null, "", target)
            window.dispatchEvent(new PopStateEvent("popstate", { state: null }))
          })
        },
        `/place/settings/${options.settings ?? "general"}`,
      )
    },
  }
}

/** What the app shows in the navigation and the boards do not draw: what runs or needs you, and Memory's real count. */
export const SETTINGS_NAV_MASKS = [
  { x: 292, y: 8, width: 83, height: 28, note: "the Live pill" },
  { x: 354, y: 232, width: 16, height: 20, note: "Memory's count" },
  { x: 354, y: 322, width: 16, height: 20, note: "Memory's count under the other build's rows" },
]
