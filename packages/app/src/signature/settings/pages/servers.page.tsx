import { lazy } from "solid-js"
import { PointedServerProvider } from "@/context/server"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsEntry } from "../search-index"

const Servers = lazy(() => import("./servers"))

export default defineSettingsPage({
  ...settingsEntry("servers"),
  // The list and its server in use are the window's, whatever session Settings was opened from.
  component: () => (
    <PointedServerProvider server={undefined}>
      <Servers />
    </PointedServerProvider>
  ),
  // The board draws no headings here, so Search finds the page by its own words.
  search: [],
})
