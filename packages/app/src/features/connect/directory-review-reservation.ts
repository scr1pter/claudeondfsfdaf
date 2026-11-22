import type { Connect } from "@vectordevai/schema/connect"

/**
 * The shortest time the engine keeps replaying a settled request key: `REPLAY_MS` in the engine's
 * connect/directory-request.ts (24 h). A full directory or ledger may prune a settled key once that window has passed,
 * so a retry after it can start a new review. The app cannot import the engine, so this copies the conservative bound;
 * the engine counts from settlement, which is never earlier than `savedAt`.
 */
export const REPLAY_WINDOW_MS = 24 * 60 * 60 * 1000

/** How far ahead of this clock a saved time may be before the marker is refused as not this workspace's. */
const FUTURE_MS = 5 * 60 * 1000

/** An unpaid admission marker. A retry must keep the identity captured before its first POST. */
export function createDirectoryReviewReservation(input: {
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">
  key: string
  body: Omit<Connect.DirectoryReviewInput, "requestKey">
  requestKey: () => string
  /** The clock `savedAt` is written and checked with; tests pass their own. */
  now?: () => number
}) {
  const now = input.now ?? Date.now
  const read = () => {
    const raw = input.storage.getItem(input.key)
    if (raw === null) return
    const value: unknown = JSON.parse(raw)
    // A marker written before CN-10's age carries exactly three keys and reads as unknown age.
    const saved = value && typeof value === "object" && "savedAt" in value ? value.savedAt : undefined
    if (
      !value ||
      typeof value !== "object" ||
      !("requestKey" in value) ||
      typeof value.requestKey !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.requestKey) ||
      Object.keys(value).length !== ("savedAt" in value ? 4 : 3) ||
      ("savedAt" in value &&
        (typeof saved !== "number" || !Number.isSafeInteger(saved) || saved < 0 || saved > now() + FUTURE_MS)) ||
      !("target" in value) ||
      !("background" in value) ||
      JSON.stringify({ target: value.target, background: value.background }) !== JSON.stringify(input.body)
    )
      throw new Error("The saved review request does not match this workspace.")
    return {
      raw,
      input: { requestKey: value.requestKey, ...input.body },
      savedAt: typeof saved === "number" ? saved : undefined,
    }
  }
  // Capture a retained request when remounting too, before history or another view can change its marker.
  let retained = read()
  // Only the exact request this view captured is cleared; a marker another view wrote stays.
  const clear = () => {
    if (!retained || input.storage.getItem(input.key) !== retained.raw)
      throw new Error("The saved review request changed.")
    input.storage.removeItem(input.key)
    retained = undefined
  }
  const age = (at: number) => {
    const savedAt = retained?.savedAt
    return savedAt === undefined ? undefined : Math.max(0, at - savedAt)
  }
  return {
    pending: () => {
      try {
        return retained !== undefined || input.storage.getItem(input.key) !== null
      } catch {
        return true
      }
    },
    /** How long ago the captured request was saved; undefined with no captured request or one of unknown age. */
    age,
    /**
     * The captured request may be past the engine's replay window: saved at least `REPLAY_WINDOW_MS` ago, or at an
     * unknown time. Retrying it can start a new review, so it needs the person's explicit confirmation first.
     */
    stale: (at: number) => {
      if (!retained) return false
      const elapsed = age(at)
      return elapsed === undefined || elapsed >= REPLAY_WINDOW_MS
    },
    hold: (retry: boolean) => {
      const saved = read()
      if (retry) {
        if (!retained || !saved || retained.raw !== saved.raw)
          throw new Error("The original review request can no longer be verified.")
        return
      }
      if (retained && retained.raw !== saved?.raw) throw new Error("The saved review request changed before admission.")
      if (saved) {
        retained = saved
        return
      }
      // The saved raw includes `savedAt`, so a retry keeps the same raw, and with it the same key.
      const raw = JSON.stringify({ requestKey: input.requestKey(), ...input.body, savedAt: now() })
      input.storage.setItem(input.key, raw)
      retained = read()
      if (!retained) throw new Error("The review request was not saved before admission.")
    },
    request: () => {
      if (!retained) throw new Error("The review request was not saved before admission.")
      return retained.input
    },
    confirm: clear,
    /** The engine answered `consumed` for this exact request: no review ran, and the next hold(false) mints a new key. */
    discard: () => {
      // Another view in this tab already confirmed or discarded the marker, so nothing is left to protect.
      if (input.storage.getItem(input.key) === null) {
        retained = undefined
        return
      }
      clear()
    },
  }
}
