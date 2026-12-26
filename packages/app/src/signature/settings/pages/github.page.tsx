import { lazy } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsShown } from "../facts"
import { settingsEntry } from "../search-index"

// Codium runs of the GitHub agents: with your own keys alone the page has none of these.
const visible = () => settingsShown("githubAgents")

export default defineSettingsPage({
  ...settingsEntry("github"),
  component: lazy(() => import("./github")),
  search: [
    { section: "vxs.settings.github.connection", keywords: ["sign in", "permissions", "bind", "run"] },
    {
      section: "vxs.settings.github.setup",
      row: "vxs.settings.github.mode",
      keywords: ["own keys", "codium"],
      visible,
    },
    { section: "vxs.settings.github.setup", keywords: ["install"] },
    { section: "vxs.settings.github.bindings", keywords: ["unbind", "repository"], visible },
    { section: "vxs.settings.github.runs", keywords: ["actions"], visible },
    { section: "vxs.settings.github.schedules", keywords: ["cron"] },
    { section: "vxs.settings.github.brain", keywords: ["brain", "import"], visible },
  ],
})
