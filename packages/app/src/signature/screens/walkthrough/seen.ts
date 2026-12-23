// Whether the quick tour was finished or skipped. Kept in memory too, so a full or unreadable localStorage shows the
// tour once per run of the app at most.
import { readOnboardingFlags, setOnboardingFlag } from "@/features/onboarding/onboarding-progress"

const run = { seen: false }

export const tourSeen = () => run.seen || readOnboardingFlags()["tour-signature"] === true

export function markTourSeen() {
  run.seen = true
  setOnboardingFlag("tour-signature")
}
