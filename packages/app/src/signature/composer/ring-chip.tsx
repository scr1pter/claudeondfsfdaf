// The Codium ring: how much of this month is left, as a share and never as an amount. It shows for a signed-in Codium
// subscriber whatever model the session runs on (ring.ts). A click opens Settings, Usage.

import { Show } from "solid-js"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsTooltip } from "@vectordevai/ui/signature/recipes/tooltip"
import { useLanguage } from "@/context/language"
import { openDoor } from "../frame/doors"
import type { Ring } from "./ring"

// The ring's circumference at r 5.5, as the board rounds it.
const AROUND = 34.6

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
    <VxsTooltip
      label={
        props.ring.left === 0
          ? language.t("vxs.composer.ring.used.title", { date: date("short") })
          : language.t("vxs.composer.ring.title", { share: share(), date: date("short") })
      }
      placement="top"
    >
      <button
        type="button"
        data-component="vxs-chip"
        data-kind="blend"
        data-chip="ring"
        data-action="prompt-codium-ring"
        data-level={props.ring.left < 5 ? "out" : props.ring.left <= 20 ? "low" : undefined}
        aria-label={
          props.ring.left === 0
            ? language.t("vxs.composer.ring.used.aria", { date: date("long") })
            : language.t("vxs.composer.ring.aria", { share: share(), date: date("long") })
        }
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
