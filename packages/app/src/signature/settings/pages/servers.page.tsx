import { lazy } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsEntry } from "../search-index"

export default defineSettingsPage({
  ...settingsEntry("servers"),
  component: lazy(() => import("./servers")),
  // The board draws no headings here, so Search finds the page by its own words.
  search: [],
})
