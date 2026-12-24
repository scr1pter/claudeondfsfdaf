import { lazy } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsEntry } from "../search-index"

export default defineSettingsPage({
  ...settingsEntry("github"),
  component: lazy(() => import("./github")),
  search: [
    { section: "vxs.settings.github.connection", keywords: ["sign in", "permissions", "bind", "run"] },
    { section: "vxs.settings.github.setup", row: "vxs.settings.github.mode", keywords: ["own keys", "codium"] },
    { section: "vxs.settings.github.setup", keywords: ["install", "update"] },
    { section: "vxs.settings.github.bindings", keywords: ["unbind", "repository"] },
    { section: "vxs.settings.github.runs", keywords: ["actions"] },
    { section: "vxs.settings.github.schedules", keywords: ["cron"] },
    { section: "vxs.settings.github.brain", keywords: ["memory", "import"] },
  ],
})
