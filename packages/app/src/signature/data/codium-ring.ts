// The Codium ring (B9): the share of this month's Codium usage left, for the parts that draw it (the composer's chip, the
// model picker, Settings' Default models). Only the desktop's account bridge knows it; everywhere else `left()` is undefined and nothing is drawn.
// Pure helpers are exported for tests.
import type { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { createSignal, onCleanup } from "solid-js"
import { usePlatform } from "@/context/platform"
import { onCodiumChange, onCodiumTurnEnd } from "@/vector-account"

/** The ring's circumference at radius 5.5 in a 14 box (FRAME 3.3). */
export const RING_LENGTH = 34.6

/**
 * `stroke-dasharray` for a share from 0 to 1: the drawn arc, then the full length. The arc is cut to a tenth as the
 * boards write it (2/3 is "23 34.6", 64% is "22.1 34.6").
 */
export function ringDash(share: number, length = RING_LENGTH) {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(share) ? share : 0))
  // The small addend keeps a product such as 17.299999999999997 from dropping a tenth.
  return `${Math.floor(clamped * length * 10 + 1e-6) / 10} ${length}`
}

/** The share left, when the status carries a plan that reports one. */
export function codiumShareLeft(status: ModelPlanStatus.Status | undefined) {
  if (!status?.signedIn || status.error) return undefined
  return status.plan?.left
}

/** How often coming back to Vector may read the plan again. */
const FOCUS_EVERY_MS = 60_000

export function useCodiumRing() {
  const platform = usePlatform()
  const [status, setStatus] = createSignal<ModelPlanStatus.Status>()
  // `said` is the read whose answer stands: only a later one may replace it.
  const reads = { started: 0, said: 0, at: 0 }
  const read = () => {
    const codium = platform.vectorAccount?.codium
    if (!codium) return
    const current = ++reads.started
    reads.at = Date.now()
    void codium()
      .catch(() => undefined)
      .then((next) => {
        if (current <= reads.said || !next) return
        // One that failed leaves what the last one said about the same account, and shuts out no other answer.
        const failed = next.signedIn && !!next.error
        if (failed && status()) return
        if (!failed) reads.said = current
        setStatus(next)
      })
  }
  // Who is signed in, to tell another account from news about the same one (its photo arriving).
  const account: { heard?: boolean; email?: string } = {}
  onCleanup(
    platform.vectorAccount?.onChange((next) => {
      if (!account.heard || next.email !== account.email) {
        // The reads on their way asked about the old account.
        reads.said = reads.started
        setStatus(undefined)
      }
      Object.assign(account, { heard: true, email: next.email })
      read()
    }) ?? (() => {}),
  )
  void platform.vectorAccount
    ?.status()
    .then((now) => {
      if (!account.heard) Object.assign(account, { heard: true, email: now.email })
    })
    .catch(() => undefined)
  read()
  onCleanup(onCodiumChange(read))
  onCleanup(onCodiumTurnEnd(read))
  // A session on another model ends no Codium turns, so use from elsewhere shows when the person comes back to Vector.
  const focused = () => {
    if (Date.now() - reads.at >= FOCUS_EVERY_MS) read()
  }
  window.addEventListener("focus", focused)
  onCleanup(() => window.removeEventListener("focus", focused))
  return {
    status,
    /** 0 to 1, or undefined when there is nothing to draw. */
    left: () => codiumShareLeft(status()),
    refresh: read,
  }
}
