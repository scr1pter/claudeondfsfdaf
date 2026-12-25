import type { Platform } from "@/context/platform"

/**
 * Stop in a conversation stops this computer's mouse and keyboard before the engine is asked, for that conversation
 * alone, and its turn gets no computer again when the engine does not hear the abort.
 */
export function stopComputer(platform: Pick<Platform, "computer">, sessionID: string) {
  if (!platform.computer?.supported) return
  void platform.computer
    .command("stop", { sessionID })
    .catch((error) => console.error("[computer] the desktop could not stop this conversation's input", error))
}
