// Plan: the steps Vector writes in Plan mode, and how far a run of them is. The badge ("2/5" while it runs, a dot while
// it waits for the person) goes here once panel definitions have a `badge` field (U07B.2).
import { definePanel } from "../registry/panels"
import { PlanPane } from "../screens/plan/plan-pane"

export default definePanel({
  id: "plan",
  label: "vxs.plan.title",
  glyph: "checklist",
  shortcut: "mod+alt+3",
  order: 30,
  canOpen: (ctx) => !!ctx.session,
  render: (ctx) => <PlanPane session={() => ctx.session} />,
})
