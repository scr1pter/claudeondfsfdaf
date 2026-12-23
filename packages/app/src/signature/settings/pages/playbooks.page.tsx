import { lazy } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsEntry } from "../search-index"

export default defineSettingsPage({
  ...settingsEntry("playbooks"),
  component: lazy(() => import("./playbooks")),
  search: [
    { section: "vxs.settings.playbooks.workflows", keywords: ["limits", "playbooks", "install", "approval"] },
    { section: "vxs.settings.playbooks.tools", keywords: ["mcp", "connections"] },
  ],
})
