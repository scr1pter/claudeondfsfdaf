import { lazy } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsEntry } from "../search-index"

export default defineSettingsPage({
  ...settingsEntry("spend"),
  component: lazy(() => import("./spend")),
  search: [
    { section: "vxs.settings.spend.totals", keywords: ["today", "month", "unmeasured"] },
    { section: "vxs.settings.spend.limits", keywords: ["cap", "per run", "per day", "per month", "warn at", "budget"] },
    { section: "vxs.settings.spend.hosted", keywords: ["local", "price"] },
    { section: "vxs.settings.spend.recent", keywords: ["history", "cost"] },
  ],
})
