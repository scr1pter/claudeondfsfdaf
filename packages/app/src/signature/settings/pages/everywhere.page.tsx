// Settings > Vector everywhere (U42B). The nav shows its row, right after Remote, only when today's tab would show
// (useEverywhereTab); the body is today's panel logic in the new parts and loads when the page opens.
import { lazy, Suspense } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsEntry } from "../search-index"

const EverywhereView = lazy(() => import("./everywhere-view").then((module) => ({ default: module.EverywhereView })))

export default defineSettingsPage({
  ...settingsEntry("everywhere"),
  component: () => (
    <Suspense>
      <EverywhereView />
    </Suspense>
  ),
  search: [
    { section: "vxs.settings.everywhere.computer", keywords: ["jobs", "computer"] },
    { section: "vxs.settings.everywhere.run", keywords: ["limits", "dollars", "minutes"] },
    { section: "vxs.settings.everywhere.repositories", keywords: ["allowed", "folder"] },
    { section: "vxs.settings.everywhere.jobs", keywords: ["history"] },
  ],
})
