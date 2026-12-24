// A plan button that can be off for a reason, and why it is: the footer's and the dock's say the same.
import { VxsButton, type VxsButtonKind } from "@vectordevai/ui/signature/recipes/button"
import { VxsTooltip } from "@vectordevai/ui/signature/recipes/tooltip"
import type { ComponentProps, JSX } from "solid-js"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { useLocal } from "@/context/local"
import { ServerConnection } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useSync } from "@/context/sync"

/** Keeps its place in the tab order while it is off or busy, so the focus stays where it was. */
export function Action(props: {
  kind: VxsButtonKind
  action: string
  size?: ComponentProps<typeof VxsButton>["size"]
  /** Why it is off. */
  off?: string
  busy?: boolean
  tip?: string
  onPress(): void
  children: JSX.Element
}) {
  return (
    <VxsTooltip label={props.off ?? props.tip} disabled={!props.off && !props.tip} placement="top">
      <VxsButton
        kind={props.kind}
        size={props.size}
        data-plan-action={props.action}
        aria-disabled={props.off || props.busy ? true : undefined}
        onClick={() => {
          if (!props.off && !props.busy) props.onPress()
        }}
      >
        {props.children}
      </VxsButton>
    </VxsTooltip>
  )
}

/** Why the plan cannot be changed (`offline`) or run (`noModel`) now. */
export function usePlanLimits() {
  const language = useLanguage()
  const global = useGlobal()
  const server = useServerSDK()
  const sync = useSync()
  const local = useLocal()
  return {
    offline: () =>
      global.servers.health[ServerConnection.key(server().server)]?.healthy === false
        ? language.t("vxs.plan.footer.offline")
        : undefined,
    noModel: () =>
      sync().data.provider_loaded && !local.model.current() ? language.t("vxs.plan.footer.noModel") : undefined,
  }
}
