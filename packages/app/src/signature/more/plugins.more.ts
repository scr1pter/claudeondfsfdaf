// More › Plugins (MAP 1 row 4). Opens today's Plugins dialog until the Plugins screen unit takes this file over.
import { defineMoreRow } from "../registry/more"

export default defineMoreRow({
  id: "plugins",
  label: "vxs.sidebar.more.plugins",
  glyph: "plugin",
  order: 40,
  visible: () => true,
  open: (ctx) => ctx.bridge.open.plugins(),
})
