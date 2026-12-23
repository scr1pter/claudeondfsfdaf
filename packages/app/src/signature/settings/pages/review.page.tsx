import { lazy } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsEntry } from "../search-index"

export default defineSettingsPage({
  ...settingsEntry("review"),
  component: lazy(() => import("./review")),
  search: [
    { section: "vxs.settings.review.model", keywords: ["variant", "default model"] },
    { section: "vxs.settings.review.others", keywords: ["pull request", "vector review"] },
  ],
})
