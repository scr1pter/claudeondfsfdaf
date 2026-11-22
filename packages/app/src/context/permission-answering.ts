// The permission requests this app's auto-accept is answering (Track B B09a-1). A helper's wait for one of them needs
// nobody, however long the answer takes to reach the engine and clear the wait, so the paired phones hear nothing of it
// (helper-phone-alert.ts). Module-level: the notification context sits outside the permission context (app.tsx), so it
// cannot reach `usePermission()`. Bounded like the permission context's own answered list: at most 1,000 ids, each for
// an hour.

const LIMIT = 1_000
const TTL_MS = 60 * 60 * 1000

export function createAnsweringRegistry(input: { limit?: number; ttlMs?: number; now?: () => number } = {}) {
  const limit = input.limit ?? LIMIT
  const ttl = input.ttlMs ?? TTL_MS
  const now = input.now ?? Date.now
  // Oldest first: a mark moves its id to the end.
  const marked = new Map<string, number>()

  function prune(at: number) {
    for (const [id, time] of marked) {
      if (at - time < ttl) break
      marked.delete(id)
    }
    for (const id of marked.keys()) {
      if (marked.size <= limit) break
      marked.delete(id)
    }
  }

  return {
    mark(requestID: string) {
      const at = now()
      marked.delete(requestID)
      marked.set(requestID, at)
      prune(at)
    },
    has(requestID: string) {
      const at = marked.get(requestID)
      if (at === undefined) return false
      if (now() - at < ttl) return true
      marked.delete(requestID)
      return false
    },
    clear(requestID: string) {
      marked.delete(requestID)
    },
    size() {
      return marked.size
    },
  }
}

const registry = createAnsweringRegistry()

/** Auto-accept is about to answer this request; marked before the answer is sent. */
export const markAnswering = (requestID: string) => registry.mark(requestID)
/** Whether auto-accept is answering this request (marked within the last hour). */
export const isAnswering = (requestID: string) => registry.has(requestID)
/** Auto-accept's answer did not go: the request waits for a person again. */
export const clearAnswering = (requestID: string) => registry.clear(requestID)
