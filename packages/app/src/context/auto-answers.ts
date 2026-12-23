// Whether this window's auto-accept answers a permission request, by request id. Set as soon as it starts deciding,
// before the desktop is asked whether a paired phone started the request's turn, and settled once its answer has been
// sent. A helper's "A helper needs you" phone alert waits for it, so an answer that lands after the alert's settle still
// sends nothing (Track B B09a).
const decisions = new Map<string, Promise<boolean>>()

export function trackAutoAnswer(requestID: string, decision: Promise<boolean>) {
  decisions.delete(requestID)
  decisions.set(
    requestID,
    decision.catch(() => false),
  )
  if (decisions.size > 1000) decisions.delete(decisions.keys().next().value!)
}

/** True once auto-accept has answered the request; false when it leaves the request to a person or never saw it. */
export function autoAnswered(requestID: string) {
  return decisions.get(requestID) ?? Promise.resolve(false)
}
