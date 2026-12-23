// More › Coordinated runs: shown once a coordinated run or an agent workspace exists: the drawer behind it lists both,
// and is the way to review, merge or discard a finished agent. The meta is "N running" while any
// run is going, otherwise the total. A discarded run is gone, so it is not counted. Opens the drawer
// (overlays/coordinated-runs.overlay.tsx) through its door.
import { sidebarFacts } from "../data/sidebar-facts"
import { defineMoreRow } from "../registry/more"
import type { FrameContext } from "../registry/context"
import { openWorkspaces, runWorking, shownRuns } from "../screens/workflows/runs/model"
import type { MoreRowDetail } from "../sidebar/menus/more-details"

const runs = (ctx: FrameContext) => {
  const shown = shownRuns(ctx.bridge.swarmRuns())
  if (shown.length) return { total: shown.length, running: shown.filter(runWorking).length }
  return sidebarFacts().runs ?? { total: 0, running: 0 }
}

/** The agents the drawer lists: a merged or discarded one is not there. */
const agents = (ctx: FrameContext) => openWorkspaces(ctx.bridge.workspaceItems(), ctx.bridge.parallelRecords()).length

function meta(ctx: FrameContext) {
  const current = runs(ctx)
  if (!current.total)
    return agents(ctx) === 1
      ? ctx.t("vxs.sidebar.more.coordinatedRuns.agent")
      : ctx.t("vxs.sidebar.more.coordinatedRuns.agents", { count: agents(ctx) })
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
  visible: (ctx) => runs(ctx).total > 0 || agents(ctx) > 0,
  open: (ctx) => ctx.bridge.open.coordinatedRuns(),
})
