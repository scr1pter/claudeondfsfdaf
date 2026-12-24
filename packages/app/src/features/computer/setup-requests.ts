import type { Computer } from "@vectordevai/schema/computer"
import type { Platform } from "@/context/platform"

/** The browser's own window and the chat card over it are copies of the app; what a person must do is said once. */
export function setupListener(platform: Pick<Platform, "computer" | "surface">) {
  return !platform.surface && platform.computer?.supported ? platform.computer : undefined
}

/**
 * What main asks Vector's own window for: a banner button or a notification opens its fix, and a run that ended
 * because another app holds the Stop shortcut is said once, with the way to change it.
 */
export function listenForSetup(
  computer: Pick<Computer.ComputerPlatform, "onState" | "onSetupRequest">,
  input: { checkInput(): void; openShortcut(): void; shortcutTaken(): void },
  /** What was said already. Kept by the caller when it listens again for the same run. */
  said = { shortcut: false },
) {
  const stopState = computer.onState((state) => {
    const taken = state.problem === "stop_shortcut"
    if (taken && !said.shortcut) input.shortcutTaken()
    said.shortcut = taken
  })
  const stopRequests = computer.onSetupRequest?.((request) => {
    if (request === "check-input") input.checkInput()
    if (request === "stop-shortcut") input.openShortcut()
  })
  return () => {
    stopState()
    stopRequests?.()
  }
}
