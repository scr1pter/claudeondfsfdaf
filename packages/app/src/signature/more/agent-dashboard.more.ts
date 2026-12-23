// More › Agent Dashboard: the place in signature/places/agent-dashboard.place.tsx.
import { defineMoreRow } from "../registry/more"

export default defineMoreRow({
  id: "agent-dashboard",
  label: "vxs.sidebar.more.agentDashboard",
  glyph: "dashboard",
  order: 10,
  visible: () => true,
  open: (ctx) => ctx.openPlace("agent-dashboard"),
})
