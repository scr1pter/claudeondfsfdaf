// More › MCP (MAP 1 row 3), after a separator. Opens today's MCP dialog (it says "Open a repository first" when none
// is open) until the MCP screen unit takes this file over.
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
