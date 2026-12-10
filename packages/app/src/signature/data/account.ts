// The signed-in Vector account and its Codium plan for the sidebar's account row (and the rail, the account dialog
// and the composer ring). Same reads as today's sidebar footer (components/workspace-navigation.tsx): on launch, on
// signing in or out, after a billing window, and at most once a minute when Vector comes back to the front. Only the
// newest read counts. Without the desktop account bridge (a web build) the row reads "You" with no plan.
import type { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { usePlatform } from "@/context/platform"
import { accountChip, onCodiumChange, type VectorAccountStatus } from "@/vector-account"
import { codiumRing } from "./codium-ring"
import { devSample } from "./dev-sample"

export type SidebarAccount = {
  /** First name, or "" when unknown (the row then says "You"). */
  label: string
  initial: string
  photo?: string
  /** Plan name without "Codium" ("Max", "Free"), or undefined until it is read. */
  plan?: string
  founding: boolean
  /** True when the desktop's account bridge exists (the chip opens account settings). */
  bridge: boolean
}

export function useSidebarAccount() {
  const platform = usePlatform()
  const [status, setStatus] = createSignal<VectorAccountStatus>({ authenticated: false, pending: false })
  const [codium, setCodium] = createSignal<ModelPlanStatus.Status>()

  onMount(() => {
    const bridge = platform.vectorAccount
    if (!bridge) return
    const reads = { latest: 0, at: 0 }
    const readPlan = () => {
      const read = bridge.codium
      if (!read) return
      const current = ++reads.latest
      reads.at = Date.now()
      void read()
        .catch(() => undefined)
        .then((next) => {
          if (current === reads.latest) setCodium(next)
        })
    }
    const focused = () => {
      if (Date.now() - reads.at >= 60_000) readPlan()
    }
    onCleanup(
      bridge.onChange((next) => {
        if (next.email !== status().email) setCodium(undefined)
        setStatus(next)
        readPlan()
      }),
    )
    onCleanup(onCodiumChange(readPlan))
    window.addEventListener("focus", focused)
    onCleanup(() => window.removeEventListener("focus", focused))
    void bridge
      .status()
      .then(setStatus)
      .catch(() => undefined)
    readPlan()
  })

  const account = createMemo((): SidebarAccount => {
    const sample = devSample()?.account
    if (sample) {
      const label = sample.name.split(/\s+/)[0] ?? ""
      return { label, initial: label.charAt(0), plan: sample.plan, founding: !!sample.founding, bridge: true }
    }
    const chip = accountChip(status(), codium())
    return {
      label: chip.label,
      initial: chip.initial,
      photo: chip.photo,
      plan: chip.plan,
      founding: chip.founding !== undefined,
      bridge: !!platform.vectorAccount,
    }
  })

  const ring = createMemo(() => {
    const sample = devSample()?.codium
    if (sample) return { percent: sample.left, tone: "normal" as const, renews: sample.renews, ends: false }
    return codiumRing(codium())
  })

  return { account, ring, codium }
}
