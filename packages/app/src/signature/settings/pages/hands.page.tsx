import { lazy } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsEntry } from "../search-index"

export default defineSettingsPage({
  ...settingsEntry("hands"),
  component: lazy(() => import("./hands")),
  search: [
    { section: "vxs.settings.hands.permissions", keywords: ["screen recording", "accessibility", "system settings"] },
    {
      section: "vxs.settings.hands.working",
      keywords: ["take the screen", "alongside me", "mouse", "keep awake", "notify", "stop shortcut"],
    },
    { section: "vxs.settings.hands.always", keywords: ["always allow"] },
    { section: "vxs.settings.hands.blocked", keywords: ["block an app", "unblock"] },
    { section: "vxs.settings.hands.screenshots", keywords: ["keep", "delete"] },
  ],
})
