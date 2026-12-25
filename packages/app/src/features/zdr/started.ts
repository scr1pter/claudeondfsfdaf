import { ZDR_STICKY_METADATA } from "@vectordevai/core/review/session-admission"

type Session = { parentID?: string; metadata?: Record<string, unknown> }

/**
 * Whether the engine holds a conversation to zero data retention for good: it, or one above it, has sent under it. The
 * engine marks the conversation itself, and goes on refusing it every model that is not Ready once the setting is off.
 */
export function startedUnderZdr(id: string | undefined, get: (id: string) => Session | undefined): boolean {
  const session = id ? get(id) : undefined
  if (!session) return false
  return session.metadata?.[ZDR_STICKY_METADATA] !== undefined || startedUnderZdr(session.parentID, get)
}
