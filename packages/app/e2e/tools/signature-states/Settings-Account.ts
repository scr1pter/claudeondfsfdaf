// Settings-Account board states. U17 made this file with the default state (the frame and the navigation); U38B added
// every other value. `shell` is always `takeover`. The account is a stand-in (signature-scenarios/account.ts).

import { SETTINGS_NAV_MASKS, openSettings, settingsSample } from "../signature-scenarios/settings"
import { SIDEBAR_KEY, type BoardStates, type StatePatch } from "./types"

const open = openSettings("account")
const sample = settingsSample("general")
const SAMPLE_KEY = "vector.signature.sample.v1"
const click = (selector: string): StatePatch => ({
  actions: [
    { do: "click", selector: `[data-vxs-account="page"] ${selector}` },
    { do: "wait", selector: `[data-vxs-account="page"] ${selector}` },
  ],
})
const codium = (kind: string): StatePatch => ({ scenarioOptions: { codium: kind } })

/** The sidebar as a signed-out person sees it: no sample account, so its row asks to sign in. */
const signedOut = (): StatePatch => {
  const { account: _, ...rest } = JSON.parse(sample.storage![SAMPLE_KEY]!) as Record<string, unknown>
  return { scenarioOptions: { who: "signed-out" }, storage: { [SAMPLE_KEY]: JSON.stringify(rest) } }
}

const branches = settingsSample("branches")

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
    organization: "none",
  },
  always: { shell: "takeover" },
  base: {
    masks: SETTINGS_NAV_MASKS,
    ...open,
    scenario: "account",
    scenarioOptions: { ...open.scenarioOptions, ...sample.scenarioOptions },
    storage: { ...sample.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }) },
    // The plan list is read after the page opens.
    actions: [...open.actions!, { do: "wait", selector: `[data-vxs-account="page"]` }],
  },
  tweaks: {
    branches: {
      false: {},
      true: { ...branches, scenarioOptions: { ...branches.scenarioOptions, reports: true } },
    },
    signedIn: { false: signedOut() },
    // The pointer is moved off the button again, so it is drawn at rest as the board draws it.
    plans: {
      false: {
        actions: [
          ...click(`[data-part="actions"] [aria-expanded]`).actions!,
          { do: "hover", selector: `[data-vxs-settings="content"] h1` },
        ],
      },
    },
    change: { downgrade: codium("downgrade") },
    payment: { "update-card": codium("update-card"), confirm: codium("confirm-payment") },
    codium: { soon: codium("soon") },
    founding: {
      true: {
        scenarioOptions: { codium: "founding", reports: true },
        storage: { "vector.signature.tweaks.v1": JSON.stringify({ founding: true }) },
      },
    },
    // The page as the board draws it for an account in no organization: the Organization part is not there.
    organization: { none: {} },
    delete: { true: click(`[data-part="delete"] [aria-expanded]`) },
  },
}

export default states
