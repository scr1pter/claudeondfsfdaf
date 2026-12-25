// Vectorscope as a place of the stage: /place/vectorscope. It draws its own header, because the board's has actions.
import { definePlace } from "../registry/places"
import { VectorscopeScreen } from "../screens/vectorscope/screen"

export default definePlace({
  id: "vectorscope",
  title: "vxs.vectorscope",
  glyph: "vectorscope",
  component: VectorscopeScreen,
  sidebarSelect: "verb",
  header: "none",
})
