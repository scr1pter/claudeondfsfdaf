// A half-written automation, kept for as long as the window is open: the sidebar stays beside the form, and one click
// there leaves the screen. Only Create and Cancel end it.
import type { Recurrence } from "@/features/scheduled/schedule-model"

export type AutomationDraft = {
  title: string
  prompt: string
  /** By repository, as the form keeps it. */
  picked: Record<string, { directory: string; sessionId: string }>
  kind: Recurrence["kind"]
  weekday: number
  /** What stands in the two typed fields, understood or not. */
  time: string
  moment: string
}

const kept: { draft?: AutomationDraft & { written: boolean } } = {}

export const keepDraft = (draft: typeof kept.draft) => void (kept.draft = draft)

/** The draft goes to the form that opens with it; leaving that one keeps it again. */
export function takeDraft() {
  const draft = kept.draft
  keepDraft(undefined)
  return draft
}
