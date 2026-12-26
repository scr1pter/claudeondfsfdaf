// A session list is read without the helpers (sessions another session started); they reach it as events. So after a
// reload a helper that waits for an answer is in no list, and the chat, which finds a helper's request by walking down
// the list, shows none.
import type { PermissionRequest, QuestionRequest, Session } from "@vectordevai/sdk/v2/client"
import { isInternalSession } from "@/utils/internal-sessions"

/**
 * The helpers that have an open permission or question, with the helpers above them: a list needs them all for the chat
 * to find the request. `unknown` are the sessions on the way up that this window has not read yet.
 */
export function askingHelpers(data: {
  info: Record<string, Session | undefined>
  permission: Record<string, PermissionRequest[] | undefined>
  question: Record<string, QuestionRequest[] | undefined>
}) {
  const helpers = new Map<string, Session>()
  const unknown = new Set<string>()
  const climb = (id: string): void => {
    const session = data.info[id]
    if (!session) return void unknown.add(id)
    if (!session.parentID || helpers.has(id) || session.time.archived || isInternalSession(session)) return
    helpers.set(id, session)
    climb(session.parentID)
  }
  ;[...Object.entries(data.permission), ...Object.entries(data.question)]
    .filter(([, items]) => items?.length)
    .forEach(([id]) => climb(id))
  return { helpers: [...helpers.values()], unknown: [...unknown] }
}
