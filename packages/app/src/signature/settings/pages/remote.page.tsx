import { lazy } from "solid-js"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsEntry } from "../search-index"

export default defineSettingsPage({
  ...settingsEntry("remote"),
  component: lazy(() => import("./remote")),
  search: [
    { section: "vxs.settings.remote.here", keywords: ["phone", "relay", "connection", "switch"] },
    { section: "vxs.settings.remote.pair", keywords: ["qr", "code", "six digits"] },
    { section: "vxs.settings.remote.phones", keywords: ["remove", "disconnect", "devices"] },
  ],
})
