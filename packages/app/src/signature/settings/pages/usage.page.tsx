import { lazy } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsEntry } from "../search-index"

export default defineSettingsPage({
  ...settingsEntry("usage"),
  component: lazy(() => import("./usage")),
  search: [
    { section: "vxs.settings.usage.page", keywords: ["plan and billing", "usage and activity"] },
    { section: "vxs.settings.usage.codium", keywords: ["month", "percent", "left", "today", "alert", "notify", "80"] },
    {
      section: "vxs.settings.usage.activity",
      keywords: ["model activity", "streak", "heatmap", "chats", "cost", "tokens"],
    },
    { section: "vxs.settings.usage.activity", row: "vxs.settings.usage.view", keywords: ["day", "week"] },
    { section: "vxs.settings.usage.models", keywords: ["ranking", "most used"] },
    { section: "vxs.settings.usage.effort", keywords: ["thinking", "reasoning"] },
    { section: "vxs.settings.usage.helpers", keywords: ["titles", "judge", "background"] },
    { section: "vxs.settings.usage.own", keywords: ["input", "output", "cache", "own keys"] },
  ],
})
