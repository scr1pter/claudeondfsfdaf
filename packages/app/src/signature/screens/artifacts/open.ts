import { createEffect, createRoot, createSignal, untrack } from "solid-js"
import type { FrameContext } from "../../registry/context"

export type ArtifactRequest = {
  id: string
  /** `card`: a report opened from its card in the chat, which shows neither Back nor the pager. */
  from?: "card"
  /** What the full-screen list was asked to do, which needs the session's file tabs, message box or sources drawer. */
  then?: SessionStep
  /** The session whose pane is to take it; whichever is open when left out. */
  sessionID?: string
  /** The citation behind `sources`. */
  cited?: Cited
}
export type Cited = { source: string; note: string }
export type SessionStep = "open" | "chat" | "sources"

const COMMAND = "panels.open.artifacts"
const [request, setRequest] = createSignal<ArtifactRequest>()

/** The artifact something outside the pane asked for. The pane takes it once, whenever it mounts. */
export const requestedArtifact = request

export function clearRequestedArtifact() {
  setRequest(undefined)
}

// A request nobody took would otherwise be done much later, when its session's pane happens to open.
const EXPIRES = 15_000
function ask(input: ArtifactRequest) {
  setRequest(input)
  setTimeout(() => request() === input && setRequest(undefined), EXPIRES)
}
const waiting = { stop: undefined as (() => void) | undefined }

/**
 * True when the Artifacts pane can open here and draws this kind of artifact. A card in the chat asks before it opens,
 * and falls back to its own way when false.
 */
export function canShowArtifact(ctx: Pick<FrameContext, "has">, id: string) {
  return ctx.has(COMMAND) && /^(?:report|shot|file|page):./.test(id)
}

/**
 * Opens the Artifacts pane at one artifact: `report:<runID>`, `shot:<partID>`, or any id core's `collect` gives.
 * False when the pane cannot open here (no session, a narrow window).
 */
export function openArtifact(ctx: Pick<FrameContext, "has" | "trigger">, id: string, from?: "card") {
  if (!ctx.has(COMMAND)) return false
  ask({ id, from })
  ctx.trigger(COMMAND)
  return true
}

/** Goes to the artifact's session, opens it in the pane there, and finishes what was asked for, if anything was. */
export function openInSession(
  ctx: Pick<FrameContext, "has" | "trigger" | "navigate" | "pathname">,
  input: { href: string; sessionID: string; id: string; then?: SessionStep; cited?: Cited },
) {
  waiting.stop?.()
  ctx.navigate(input.href)
  // The caller's screen is gone by the time the session is there, so this lives on its own until then.
  createRoot((dispose) => {
    const timer = setTimeout(dispose, EXPIRES)
    waiting.stop = () => {
      clearTimeout(timer)
      dispose()
    }
    createEffect(() => {
      if (!ctx.pathname().endsWith(`/session/${input.sessionID}`) || !ctx.has(COMMAND)) return
      clearTimeout(timer)
      // Once: what opening the pane reads on the way must not run this again.
      untrack(() => {
        ask({ id: input.id, then: input.then, sessionID: input.sessionID, cited: input.cited })
        ctx.trigger(COMMAND)
      })
      queueMicrotask(dispose)
    })
  })
}
