// More › Coordinated runs: shown only once a coordinated run exists (today's rule). The meta is "N running" while any
// run is going, otherwise the total. Opens today's drawer until the Workflows screen unit takes this file over.
import { sidebarFacts } from "../data/sidebar-facts"
import { defineMoreRow } from "../registry/more"
import type { FrameContext } from "../registry/context"
import type { MoreRowDetail } from "../sidebar/menus/more-details"

const runs = (ctx: FrameContext) => {
  const live = ctx.bridge.coordinatedRuns()
  return live.total > 0 ? live : (sidebarFacts().runs ?? live)
}

function meta(ctx: FrameContext) {
  const current = runs(ctx)
  if (current.running > 0) return ctx.t("vxs.sidebar.more.coordinatedRuns.running", { count: current.running })
  return String(current.total)
}

/** The row's meta and tooltip, drawn by the More menu (sidebar/menus/more-details.ts). */
export const coordinatedRunsDetail: MoreRowDetail = {
  meta,
  tip: (ctx) => `${ctx.t("vxs.sidebar.more.coordinatedRuns")} · ${meta(ctx)}`,
}

export default defineMoreRow({
  id: "coordinated-runs",
  label: "vxs.sidebar.more.coordinatedRuns",
  glyph: "runs",
  order: 20,
  visible: (ctx) => runs(ctx).total > 0,
  open: (ctx) => ctx.bridge.open.coordinatedRuns(),
})
