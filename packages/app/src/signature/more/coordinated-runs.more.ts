// More › Coordinated runs: shown only once a coordinated run exists (today's rule). The meta is "N running" while any
// run is going, otherwise the total. A discarded run is gone, so it is not counted. Opens the drawer
// (overlays/coordinated-runs.overlay.tsx) through its door.
import { sidebarFacts } from "../data/sidebar-facts"
import { defineMoreRow } from "../registry/more"
import type { FrameContext } from "../registry/context"
import { runWorking, shownRuns } from "../screens/workflows/runs/model"
import type { MoreRowDetail } from "../sidebar/menus/more-details"

const runs = (ctx: FrameContext) => {
  const shown = shownRuns(ctx.bridge.swarmRuns())
  if (shown.length) return { total: shown.length, running: shown.filter(runWorking).length }
  return sidebarFacts().runs ?? { total: 0, running: 0 }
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
