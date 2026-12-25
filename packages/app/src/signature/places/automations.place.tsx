// Automations as a place: /place/automations. The screen is in signature/screens/automations.
import { lazy, Suspense } from "solid-js"
import { definePlace } from "../registry/places"

// Loaded when it opens: the place registry is read at start.
const AutomationsScreen = lazy(() =>
  import("../screens/automations/screen").then((module) => ({ default: module.AutomationsScreen })),
)

export default definePlace({
  id: "automations",
  title: "vxs.automations.title",
  glyph: "automation",
  component: () => (
    <Suspense>
      <AutomationsScreen />
    </Suspense>
  ),
  sidebarSelect: "verb",
  header: "none",
})
