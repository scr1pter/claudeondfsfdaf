// More › Coordinated runs (MAP 1 row 2): shown once a coordinated run exists; "2 running" while any runs, else the
// total. Opens today's runs view until the Coordinated runs drawer unit takes this file over.
import { defineMoreRow } from "../registry/more"
import { moreData, withExtras } from "../sidebar/menus/more-data"

export default withExtras(
  defineMoreRow({
    id: "coordinated-runs",
    label: "vxs.sidebar.more.coordinatedRuns",
    glyph: "runs",
    order: 20,
    visible: (ctx) => moreData(ctx).runs.total > 0,
    open: (ctx) => ctx.bridge.open.coordinatedRuns(),
  }),
  {
    meta: (ctx) => {
      const runs = moreData(ctx).runs
      return runs.running > 0 ? ctx.t("vxs.sidebar.more.coordinatedRuns.running", { count: runs.running }) : String(runs.total)
    },
    tip: (ctx) => {
      const runs = moreData(ctx).runs
      return runs.running > 0 ? ctx.t("vxs.sidebar.more.coordinatedRuns.tip", { count: runs.running }) : undefined
    },
  },
)
