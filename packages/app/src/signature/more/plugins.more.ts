// More › Plugins: the Plugins dialog over the Connections screen, through its door (frame/doors.ts).
import { defineMoreRow } from "../registry/more"

export default defineMoreRow({
  id: "plugins",
  label: "vxs.sidebar.more.plugins",
  glyph: "plugin",
  order: 40,
  visible: () => true,
  open: (ctx) => ctx.bridge.open.plugins(),
})
