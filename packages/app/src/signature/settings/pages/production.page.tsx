import { lazy } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsEntry } from "../search-index"

export default defineSettingsPage({
  ...settingsEntry("production"),
  component: lazy(() => import("./production")),
  search: [
    { section: "vxs.settings.production.guard", keywords: ["revert", "undo", "rollback", "incidents"] },
    { section: "vxs.settings.production.ship", keywords: ["cards", "pull request", "merge", "screenshots"] },
    { section: "vxs.settings.production.call", keywords: ["urls", "monitors", "health", "alerts"] },
    { section: "vxs.settings.production.domains", keywords: ["verify", "txt", "dns", "certificate"] },
  ],
})
