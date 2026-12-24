// What the model picker says about the Vector account: the Codium plan and the share of the month left on the Codium
// section, "not on a plan", or that signing in is what free models wait for. It comes from the desktop's account bridge,
// read while the picker is open; without the bridge (a web build) the picker says nothing about the account.
import type { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { CodiumPlan } from "@vectordevai/schema/codium-plan"
import { createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { usageShare } from "@/components/settings-v2/codium-usage-model"
import { usePlatform } from "@/context/platform"
import { accountChip, type VectorAccountStatus } from "@/vector-account"
import { useCodiumRing } from "../../data/codium-ring"
import { signatureSample } from "../../data/sample"

export type PickerAccount = {
  /** Known to be signed out, on an app that can sign in. */
  signedOut: boolean
  /** A sign-in waits in the browser. */
  signing?: boolean
  /** Known to be signed in without a Codium plan. */
  offPlan: boolean
  /** The plan's own name ("Max"). */
  plan?: string
  /** The whole percent of this month's Codium usage left. */
  left?: number
}

export function pickerAccount(status?: VectorAccountStatus, codium?: ModelPlanStatus.Status): PickerAccount {
  // Nothing is said until the bridge has answered, so no line shows for a moment and goes again.
  if (!status) return { signedOut: false, offPlan: false }
  if (!status.authenticated) return { signedOut: true, offPlan: false, ...(status.pending ? { signing: true } : {}) }
  const plan = accountChip(status, codium).plan
  if (plan === undefined || plan === CodiumPlan.FREE) return { signedOut: false, offPlan: plan !== undefined }
  return { signedOut: false, offPlan: false, plan, left: usageShare(codium?.plan?.left)?.left }
}

export function usePickerAccount() {
  const platform = usePlatform()
  const codium = useCodiumRing()
  const [status, setStatus] = createSignal<VectorAccountStatus>()
  onMount(() => {
    const account = platform.vectorAccount
    if (!account) return
    onCleanup(account.onChange(setStatus))
    void account
      .status()
      .then(setStatus)
      .catch(() => undefined)
  })
  return createMemo((): PickerAccount => {
    const sample = signatureSample()
    if (sample.signedOut) return { signedOut: true, offPlan: false }
    if (sample.account?.plan === CodiumPlan.FREE) return { signedOut: false, offPlan: true }
    if (sample.account)
      return { signedOut: false, offPlan: false, plan: sample.account.plan, left: sample.account.left }
    return pickerAccount(status(), codium.status())
  })
}
