// Getting started opens by itself once: on Home, about 600 ms after a first start, as today's checklist does
// (pages/layout-new.tsx). It never opens over the quick tour, another overlay or a dialog; it waits until they are gone.
// Closing it in any way counts as seen; a dialog that took its place does not. Someone who has begun a message is left
// alone until the next start.
import { useDialog } from "@vectordevai/ui/context/dialog"
import { createEffect, createSignal, onCleanup, untrack } from "solid-js"
import { readOnboardingFlags, setOnboardingFlag, type OnboardingFlags } from "@/features/onboarding/onboarding-progress"
import { openSignatureOverlay, openSignatureOverlays } from "../../frame/overlays"
import type { FrameContext } from "../../registry/context"

const DELAY = 600
const PROMPT = '[data-vxs-prompt] [data-component="prompt-input"]'
/** Home goes on to a new session at once, most often before the wait is over (signature/session/home.tsx). */
const HOME = ["/", "/new-session"]

export const isFirstStart = (flags: OnboardingFlags) => !flags.tour && !flags.dismissed && !flags.taskCompleted

/** `tour` is the flag that keeps the first run from opening by itself again, in both designs. */
export const markFirstStartSeen = () => setOnboardingFlag("tour")

export function openOnFirstStart(ctx: FrameContext) {
  if (!HOME.includes(ctx.pathname()) || !isFirstStart(readOnboardingFlags())) return
  const dialog = useDialog()
  const [due, setDue] = createSignal(false)
  const timer = setTimeout(() => setDue(true), DELAY)
  onCleanup(() => clearTimeout(timer))
  createEffect(() => {
    if (!due() || !HOME.includes(ctx.pathname()) || dialog.active || openSignatureOverlays().length > 0) return
    untrack(() => {
      setDue(false)
      if (document.querySelector(PROMPT)?.textContent?.trim()) return
      if (isFirstStart(readOnboardingFlags())) openSignatureOverlay("getting-started")
    })
  })
}
