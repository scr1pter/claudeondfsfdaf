// Settings as a place: /place/settings/<page>. The frame, the navigation and the pages are in signature/settings.
import { lazy, Suspense } from "solid-js"
import { definePlace } from "../registry/places"

// Loaded when Settings opens: the place registry is read at start.
const SettingsShell = lazy(() => import("../settings/shell").then((module) => ({ default: module.SettingsShell })))

export default definePlace({
  id: "settings",
  title: "vxs.settings.title",
  glyph: "gear",
  component: (props) => (
    <Suspense>
      <SettingsShell rest={props.rest} />
    </Suspense>
  ),
  sidebarSelect: "none",
  header: "none",
})
