// What is left of the Codium plan, once it is little: a share, never an amount. Until then the card of the context ring
// says it (header/usage.tsx), so that the row has one ring (the owner, 2026-12-25). It shows for a signed-in Codium
// subscriber whatever model the session runs on (ring.ts). A click opens Settings, Usage.

import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsTooltip } from "@vectordevai/ui/signature/recipes/tooltip"
import { useLanguage } from "@/context/language"
import { openDoor } from "../frame/doors"
import type { Ring } from "./ring"

/** From this share on the row says it. */
export const CODIUM_LOW = 20

export function CodiumChip(props: {
  ring: Ring
  /** Only the share (row step 2 and up). */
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
        data-chip="codium"
        data-action="prompt-codium-left"
        data-level={props.ring.left < 5 ? "out" : "low"}
        aria-label={
          props.ring.left === 0
            ? language.t("vxs.composer.ring.used.aria", { date: date("long") })
            : language.t("vxs.composer.ring.aria", { share: share(), date: date("long") })
        }
        onClick={openUsage}
      >
        <span data-slot="label">
          {props.compact ? share() : language.t("vxs.composer.codium.left", { share: share() })}
        </span>
      </button>
    </VxsTooltip>
  )
}
