// More › Connected tools (MAP 1 row 5): shown while the connected workspace is on. Today Connected tools live in
// Settings, so the row opens Settings until the Connections screen unit takes this file over with its stage place.
import { defineMoreRow } from "../registry/more"
import { moreData } from "../sidebar/menus/more-data"

export default defineMoreRow({
  id: "connected-tools",
  label: "vxs.sidebar.more.connectedTools",
  glyph: "connected",
  order: 50,
  visible: (ctx) => moreData(ctx).connections,
  open: (ctx) => ctx.bridge.open.settings(),
})
