import { lazy } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsShown } from "../facts"
import { settingsEntry } from "../search-index"

export default defineSettingsPage({
  ...settingsEntry("subagents"),
  component: lazy(() => import("./subagents")),
  search: [
    { section: "vxs.settings.agents.kinds", keywords: ["turn off", "disable"] },
    { section: "vxs.settings.agents.kinds", row: "vxs.settings.agents.general", keywords: ["turn off"] },
    { section: "vxs.settings.agents.kinds", row: "vxs.settings.agents.all", keywords: ["turn off"] },
    {
      section: "vxs.settings.agents.list",
      keywords: ["explore", "review", "test", "debug", "security", "performance", "judge", "migration"],
    },
    {
      section: "vxs.settings.page.review",
      keywords: ["code review", "reviews"],
      visible: () => settingsShown("reviewSettings"),
    },
    {
      section: "vxs.settings.playbooks.tools",
      keywords: ["mcp", "connections"],
      visible: () => settingsShown("connectedTools"),
    },
    { section: "vxs.settings.agents.limits", keywords: ["parallel"] },
    { section: "vxs.settings.agents.limits", row: "vxs.settings.agents.running", keywords: ["parallel", "how many"] },
    { section: "vxs.settings.agents.limits", row: "vxs.settings.agents.request", keywords: ["how many"] },
    { section: "vxs.settings.agents.limits", row: "vxs.settings.agents.own", keywords: ["budget", "cost"] },
    { section: "vxs.settings.agents.workflows", keywords: ["stages", "playbooks"] },
    {
      section: "vxs.settings.agents.workflows",
      row: "vxs.settings.playbooks.before",
      keywords: ["approval", "ask", "allow"],
    },
    {
      section: "vxs.settings.agents.how",
      keywords: [
        "when vector uses them",
        "where they work",
        "where you see them",
        "how many",
        "how deep",
        "background tasks",
      ],
    },
    { section: "vxs.settings.agents.how", row: "vxs.settings.agents.how.repository", keywords: ["project"] },
    { section: "vxs.settings.agents.how", row: "vxs.settings.agents.how.edit", keywords: ["files"] },
    { section: "vxs.settings.agents.how", row: "vxs.settings.agents.how.stay", keywords: ["off"] },
    { section: "vxs.settings.agents.how", row: "vxs.settings.agents.how.change", keywords: ["reload"] },
    { section: "vxs.settings.agents.how", row: "vxs.settings.agents.how.terminal", keywords: ["config"] },
    { section: "vxs.settings.agents.how", row: "vxs.settings.agents.marks", keywords: ["colours"] },
  ],
})
