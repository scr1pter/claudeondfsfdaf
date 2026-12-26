// Data for the Settings-More states of the Hands page (U39A): the fake computer platform with the board's apps. It
// records what it is asked; nothing here reads a screen or moves a mouse.

import type { Computer } from "@vectordevai/schema/computer"
import { ComputerApps } from "@vectordevai/schema/computer-apps"
import type { FakeComputerScript } from "../../../src/features/computer/fake-platform"
import { installFakeComputer } from "../../utils/fake-computer"
import { NOW, type Scenario } from "./base"
import settingsScenario from "./settings"

type Options = Parameters<typeof settingsScenario>[0] & { computer?: FakeComputerScript }

/** The key of an Apple app; a key is always in lower case. */
const app = (id: string) => `app:macos:com.apple.${id}` as const
const found = (id: string, name: string) => ({ key: app(id), name })

export const permissions = (status: "granted" | "denied"): Computer.PermissionsView => ({
  rows: (["screen", "accessibility"] as const).map((id) => ({
    id,
    status,
    pane: `x-apple.systempreferences:com.apple.preference.security?Privacy_${id === "screen" ? "ScreenCapture" : "Accessibility"}`,
  })),
  canReset: false,
  adhoc: false,
  helperStart: "ok",
  vectorHoldsGrant: { screen: false, accessibility: false },
})

export const handsFake: FakeComputerScript = {
  prefs: {
    enabled: true,
    consentedAt: 1,
    blocked: [{ ...found("mobilesms", "Messages"), addedAt: Date.parse("2026-11-06T12:00:00Z") }],
  },
  permissions: permissions("granted"),
  always: [
    { ...found("notes", "Notes"), addedAt: Date.parse("2026-11-03T12:00:00Z") },
    { ...found("ical", "Calendar"), addedAt: Date.parse("2026-11-09T12:00:00Z") },
  ],
  builtins: ComputerApps.DEFAULT_BLOCKED.filter((entry) => entry.macos).map((entry) => ({
    key: entry.key,
    name: entry.name,
    reason: "security" as const,
    removable: true,
  })),
  apps: [
    { ...found("mail", "Mail"), running: false },
    { ...found("maps", "Maps"), running: false },
    { ...found("music", "Music"), running: false },
    { ...found("photos", "Photos"), running: false },
    { ...found("reminders", "Reminders"), running: false },
  ],
  removedScreenshots: 48,
  now: NOW,
}

export default function scenario(options: Options = {}): Scenario {
  const inner = settingsScenario({ board: "more", settings: "hands", ...options })
  return {
    ...inner,
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await installFakeComputer(page, { ...handsFake, ...options.computer })
    },
  }
}
