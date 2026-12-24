import type { Message, Part } from "@vectordevai/sdk/v2"
import { isInternalSession } from "@/utils/internal-sessions"

export function createNotificationEventGate(limit = 500) {
  const seen = new Set<string>()

  return (id?: string) => {
    if (!id) return true
    if (seen.has(id)) return false

    seen.add(id)
    if (seen.size <= limit) return true

    const oldest = seen.values().next().value
    if (oldest) seen.delete(oldest)
    return true
  }
}

/** Admits a text once per `windowMs`: every folder's engine instance reports the same failed plugin on its own. */
export function createRepeatGate(windowMs: number) {
  const admitted = new Map<string, number>()

  return (text: string, now = Date.now()) => {
    for (const [key, at] of admitted) if (now - at >= windowMs) admitted.delete(key)
    if (admitted.has(text)) return false

    admitted.set(text, now)
    return true
  }
}

/**
 * Whether the person is looking at what an event is about: its session or, for one of no session such as a plugin that
 * failed to load, its project.
 */
export function eventInView(
  view: { active: boolean; directory: string | undefined; session: string | undefined },
  directory: string,
  sessionID: string | undefined,
) {
  if (!view.active) return false
  if (view.directory && directory !== view.directory) return false
  return !sessionID || sessionID === view.session
}

/**
 * Whether the person ended the last run, with Stop anywhere or at a question of the computer tool, so that nothing calls it
 * finished.
 */
export function stoppedByPerson(messages: readonly Message[] | undefined, parts: Record<string, Part[] | undefined>) {
  const last = messages?.findLast((message) => message.role === "assistant")
  if (last?.role !== "assistant") return false
  return (
    last.error?.name === "MessageAbortedError" ||
    !!parts[last.id]?.some(
      (part) =>
        part.type === "tool" &&
        part.tool === "computer" &&
        part.state.status === "completed" &&
        part.state.metadata.ended === true,
    )
  )
}

export function sessionNotificationAllowed(
  sessionID: string | undefined,
  session: { internal?: string; parentID?: string; title?: string | null } | undefined,
) {
  // Global errors have no session to resolve. Session errors must establish visibility before making noise:
  // reconnect lookups can fail for a hidden helper, whose result belongs only to the surface that launched it.
  if (!sessionID) return true
  return Boolean(session && !session.parentID && !isInternalSession(session))
}
