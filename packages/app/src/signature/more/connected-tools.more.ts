// More › Connected tools: the Connections screen. Shown while the connected workspace is on.
import { sidebarFacts } from "../data/sidebar-facts"
import { defineMoreRow } from "../registry/more"

export default defineMoreRow({
  id: "connected-tools",
  label: "vxs.sidebar.more.connectedTools",
  glyph: "connected",
  order: 50,
  visible: () => sidebarFacts().connected === true,
  open: (ctx) => ctx.openPlace("connections"),
})
