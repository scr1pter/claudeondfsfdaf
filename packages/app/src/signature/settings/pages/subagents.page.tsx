import { lazy } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsEntry } from "../search-index"

export default defineSettingsPage({
  ...settingsEntry("subagents"),
  component: lazy(() => import("./subagents")),
  search: [
    { section: "vxs.settings.agents.kinds", keywords: ["general", "turn off", "disable"] },
    {
      section: "vxs.settings.agents.list",
      keywords: ["explore", "review", "test", "debug", "security", "performance", "judge", "migration"],
    },
    { section: "vxs.settings.agents.limits", keywords: ["at once", "per request", "spend", "ceiling", "parallel"] },
    { section: "vxs.settings.agents.workflows", keywords: ["stages", "playbooks", "approval", "before a run"] },
    { section: "vxs.settings.agents.how", keywords: ["terminal", "config", "marks", "colours", "background tasks"] },
  ],
})
