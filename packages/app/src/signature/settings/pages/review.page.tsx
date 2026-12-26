import { lazy } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsEntry } from "../search-index"

export default defineSettingsPage({
  ...settingsEntry("review"),
  component: lazy(() => import("./review")),
  search: [
    { section: "vxs.settings.page.review", keywords: ["reviews", "turn on", "turn off"] },
    { section: "vxs.settings.review.model", keywords: ["default model"] },
    { section: "vxs.settings.review.model", row: "vxs.settings.review.variant", keywords: ["effort", "reasoning"] },
    { section: "vxs.settings.review.others", keywords: ["pull request reviews and vector review"] },
  ],
})
