// Whether the tour may open by itself now. Its own file, so a test needs none of the app around it.
import type { Size } from "./geometry"

export function shouldStart(input: {
  wasWorking: boolean
  working: boolean
  /** The last reply finished with words, not with an error or a stop. */
  succeeded: boolean
  seen: boolean
  /** A subagent's session. */
  child: boolean
  /** A dialog, a menu, another overlay, or something waiting for the person's answer. */
  busy: boolean
  /** The message box holds something, or the person is in another field. */
  draft: boolean
  /** The window is on screen and in use. */
  visible: boolean
  viewport: Size
}) {
  if (!input.wasWorking || input.working || !input.succeeded) return false
  if (input.seen || input.child || input.busy || input.draft || !input.visible) return false
  return input.viewport.width >= 768 && input.viewport.height >= 480
}
