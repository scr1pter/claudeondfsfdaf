import { lazy } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsShown } from "../facts"
import { settingsEntry } from "../search-index"

// Its address opens it for everyone, and it says who has these settings. Search leads only those there who do.
const visible = () => settingsShown("reviewSettings")

export default defineSettingsPage({
  ...settingsEntry("review"),
  component: lazy(() => import("./review")),
  search: [
    { section: "vxs.settings.page.review", keywords: ["reviews", "turn on", "turn off"], visible },
    { section: "vxs.settings.review.model", keywords: ["default model"], visible },
    {
      section: "vxs.settings.review.model",
      row: "vxs.settings.review.variant",
      keywords: ["effort", "reasoning"],
      visible,
    },
    { section: "vxs.settings.review.others", keywords: ["pull request reviews and vector review"], visible },
  ],
})
