// A half-written automation, kept for as long as the window is open: the sidebar stays beside the form, and one click
// there leaves the screen. Only Create and Cancel end it.
import { createSignal } from "solid-js"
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

type Kept = {
  draft: AutomationDraft
  /** The form holds words of the person's own. */
  written: boolean
  /** Create was pressed, and the scheduler has not answered yet. */
  sending: boolean
}

const [kept, setKept] = createSignal<Kept>()

/** `sent`: whether the scheduler made it, when Create was pressed and the screen was left before the answer. */
export function keepDraft(draft: AutomationDraft, written: boolean, sent?: Promise<boolean>) {
  const mine = { draft, written, sending: !!sent }
  setKept(mine)
  void sent?.then((made) => {
    if (kept() === mine) setKept(made ? undefined : { ...mine, sending: false })
  })
}

/** The draft goes to the form that opens with it; leaving that one keeps it again. One still being sent stays. */
export function takeDraft() {
  const value = kept()
  if (!value || value.sending) return undefined
  setKept(undefined)
  return value
}
