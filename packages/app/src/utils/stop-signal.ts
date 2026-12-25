// Whether the person stopped a conversation while something still waited to go to it: a message whose chat is being read
// or whose mode the engine is being told, one steered from the queue, a button that goes on with a run. Kept outside the
// pages, because such a wait outlives the message box or the page it was started on.
const running = new Map<string, AbortController>()
const listeners = new Set<(sessionID: string) => void>()

/** Taken before the wait, and aborted once the conversation is stopped. Nothing goes out on an aborted one. */
export function stopSignal(sessionID: string) {
  const own = running.get(sessionID) ?? new AbortController()
  running.set(sessionID, own)
  return own.signal
}

/** Settles once the conversation is stopped, for a wait that ends then. */
export const stopped = (stop: AbortSignal) =>
  new Promise<undefined>((resolve) => {
    if (stop.aborted) return resolve(undefined)
    stop.addEventListener("abort", () => resolve(undefined), { once: true })
  })

/** Stop was pressed, or turns were taken back or restored: what waits now does not go later. */
export function stopWaits(sessionID: string) {
  // First, so that what holds on a stop does so before anything that waited is given up.
  listeners.forEach((listener) => listener(sessionID))
  const own = running.get(sessionID)
  running.delete(sessionID)
  own?.abort()
}

// A message that waits is only in memory, so every wait ends with its page: the words are back in their box, which is
// kept. Nobody pressed Stop, so the listeners hear nothing.
window.addEventListener("pagehide", () => {
  const waits = [...running.values()]
  running.clear()
  waits.forEach((own) => own.abort())
})

/** Told of every stop. The follow-up queue holds on it until the person resumes it. */
export function onStop(listener: (sessionID: string) => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
