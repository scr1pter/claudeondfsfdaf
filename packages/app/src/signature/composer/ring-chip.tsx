// The Codium ring: how much of this month is left, as a share and never as an amount. It shows only for a signed-in
// account on a Codium model. A click opens Settings, Usage.

import { Show, createMemo, createResource, onCleanup, type Accessor } from "solid-js"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsTooltip } from "@vectordevai/ui/signature/recipes/tooltip"
import { Billing } from "@vectordevai/schema/billing"
import { usageShare } from "@/components/settings-v2/codium-usage-model"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { openDoor } from "../frame/doors"
import { held } from "@/utils/resource"
import { onCodiumChange, onCodiumTurnEnd } from "@/vector-account"

// The ring's circumference at r 5.5, as the board rounds it.
const AROUND = 34.6

// The web build has no account bridge. In development only, a board check seeds the two numbers the ring shows
// ("<share left> <renewal time in ms>") so the chip can be compared with the board.
const FAKE_KEY = "vector.signature.fake.codium.v1"

function fakeRing() {
  if (!import.meta.env.DEV) return undefined
  const [left, renewsAt] = (localStorage.getItem(FAKE_KEY) ?? "").split(" ").map(Number)
  if (left === undefined || renewsAt === undefined || !Number.isFinite(left) || !Number.isFinite(renewsAt)) return
  return { left, renewsAt }
}

export type Ring = { left: number; renewsAt: number }

/** What the ring shows, or nothing when there is no ring: signed out, no plan read yet, or not a Codium model. */
export function useRing(providerID: Accessor<string | undefined>): Accessor<Ring | undefined> {
  const platform = usePlatform()
  const [status, { refetch }] = createResource(async () => {
    const read = platform.vectorAccount?.codium
    if (!read) return fakeRing()
    const value = await read().catch(() => undefined)
    if (!value?.signedIn || value.error || !value.plan) return undefined
    return { left: value.plan.left, renewsAt: value.plan.renewsAt }
  })
  onCleanup(onCodiumChange(() => void refetch()))
  onCleanup(onCodiumTurnEnd(() => void refetch()))
  return createMemo(() => {
    const value = held(status)
    const share = usageShare(value?.left)
    if (!value || !share || !Billing.isCodium(providerID())) return undefined
    return { left: share.left, renewsAt: value.renewsAt }
  })
}

export function RingChip(props: {
  ring: Ring
  /** The percentage is dropped (row step 1 and up); the ring itself stays. */
  compact: boolean
}) {
  const language = useLanguage()
  const dialog = useDialog()
  const share = () => `${props.ring.left}%`
  const date = (month: "short" | "long") =>
    new Date(props.ring.renewsAt).toLocaleDateString(undefined, { month, day: "numeric" })
  const openUsage = () =>
    openDoor("settings", { rest: "usage" }, async () => {
      const { DialogSettings } = await import("@/components/settings-v2/dialog-settings-v2")
      void dialog.show(() => <DialogSettings section="usage" />)
    })
  return (
    <VxsTooltip label={language.t("vxs.composer.ring.title", { share: share(), date: date("short") })} placement="top">
      <button
        type="button"
        data-component="vxs-chip"
        data-kind="blend"
        data-chip="ring"
        data-action="prompt-codium-ring"
        data-level={props.ring.left < 5 ? "out" : props.ring.left < 20 ? "low" : undefined}
        aria-label={language.t("vxs.composer.ring.aria", { share: share(), date: date("long") })}
        onClick={openUsage}
      >
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <circle data-part="track" cx="7" cy="7" r="5.5" fill="none" stroke-width="2" />
          <circle
            data-part="arc"
            cx="7"
            cy="7"
            r="5.5"
            fill="none"
            stroke-width="2"
            stroke-dasharray={`${((props.ring.left / 100) * AROUND).toFixed(1)} ${AROUND}`}
            transform="rotate(-90 7 7)"
          />
        </svg>
        <Show when={!props.compact}>
          <span data-slot="label">{share()}</span>
        </Show>
      </button>
    </VxsTooltip>
  )
}
