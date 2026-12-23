// The pure rules behind the shared session actions (session-actions.ts) and the header state
// (use-session-header-state.ts): no contexts, so they are tested on their own.

export type TranscriptView = "normal" | "verbose"

/** Verbose shows reasoning summaries and opens shell and edit rows; anything less reads as Normal. */
export function transcriptView(input: { reasoning: boolean; shell: boolean; edits: boolean }): TranscriptView {
  return input.reasoning && input.shell && input.edits ? "verbose" : "normal"
}

/** A session and every session under it (subagents of subagents included), which leave the list together. */
export function sessionTreeIDs(sessions: readonly { id: string; parentID?: string }[], sessionID: string) {
  const removed = new Set<string>([sessionID])
  const byParent = new Map<string, string[]>()
  for (const item of sessions) {
    if (!item.parentID) continue
    byParent.set(item.parentID, [...(byParent.get(item.parentID) ?? []), item.id])
  }
  const stack = [sessionID]
  while (stack.length) {
    const parentID = stack.pop()
    if (!parentID) continue
    for (const child of byParent.get(parentID) ?? []) {
      if (removed.has(child)) continue
      removed.add(child)
      stack.push(child)
    }
  }
  return removed
}

/**
 * What leaves the list when a session is archived: the session and its helpers, except a helper that still works or
 * waits for an answer (`busy`) and the helpers between it and the session. The chat finds a helper's request by walking
 * down the list, so without them an open question would be lost until the next reload.
 */
export function archivedTreeIDs(
  sessions: readonly { id: string; parentID?: string }[],
  sessionID: string,
  busy: (id: string) => boolean,
) {
  return new Set(
    [...sessionTreeIDs(sessions, sessionID)].filter(
      (id) => id === sessionID || ![...sessionTreeIDs(sessions, id)].some(busy),
    ),
  )
}

/** The session to show after one leaves the list: the next one, else the one before it. */
export function sessionAfterRemoval<T extends { id: string }>(sessions: readonly T[], sessionID: string) {
  const index = sessions.findIndex((s) => s.id === sessionID)
  return index === -1 ? undefined : (sessions[index + 1] ?? sessions[index - 1])
}

export type SessionActivity = { status: "testing" | "working" | "ready"; label: string }

/** The header's status word: a running verification wins over a working agent. */
export function sessionActivity(input: { testing: boolean; working: boolean }): SessionActivity {
  if (input.testing) return { status: "testing", label: "Testing" }
  if (input.working) return { status: "working", label: "Agent working" }
  return { status: "ready", label: "Ready" }
}
