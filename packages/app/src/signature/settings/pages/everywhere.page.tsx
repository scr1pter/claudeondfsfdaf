import { lazy } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsEntry } from "../search-index"

export default defineSettingsPage({
  ...settingsEntry("everywhere"),
  component: lazy(() => import("./everywhere")),
  search: [
    { section: "vxs.settings.everywhere.how", keywords: ["dollars", "minutes", "push", "stay awake", "model"] },
    { section: "vxs.settings.everywhere.folders", keywords: ["folder", "trust", "github"] },
    { section: "vxs.settings.everywhere.jobs", keywords: ["continue", "sessions"] },
  ],
})
