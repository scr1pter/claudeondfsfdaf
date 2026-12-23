// Settings-More board states. U17 makes this file with the default state (the frame and the navigation with every
// row); each page unit adds its own values of page, dialog and state. Another page than Hands is one
// value: `page: { trust: settingsPage("trust") }`.

import { openSettings, settingsPage, settingsSample } from "../signature-scenarios/settings"
import { SIDEBAR_KEY, type BoardStates, type StatePatch } from "./types"

const open = openSettings("hands")
const sample = settingsSample("more")

/** The GitHub and Playbooks pages read a fake desktop bridge and engine (U39B). */
const data = (page: string, extra: Record<string, unknown> = {}): StatePatch => ({
  scenario: "settings-github",
  scenarioOptions: { ...settingsPage(page).scenarioOptions, ...extra },
})
const github = data("github")
const playbooks = data("playbooks")
const step = (value: string) => data("github", { github: value })

/** Remote and Production read fake desktop bridges and a fake plan (U40A). */
const remote = (page: string, extra: Record<string, unknown> = {}): StatePatch => ({
  scenario: "settings-remote",
  scenarioOptions: { ...settingsPage(page).scenarioOptions, ...extra },
})

/** Servers, Repository trust and Spend limits read fake servers, trust answers and a spend ledger (U40B). */
const u40b = (page: string, servers = "single"): StatePatch => ({
  scenario: "settings-servers",
  scenarioOptions: { settings: page, servers },
})
// The app's content policy reports each check of the board's plain http address, which can stop the shot, so only
// Edit server, which shows the address, has it.
const env = u40b("servers", "offline")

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
      github,
      playbooks,
      remote: remote("remote"),
      production: remote("production"),
      env,
      trust: u40b("trust"),
      spend: u40b("spend"),
    },
    state: {
      "github-signin": step("signin"),
      "github-bind": step("bind"),
      "github-workflow": {
        ...step("workflow"),
        actions: [
          { do: "click", selector: `[data-vxs-github] [data-vxs-settings="select"]` },
          { do: "click", selector: `[data-vxs-settings="select-menu"] [data-vxs="menu-item"]:nth-child(2)` },
        ],
      },
      "github-preview": {
        ...step("preview"),
        actions: [
          { do: "type", selector: `[data-vxs-github] input[placeholder="provider/model"]`, text: "company/coder-large" },
          { do: "type", selector: `[data-vxs-github] input[placeholder="PROVIDER_API_KEY"]`, text: "COMPANY_API_KEY" },
          { do: "click", selector: `[data-vxs-github] [data-part="setup-actions"] button:first-child` },
          { do: "wait", selector: `[data-vxs-github] [data-part="preview"]` },
          { do: "click", selector: `[data-vxs-settings="content"] h1` },
        ],
      },
    },
    dialog: {
      "add-server": {
        ...env,
        actions: [
          { do: "click", selector: `[data-vxs-settings="content"] button:has-text("Add server")` },
          { do: "wait", selector: `[data-vxs="dialog"] input:focus` },
          { do: "click", selector: `[data-vxs="dialog"] h2` },
        ],
      },
      "edit-server": {
        ...u40b("servers", "board"),
        actions: [
          { do: "click", selector: `button[aria-label="Options for build-box"]` },
          { do: "click", selector: `[data-vxs="menu-item"]:has-text("Edit")` },
          { do: "wait", selector: `[data-vxs="dialog"] input:focus` },
          // The board draws no focus.
          { do: "click", selector: `[data-vxs="dialog"] h2` },
        ],
      },
      "github-run": {
        ...github,
        actions: [
          { do: "click", selector: `[data-vxs-github] button:has-text("Run in GitHub")` },
          { do: "type", selector: `.vxs-github-run textarea`, text: "Fix the flaky timeout in the settings search test." },
          { do: "click", selector: `.vxs-github-run [data-part="label"]:has-text("Include repository Brain")` },
          { do: "click", selector: `.vxs-github-run button:has-text("Preview Brain")` },
          { do: "wait", selector: `.vxs-github-run pre` },
        ],
      },
      "stop-work": {
        ...playbooks,
        scenarioOptions: { ...playbooks.scenarioOptions, working: true },
        actions: [
          { do: "type", selector: `[data-vxs-playbooks] input[id$="max_agents"]`, text: "100" },
          { do: "click", selector: `[data-vxs-playbooks] button:has-text("Save workflow limits")` },
          { do: "wait", selector: `[data-vxs="dialog"]` },
        ],
      },
      pair: {
        ...remote("remote", { scans: true }),
        actions: [
          { do: "click", selector: `[data-vxs-settings="content"] button:has-text("Pair a phone")` },
          { do: "wait", selector: `[data-vxs="dialog"]:has-text("482 913")` },
        ],
        masks: [
          { x: 537, y: 295, width: 148, height: 148, note: "pairing code: the board draws a made-up pattern, the app the real code" },
        ],
      },
    },
  },
}

export default states
