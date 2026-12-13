// More › MCP. Opens today's MCP dialog (it says "Open a repository first" by itself) until Connections takes it over.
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
