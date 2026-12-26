import { lazy } from "solid-js"
import { CEILING_FIELDS } from "@/components/settings-v2/workflow-settings-model"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsShown } from "../facts"
import { settingsEntry } from "../search-index"

export default defineSettingsPage({
  ...settingsEntry("playbooks"),
  component: lazy(() => import("./playbooks")),
  search: [
    {
      section: "vxs.settings.playbooks.workflows",
      keywords: ["subagents and subagent specialists", "playbooks", "install"],
    },
    {
      section: "vxs.settings.playbooks.workflows",
      row: "vxs.settings.playbooks.limits",
      keywords: CEILING_FIELDS.map((field) => field.label),
    },
    {
      section: "vxs.settings.playbooks.workflows",
      row: "vxs.settings.playbooks.before",
      keywords: ["approval", "ask", "allow"],
    },
    {
      section: "vxs.settings.playbooks.tools",
      keywords: ["mcp", "connections"],
      visible: () => settingsShown("connectedTools"),
    },
  ],
})
