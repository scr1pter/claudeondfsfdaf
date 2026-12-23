// The search palette (U23, Search board). The door "palette" opens it: ⌘K, ⌘P, ⌘⇧P, /open and the sidebar's Search.
import { lazy, Suspense } from "solid-js"
import { defineOverlay } from "../registry/overlays"

// Loaded when it first opens: the overlay registry is read at start.
const Palette = lazy(() => import("../screens/palette/palette").then((module) => ({ default: module.Palette })))

export default defineOverlay({
  id: "palette",
  component: (props) => (
    <Suspense>
      <Palette close={props.close} />
    </Suspense>
  ),
})
