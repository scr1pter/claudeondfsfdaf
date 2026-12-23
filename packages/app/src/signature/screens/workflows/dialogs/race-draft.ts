// What was typed and chosen for a race that has not started, by session. The model list can put another dialog in the
// race's place ("Connect provider", a plan for a locked model), and Escape closes it: opened again, it is all there.
// It lives as long as the window.
import type { RaceLane } from "@/features/race/create-race"

type Draft = Record<"prompt" | RaceLane, string>

const drafts = new Map<string, Draft>()

export const raceDraft = {
  read: (sessionID: string) => drafts.get(sessionID),
  /** All that the dialog shows, so that a draft never mixes two races. */
  edit: (sessionID: string, draft: Draft) => void drafts.set(sessionID, draft),
  /** Takes the draft away while its race starts. What it gives back returns it if the start was refused. */
  take: (sessionID: string) => {
    const draft = drafts.get(sessionID)
    drafts.delete(sessionID)
    // A newer one is what the person wrote meanwhile.
    return () => void (draft && !drafts.has(sessionID) && drafts.set(sessionID, draft))
  },
}
