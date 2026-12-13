// The Codium ring (B9): the share of this month's Codium usage left, read once and shared by every part that draws it
// (the composer's chip, the account row). Only the desktop's account bridge knows it, and only on the Codium provider;
// everywhere else `left()` is undefined and nothing is drawn. Pure helpers are exported for tests.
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

export function useCodiumRing() {
  const platform = usePlatform()
  const [status, setStatus] = createSignal<ModelPlanStatus.Status>()
  const reads = { latest: 0 }
  const read = () => {
    const codium = platform.vectorAccount?.codium
    if (!codium) return
    const current = ++reads.latest
    void codium()
      .catch(() => undefined)
      .then((next) => {
        if (current === reads.latest) setStatus(next)
      })
  }
  read()
  onCleanup(onCodiumChange(read))
  onCleanup(onCodiumTurnEnd(read))
  onCleanup(platform.vectorAccount?.onChange(read) ?? (() => {}))
  return {
    status,
    /** 0 to 1, or undefined when there is nothing to draw. */
    left: () => codiumShareLeft(status()),
    refresh: read,
  }
}
