// Whether the person stopped a conversation while something still waited to go to it: a message whose chat is being read
// or whose mode the engine is being told, one steered from the queue, a button that goes on with a run. Kept outside the
// pages, because such a wait outlives the message box or the page it was started on.
const running = new Map<string, AbortController>()

/** Taken before the wait, and aborted once the conversation is stopped. Nothing goes out on an aborted one. */
export function stopSignal(sessionID: string) {
  const own = running.get(sessionID) ?? new AbortController()
  running.set(sessionID, own)
  return own.signal
}

/** Stop was pressed, or turns were taken back or restored: what waits now does not go later. */
export function stopWaits(sessionID: string) {
  const own = running.get(sessionID)
  running.delete(sessionID)
  own?.abort()
}
