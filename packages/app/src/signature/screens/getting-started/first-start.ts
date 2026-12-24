// Getting started does not open by itself in the redesign: a first start lands on New session, whose "Get set up" card
// has the same three steps (signature/session/setup-card.tsx). It stays under More. Closing it in any way counts as
// seen, so today's checklist does not open by itself either once the redesign is turned off.
import { setOnboardingFlag, type OnboardingFlags } from "@/features/onboarding/onboarding-progress"

export const isFirstStart = (flags: OnboardingFlags) => !flags.tour && !flags.dismissed && !flags.taskCompleted

/** `tour` is the flag that keeps the first run from opening by itself again, in both designs. */
export const markFirstStartSeen = () => setOnboardingFlag("tour")
