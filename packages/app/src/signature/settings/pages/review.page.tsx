// Settings > Review (U42B): the Vectorscope review settings. The body is today's logic in the new parts and loads when
// the page opens, with today's model picker.
import { lazy, Suspense } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsEntry } from "../search-index"

const ReviewView = lazy(() => import("./review-view").then((module) => ({ default: module.ReviewView })))

export default defineSettingsPage({
  ...settingsEntry("review"),
  component: () => (
    <Suspense>
      <ReviewView />
    </Suspense>
  ),
  search: [{ section: "vxs.settings.review.section", keywords: ["vectorscope", "model", "variant", "review"] }],
})
