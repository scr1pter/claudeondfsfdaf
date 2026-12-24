// More › MCP: the MCPs dialog over the Connections screen, through its door (frame/doors.ts).
import { defineMoreRow } from "../registry/more"

export default defineMoreRow({
  id: "mcp",
  label: "vxs.sidebar.more.mcp",
  glyph: "mcp",
  order: 30,
  sepBefore: true,
  visible: () => true,
  open: (ctx) => ctx.bridge.open.mcp(),
})
