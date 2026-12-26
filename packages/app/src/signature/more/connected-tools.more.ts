// More › Connected tools: the Connections screen. Shown while the connected workspace is on, and while this computer
// keeps a Vercel or Supabase account of an earlier version, or cannot tell: that screen is where it can be disconnected.
import { sidebarFacts } from "../data/sidebar-facts"
import { defineMoreRow } from "../registry/more"

export default defineMoreRow({
  id: "connected-tools",
  label: "vxs.sidebar.more.connectedTools",
  glyph: "connected",
  order: 50,
  visible: () => sidebarFacts().connected === true || sidebarFacts().accounts === true,
  open: (ctx) => ctx.openPlace("connections"),
})
