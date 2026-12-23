import { createComponent } from "solid-js"
import type { Computer } from "@vectordevai/schema/computer"
import type { useDialog } from "@vectordevai/ui/context/dialog"
import type { ComputerSendGate } from "./send-gate"

/**
 * Opens onboarding for a draft that stays in the composer, or only the mouse and keyboard check when that is all that
 * is missing. It passes no example handler, so Try it never replaces the pill draft the user is setting up for;
 * Finish only turns Hands on.
 */
export async function openComputerSetup(
  dialog: ReturnType<typeof useDialog>,
  computer: Computer.ComputerPlatform,
  options: { active?: () => boolean; onFinished?: () => void; target?: ComputerSendGate.SetupTarget } = {},
) {
  if (options.target === "input") {
    const { showComputerInputCheck } = await import("./input-check")
    if (options.active && !options.active()) return
    showComputerInputCheck(dialog, computer, "send")
    return
  }
  if (options.target === "shortcut") return openComputerShortcut(dialog)
  const { showComputerOnboarding } = await import("./onboarding")
  if (options.active && !options.active()) return
  showComputerOnboarding(dialog, { computer, onFinished: options.onFinished })
}

/** Settings at Hands, where the Stop shortcut is changed. */
export async function openComputerShortcut(dialog: ReturnType<typeof useDialog>) {
  const { DialogSettings } = await import("@/components/settings-v2/dialog-settings-v2")
  dialog.show(() => createComponent(DialogSettings, { section: "computer" }))
}

/** The paused run's own check: afterwards the person still presses Resume. */
export async function openComputerInputCheck(
  dialog: ReturnType<typeof useDialog>,
  computer: Computer.ComputerPlatform,
) {
  const { showComputerInputCheck } = await import("./input-check")
  showComputerInputCheck(dialog, computer, "resume")
}
