// More › Getting started: the three first steps (connect a model, open a repository, finish a first task), shown
// until all are done or the person hides the checklist. Opens today's checklist until its screen unit takes this over.
import { readOnboardingFlags } from "@/features/onboarding/onboarding-progress"
import { defineMoreRow } from "../registry/more"
import type { FrameContext } from "../registry/context"
import type { MoreRowDetail } from "../sidebar/menus/more-details"

const TOTAL = 3

/** Steps done, from what the frame can see: a verified provider, an open repository, a finished first task. */
function done(ctx: FrameContext) {
  const flags = readOnboardingFlags()
  return [flags.providerVerified, ctx.bridge.projectName(), flags.taskCompleted].filter(Boolean).length
}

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
