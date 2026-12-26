// What the composer's Codium ring shows (BLEND 4.4: "Only for Codium subscribers"). It belongs to the signed-in account,
// not to the model in use, so a session on a local model keeps it. The plan is read again whenever the account changes.

import type { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { createMemo } from "solid-js"
import { usageShare } from "@/components/settings-v2/codium-usage-model"
import { usePlatform } from "@/context/platform"
import { useCodiumRing } from "../data/codium-ring"

export type Ring = { left: number; renewsAt: number }

/** The share left of a plan that reports one, or nothing: signed out, no plan, or a plan that could not be read. */
export function ringOf(status: ModelPlanStatus.Status | undefined): Ring | undefined {
  if (!status?.signedIn || status.error || !status.plan) return undefined
  const share = usageShare(status.plan.left)
  return share && { left: share.left, renewsAt: status.plan.renewsAt }
}

/** From this share on the row under the typing bar says what is left (codium-chip.tsx). */
const LOW = 20

export function useRing() {
  const platform = usePlatform()
  const codium = useCodiumRing()
  return createMemo(() => (platform.vectorAccount?.codium ? ringOf(codium.status()) : fakeRing()))
}

/** The plan while little is left of it. */
export function useLowPlan() {
  const plan = useRing()
  return () => {
    const ring = plan()
    return ring && ring.left <= LOW ? ring : undefined
  }
}

// The web build has no account bridge. In development only, a board check seeds the two numbers the ring shows
// ("<share left> <renewal time in ms>") so the chip can be compared with the board.
const FAKE_KEY = "vector.signature.fake.codium.v1"

function fakeRing(): Ring | undefined {
  if (!import.meta.env.DEV) return undefined
  const [left, renewsAt] = (localStorage.getItem(FAKE_KEY) || "none").split(" ").map(Number)
  const share = usageShare(left)
  if (!share || renewsAt === undefined || !Number.isFinite(renewsAt)) return undefined
  return { left: share.left, renewsAt }
}
