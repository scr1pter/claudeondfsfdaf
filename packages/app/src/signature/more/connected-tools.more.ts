// More › Connected tools: shown while the connected workspace is on. Today its screen lives in Settings, under Agents,
// so the row opens that page until the Connections screen unit takes this file over.
import { sidebarFacts } from "../data/sidebar-facts"
import { defineMoreRow } from "../registry/more"

export default defineMoreRow({
  id: "connected-tools",
  label: "vxs.sidebar.more.connectedTools",
  glyph: "connected",
  order: 50,
  visible: () => sidebarFacts().connected === true,
  open: (ctx) => ctx.bridge.open.settings("subagents"),
})
