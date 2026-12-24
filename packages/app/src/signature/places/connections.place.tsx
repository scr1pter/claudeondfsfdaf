// Connected tools, /place/connections. `mcp` or `plugins` after it opens that dialog over it.
import { lazy, Suspense } from "solid-js"
import { definePlace, type PlaceProps } from "../registry/places"

const Screen = lazy(() => import("../screens/connections/connections"))

export default definePlace({
  id: "connections",
  title: "vxs.connections.title",
  glyph: "connected",
  component: (props: PlaceProps) => (
    <Suspense>
      <Screen {...props} />
    </Suspense>
  ),
  sidebarSelect: "more",
  header: "none",
})
