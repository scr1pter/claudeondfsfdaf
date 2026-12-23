// More › Getting started: the three first steps (connect a model, open a repository, finish a first task), shown
// until all are done or the person hides them. The dialog is overlays/getting-started.overlay.tsx.
import { readOnboardingFlags } from "@/features/onboarding/onboarding-progress"
import { defineMoreRow } from "../registry/more"
import type { FrameContext } from "../registry/context"
import type { MoreRowDetail } from "../sidebar/menus/more-details"

const TOTAL = 3

/** Steps done, as the dialog counts them (pages/layout-new.tsx). */
const done = (ctx: FrameContext) => ctx.bridge.gettingStarted.done()

/** The row's "2/3", tooltip and progress ring, drawn by the More menu (sidebar/menus/more-details.ts). */
export const gettingStartedDetail: MoreRowDetail = {
  meta: (ctx) => `${done(ctx)}/${TOTAL}`,
  tip: (ctx) => ctx.t("vxs.sidebar.more.gettingStarted.tip", { done: done(ctx), total: TOTAL }),
  progress: (ctx) => done(ctx) / TOTAL,
}

export default defineMoreRow({
  id: "getting-started",
  label: "vxs.sidebar.more.gettingStarted",
  glyph: "progress-ring",
  order: 60,
  sepBefore: true,
  visible: (ctx) => !readOnboardingFlags().dismissed && done(ctx) < TOTAL,
  open: (ctx) => ctx.bridge.open.gettingStarted(),
})
