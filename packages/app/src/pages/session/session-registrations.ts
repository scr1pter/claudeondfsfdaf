// What the session timeline draws through session-ui's registries, registered once when this module loads. The side
// panel's module used to do this as a side effect; it lives here so the panel host can be split or swapped without
// the chips and cards silently disappearing (SESSION 8.4). `pages/session.tsx` imports this file for its effect.
import { registerConnectFindingsCard } from "@/features/connect/findings-card"
import { registerLearnedChip } from "@/features/memory/learned-chip"
import { registerWorkflowChip } from "@/features/memory/workflow-chip"
import { registerResearchReportCard } from "@/features/research/report-card"
import { registerSessionMemory } from "@/signature/screens/brain/in-session"
import { registerPlanRow } from "@/signature/screens/plan/plan-rows"
import { registerArtifactRows } from "@/signature/screens/artifacts/from-chat"
import { registerBrowserRow } from "@/signature/screens/browser/transcript-row"

// The session timeline draws a research report as the app's report card, with its chips and actions.
registerResearchReportCard()
// Under a reply, what Vector learned from the request it answers, with Undo.
registerLearnedChip()
// Under a reply a learned workflow default shaped, what it changed and why.
registerWorkflowChip()
// The same two, and what Vector used from memory, in the new design only.
registerSessionMemory()
registerConnectFindingsCard()
// Where Vector wrote a plan, the "Plan" row (U44).
registerPlanRow()
// A browser call as what Vector did and where, in the new design only.
registerBrowserRow()
// With the Signature shell on, "Open in Artifacts" on the rows that made one. After the others, so it wraps their rows.
registerArtifactRows()
