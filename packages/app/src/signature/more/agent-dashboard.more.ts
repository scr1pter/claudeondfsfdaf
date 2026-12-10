// More › Agent Dashboard (MAP 1 row 1). Opens today's Agent Dashboard overlay until the Agent Dashboard screen unit
// takes this file over and opens its stage place.
import { defineMoreRow } from "../registry/more"

export default defineMoreRow({
  id: "agent-dashboard",
  label: "vxs.sidebar.more.agentDashboard",
  glyph: "dashboard",
  order: 10,
  visible: () => true,
  open: (ctx) => ctx.bridge.open.agentDashboard(),
})
