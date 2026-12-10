// Codium ring chip (FRAME 8.2; BLEND 4.4 item 7): the share of this month's Codium usage left, in percent only.
// Shown only while the selected model is a Codium model and the account read answered. Clicking opens Settings ›
// Usage. It reads the plan once on mount and again when the plan changes or a Codium turn ends (vector-account.ts);
// no poller. When U08's shared `data/codium-ring.ts` lands, this read moves there.
import { createMemo, createSignal, onCleanup, onMount, Show } from "solid-js"
import { useDialog } from "@vectordevai/ui/context/dialog"
import type { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { usePlatform } from "@/context/platform"
import { useLanguage } from "@/context/language"
import { onCodiumChange, onCodiumTurnEnd } from "@/vector-account"
import { usageShare } from "@/components/settings-v2/codium-usage-model"

type FakeWindow = { __vectorE2E?: { codium?: ModelPlanStatus.Status } }

/** The plan read: the desktop's account bridge, or in development builds the e2e fake (window.__vectorE2E.codium). */
export function useComposerCodium() {
  const platform = usePlatform()
  const [status, setStatus] = createSignal<ModelPlanStatus.Status>()
  let latest = 0
  const read = () => {
    const bridge = platform.vectorAccount?.codium
    if (!bridge) {
      if (import.meta.env.DEV) setStatus((globalThis as FakeWindow).__vectorE2E?.codium)
      return
    }
    const current = ++latest
    void bridge()
      .catch(() => undefined)
      .then((value) => {
        if (current === latest) setStatus(value)
      })
  }
  onMount(() => {
    read()
    onCleanup(onCodiumChange(read))
    onCleanup(onCodiumTurnEnd(read))
  })
  return status
}

/** Percent left (whole), the arc's dash for a 5.5 radius ring, and the colour level. Pure, for the chip. */
export function ringOf(left: number | undefined) {
  const share = usageShare(left)
  if (!share) return undefined
  const dash = Math.round(share.left * 0.346 * 10) / 10
  const level = share.left < 5 ? "out" : share.left < 20 ? "low" : "ok"
  return { percent: share.left, dash, level } as const
}

/** Whether the ring has something to show: a signed-in account with a plan and a readable share left. */
export function ringVisible(status: ModelPlanStatus.Status | undefined) {
  return !!status?.signedIn && !status.error && !!status.plan && ringOf(status.plan.left) !== undefined
}

export function RingChip(props: { status: ModelPlanStatus.Status | undefined; showPercent: boolean }) {
  const language = useLanguage()
  const dialog = useDialog()
  const ring = createMemo(() => {
    const status = props.status
    if (!status || !ringVisible(status)) return undefined
    const value = ringOf(status.plan!.left)
    if (!value) return undefined
    const at = new Date(status.plan!.renewsAt)
    return {
      ...value,
      short: at.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
      long: at.toLocaleDateString("en-US", { month: "long", day: "numeric" }),
    }
  })
  const openUsage = async () => {
    const { DialogSettings } = await import("@/components/settings-v2/dialog-settings-v2")
    void dialog.show(() => <DialogSettings section="usage" />)
  }
  return (
    <Show when={ring()}>
      {(value) => (
        <button
          type="button"
          data-component="vxs-chip"
          data-kind="blend"
          data-vxs-chip="ring"
          data-level={value().level}
          title={language.t("vxs.composer.ring.title", { percent: value().percent, date: value().short })}
          aria-label={language.t("vxs.composer.ring.aria", { percent: value().percent, date: value().long })}
          onClick={() => void openUsage()}
        >
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <circle cx="7" cy="7" r="5.5" fill="none" stroke="var(--vxs-hairline-strong)" stroke-width="2" />
            <circle
              data-part="arc"
              cx="7"
              cy="7"
              r="5.5"
              fill="none"
              stroke-width="2"
              stroke-dasharray={`${value().dash} 34.6`}
              transform="rotate(-90 7 7)"
            />
          </svg>
          <Show when={props.showPercent}>
            <span data-part="percent">{value().percent}%</span>
          </Show>
        </button>
      )}
    </Show>
  )
}
