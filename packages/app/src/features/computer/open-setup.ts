import { createComponent } from "solid-js"
import type { Computer } from "@vectordevai/schema/computer"
import type { useDialog } from "@vectordevai/ui/context/dialog"
import { hasDoor, openDoor } from "@/signature/frame/doors"
import type { ComputerSendGate } from "./send-gate"
import type { InputCheckNext } from "./input-check"

/**
 * Opens onboarding for a draft that stays in the composer, or only the mouse and keyboard check when that is all that
 * is missing. It passes no example handler, so Try it never replaces the pill draft the user is setting up for;
 * Finish only turns Hands on.
 */
export async function openComputerSetup(
  dialog: ReturnType<typeof useDialog>,
  computer: Computer.ComputerPlatform,
  options: {
    active?: () => boolean
    onFinished?: () => void
    target?: ComputerSendGate.SetupTarget
    /** What the person does once the mouse and keyboard check has passed; by default, send again. */
    next?: InputCheckNext
  } = {},
) {
  if (options.target === "input") {
    const { showComputerInputCheck } = await import("./input-check")
    if (options.active && !options.active()) return
    showComputerInputCheck(dialog, computer, options.next ?? "send")
    return
  }
  if (options.target === "shortcut" || options.target === "training")
    return openComputerShortcut(dialog, options.active)
  const { showComputerOnboarding } = await import("./onboarding")
  if (options.active && !options.active()) return
  showComputerOnboarding(dialog, { computer, onFinished: options.onFinished })
}

/** Settings at Hands, scrolled to the rows where the Stop shortcut is changed, and which models see the screen. */
export function openComputerShortcut(dialog: ReturnType<typeof useDialog>, active?: () => boolean) {
  // The new Settings is a page: the dialog this was asked from would stay on top of it. Today's replaces it.
  if (hasDoor("settings", "hands")) dialog.close()
  openDoor("settings", { rest: "hands/vxs.settings.hands.working" }, async () => {
    const { DialogSettings } = await import("@/components/settings-v2/dialog-settings-v2")
    if (active && !active()) return
    dialog.show(() => createComponent(DialogSettings, { section: "computer" }))
  })
}

/** The paused run's own check: afterwards the person still presses Resume. */
export async function openComputerInputCheck(
  dialog: ReturnType<typeof useDialog>,
  computer: Computer.ComputerPlatform,
) {
  const { showComputerInputCheck } = await import("./input-check")
  showComputerInputCheck(dialog, computer, "resume")
}
