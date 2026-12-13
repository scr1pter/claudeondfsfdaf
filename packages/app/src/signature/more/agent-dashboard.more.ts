// More › Agent Dashboard. Opens today's dashboard overlay until the Agent Dashboard screen unit takes this file over.
import { defineMoreRow } from "../registry/more"

export default defineMoreRow({
  id: "agent-dashboard",
  label: "vxs.sidebar.more.agentDashboard",
  glyph: "dashboard",
  order: 10,
  visible: () => true,
  open: (ctx) => ctx.bridge.open.agentDashboard(),
})
