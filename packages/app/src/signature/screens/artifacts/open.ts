import { createSignal } from "solid-js"
import type { FrameContext } from "../../registry/context"

export type ArtifactRequest = {
  id: string
  /** `card`: a report opened from its card in the chat, which shows neither Back nor the pager. */
  from?: "card"
}

const COMMAND = "panels.open.artifacts"
const [request, setRequest] = createSignal<ArtifactRequest>()

/** The artifact something outside the pane asked for. The pane takes it once, whenever it mounts. */
export const requestedArtifact = request

export function clearRequestedArtifact() {
  setRequest(undefined)
}

/**
 * Opens the Artifacts pane at one artifact: `report:<runID>`, `shot:<partID>`, or any id core's `collect` gives.
 * False when the pane cannot open here (no session, a narrow window).
 */
export function openArtifact(ctx: Pick<FrameContext, "has" | "trigger">, id: string, from?: "card") {
  if (!ctx.has(COMMAND)) return false
  setRequest({ id, from })
  ctx.trigger(COMMAND)
  return true
}
