// More › Getting started: the three first steps (connect a model, open a repository, finish a first task), shown
// until all are done or the person hides the checklist. Opens today's checklist until its screen unit takes this over.
import { readOnboardingFlags } from "@/features/onboarding/onboarding-progress"
import { defineMoreRow } from "../registry/more"
import type { FrameContext } from "../registry/context"
import type { MoreRowDetail } from "../sidebar/menus/more-details"

/** Steps done and steps in all, as today's checklist counts them. */
const done = (ctx: FrameContext) => ctx.bridge.gettingStarted.done()
const total = (ctx: FrameContext) => ctx.bridge.gettingStarted.steps().length

/** The row's "2/3", tooltip and progress ring, drawn by the More menu (sidebar/menus/more-details.ts). */
export const gettingStartedDetail: MoreRowDetail = {
  meta: (ctx) => `${done(ctx)}/${total(ctx)}`,
  tip: (ctx) => ctx.t("vxs.sidebar.more.gettingStarted.tip", { done: done(ctx), total: total(ctx) }),
  progress: (ctx) => done(ctx) / total(ctx),
}

export default defineMoreRow({
  id: "getting-started",
  label: "vxs.sidebar.more.gettingStarted",
  glyph: "progress-ring",
  order: 60,
  sepBefore: true,
  visible: (ctx) => !readOnboardingFlags().dismissed && done(ctx) < total(ctx),
  open: (ctx) => ctx.bridge.open.gettingStarted(),
})
