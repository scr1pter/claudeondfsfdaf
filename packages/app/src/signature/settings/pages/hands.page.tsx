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
      keywords: [
        "take the screen",
        "alongside me",
        "when it needs the mouse",
        "keep the screen awake while it works",
        "notify me when it starts and finishes",
        "notifications",
        "free models that train on my screen",
        "privacy",
        "stop shortcut",
      ],
    },
    {
      section: "vxs.settings.hands.working",
      row: "vxs.settings.hands.mode",
      keywords: ["foreground", "background", "take the screen", "alongside me"],
    },
    { section: "vxs.settings.hands.always", keywords: ["always allow"] },
    { section: "vxs.settings.hands.company", keywords: ["allowed apps", "denied apps", "policy"] },
    {
      section: "vxs.settings.hands.blocked",
      keywords: ["built-in blocks", "blocked by default", "your blocked apps", "block an app", "unblock"],
    },
    {
      section: "vxs.settings.hands.screenshots",
      keywords: ["keep screenshots for", "delete all screenshots", "retention"],
    },
  ],
})
