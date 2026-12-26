// The data the boards draw on the pages of U41, on top of the Settings scenario: the commands a web build does not
// register (a desktop pane's), Vector Local's answer for Updates, and the key a recording state presses.
import { panelKey } from "../../../src/signature/registry/panel-key"
import { openSettings, settingsSample } from "./settings"
import settingsScenario from "./settings"
import type { Scenario } from "./base"

const SAMPLE_KEY = "vector.signature.sample.v1"

/** The Settings-More sample with more of it filled in. */
export function sample(extra: Record<string, unknown>, pages: Record<string, boolean> = {}) {
  const value = JSON.parse(settingsSample("more").storage![SAMPLE_KEY]!)
  return {
    [SAMPLE_KEY]: JSON.stringify({
      ...value,
      ...extra,
      settings: { ...value.settings, pages: { ...value.settings.pages, ...pages } },
    }),
  }
}

/** Panes of the desktop app, which a web build never registers: their commands, as the app's own list keeps them. */
export const desktopCommands = {
  "vector.global.dat:command.catalog.v1": JSON.stringify(
    Object.fromEntries(
      [
        ["panels.open.plan", "Plan", panelKey(3)],
        ["panels.open.artifacts", "Artifacts", panelKey(4)],
        ["panels.open.simulator", "iOS Simulator", "mod+alt+5"],
        ["panels.open.files", "Files", "mod+p"],
      ].map(([id, title, keybind]) => [id, { title, keybind }]),
    ),
  ),
}

/** Vector Local on, asking before an update check. */
const local = {
  policy: {
    enabled: true,
    web: "ask",
    lock: false,
    endpoints: [],
    web_domains: { allow: [], deny: [] },
    allow: [],
    user_may: [],
    locked_keys: [],
    endpoint_domains: [],
    warnings: [],
  },
  locked: [],
  log: { directory: "", retain_days: 7 },
  agent: true,
  sources: [
    {
      id: "updates",
      purpose: "updates",
      hosts: ["vectordev.ai"],
      sends: "Your version and platform",
      why: "Checks for and downloads new versions",
      local: "ask-once",
      where: ["engine", "desktop"],
    },
  ],
}

type Options = Parameters<typeof settingsScenario>[0] & {
  /** A command whose shortcut starts recording once its row is there. */
  record?: string
  /** A key pressed while it records. */
  press?: { key: string; code: string; meta: boolean }
}

export { openSettings }

export default function scenario(options: Options = {}): Scenario {
  const inner = settingsScenario(options)
  return {
    ...inner,
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await page.route(
        (url) => url.pathname === "/local",
        (route) =>
          route.fulfill({
            contentType: "application/json",
            headers: { "access-control-allow-origin": "*" },
            body: JSON.stringify(local),
          }),
      )
      if (!options.record) return
      await page.addInitScript(
        ({ record, press }) => {
          const done = new MutationObserver(() => {
            const button = document.querySelector<HTMLButtonElement>(`[data-keybind-id="${record}"]`)
            if (!button) return
            done.disconnect()
            setTimeout(() => {
              button.click()
              if (!press) return
              document.dispatchEvent(
                new KeyboardEvent("keydown", { key: press.key, code: press.code, metaKey: press.meta, bubbles: true }),
              )
            }, 100)
          })
          document.addEventListener("DOMContentLoaded", () =>
            done.observe(document.body, { childList: true, subtree: true }),
          )
        },
        { record: options.record, press: options.press },
      )
    },
  }
}
