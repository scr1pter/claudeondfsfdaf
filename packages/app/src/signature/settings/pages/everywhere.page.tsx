import { lazy } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsEntry } from "../search-index"

export default defineSettingsPage({
  ...settingsEntry("everywhere"),
  component: lazy(() => import("./everywhere")),
  search: [
    {
      section: "vxs.settings.everywhere.here",
      row: "vxs.settings.everywhere.take",
      keywords: ["turn on", "slack", "linear"],
    },
    {
      section: "vxs.settings.everywhere.here",
      row: "vxs.settings.everywhere.commands",
      keywords: ["commands", "permissions"],
    },
    { section: "vxs.settings.everywhere.here", row: "vxs.settings.everywhere.version", keywords: ["update"] },
    {
      section: "vxs.settings.everywhere.how",
      keywords: [
        "US dollars per job",
        "minutes per job",
        "jobs at once",
        "jobs a day",
        "model",
        "wait for my computer",
        "push the branch and open a draft pull request",
        "stay awake to take jobs while plugged in",
      ],
    },
    { section: "vxs.settings.everywhere.folders", keywords: ["folder", "trust", "github"] },
    { section: "vxs.settings.everywhere.jobs", keywords: ["continue", "sessions"] },
  ],
})
