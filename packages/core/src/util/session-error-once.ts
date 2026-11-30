// The engine reports a prompt it refuses twice: in the reply to the request that sent it, and as the session's error
// for whoever watches the session. The two come over different connections, so either can arrive first. Each toast
// for one asks here first, and the second of the pair is not shown.
const PAIR_MS = 10_000
const shown = new Map<string, { from: "reply" | "event"; at: number }>()

/** Whether to show a session's error that arrived `from` one channel: not when the other just showed the same text. */
export function showSessionErrorOnce(from: "reply" | "event", sessionID: string, text: string, now = Date.now()) {
  for (const [key, item] of shown) if (now - item.at > PAIR_MS) shown.delete(key)
  const key = JSON.stringify([sessionID, text.trim()])
  const other = shown.get(key)
  if (other && other.from !== from) {
    shown.delete(key)
    return false
  }
  shown.set(key, { from, at: now })
  return true
}
