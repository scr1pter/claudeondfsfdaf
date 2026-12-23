// Getting started opens by itself once: on Home, about 600 ms after a first start, as today's checklist does
// (pages/layout-new.tsx). It never opens over the quick tour, another overlay or a dialog; it waits until they are gone.
// Closing it in any way counts as seen; a dialog that took its place does not.
import { useDialog } from "@vectordevai/ui/context/dialog"
import { createEffect, createSignal, onCleanup, untrack } from "solid-js"
import { readOnboardingFlags, setOnboardingFlag, type OnboardingFlags } from "@/features/onboarding/onboarding-progress"
import { openSignatureOverlay, openSignatureOverlays } from "../../frame/overlays"
import type { FrameContext } from "../../registry/context"

const DELAY = 600

export const isFirstStart = (flags: OnboardingFlags) => !flags.tour && !flags.dismissed && !flags.taskCompleted

/** `tour` is the flag that keeps the first run from opening by itself again, in both designs. */
export const markFirstStartSeen = () => setOnboardingFlag("tour")

export function openOnFirstStart(ctx: FrameContext) {
  if (ctx.pathname() !== "/" || !isFirstStart(readOnboardingFlags())) return
  const dialog = useDialog()
  const [due, setDue] = createSignal(false)
  const timer = setTimeout(() => setDue(true), DELAY)
  onCleanup(() => clearTimeout(timer))
  createEffect(() => {
    if (!due() || ctx.pathname() !== "/" || dialog.active || openSignatureOverlays().length > 0) return
    untrack(() => {
      setDue(false)
      if (isFirstStart(readOnboardingFlags())) openSignatureOverlay("getting-started")
    })
  })
}
