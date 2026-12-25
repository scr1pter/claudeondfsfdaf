/**
 * Why the launcher starts nothing. Separate agents and coordinated runs work on the engine's second session API, which
 * refuses a conversation held to zero data retention whatever the model (ReviewSessionAdmission), so no choice of one
 * would help.
 */
export const LAUNCH_OFF_IN_ZDR = {
  on: "Separate agents and coordinated runs don't start while zero data retention is on.",
  started:
    "Separate agents and coordinated runs don't start from a conversation that began under zero data retention. Start them from another one.",
}

/** `started`: the conversation they would belong to began under it, which holds what works for it for good. */
export function launchOffInZdr(zdr: { enabled: boolean | undefined; started: boolean }) {
  if (zdr.enabled) return LAUNCH_OFF_IN_ZDR.on
  return zdr.started ? LAUNCH_OFF_IN_ZDR.started : undefined
}
