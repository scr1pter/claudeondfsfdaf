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
  /** Run in GitHub Actions was ticked. */
  github: boolean
  /** The pull request for it was being opened, and nobody saw how that ended. */
  unsure: boolean
  /** Repositories whose picked session went away; the form says so. */
  gone: string[]
}

type Kept = AutomationDraft & {
  written: boolean
  /** Create was pressed, and the scheduler had not answered: whether it made the automation. */
  sent?: Promise<boolean>
}

const kept: { draft?: Kept } = {}

export const keepDraft = (draft?: Kept) => void (kept.draft = draft)

/** The draft goes to the form that opens with it; leaving that one keeps it again. */
export function takeDraft() {
  const draft = kept.draft
  keepDraft(undefined)
  return draft
}
