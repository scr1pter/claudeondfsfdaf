import { Match, Show, Switch, createMemo, onCleanup, type ComponentProps, type JSX } from "solid-js"
import { Billing } from "@vectordevai/schema/billing"
import { ProgressCircle } from "@vectordevai/ui/progress-circle"
import { ProgressCircleV2 } from "@vectordevai/ui/v2/progress-circle-v2"
import { Button } from "@vectordevai/ui/button"
import { IconButtonV2 } from "@vectordevai/ui/v2/icon-button-v2"
import { TooltipV2 } from "@vectordevai/ui/v2/tooltip-v2"

import { useSync } from "@/context/sync"
import { useLanguage } from "@/context/language"
import { useProviders } from "@/hooks/use-providers"
import { useSDK } from "@/context/sdk"
import { contextPopup } from "@/components/session/session-context-popup-state"
import { useSessionContext } from "@/components/session/use-session-context"
import { useSessionLayout } from "@/pages/session/session-layout"
import { sessionSpend, sessionTokens } from "@/utils/session-cost"
import { lastAssistantModel, sessionReading, spendKind } from "@/features/economics/format-spend"

interface SessionContextUsageProps {
  variant?: "button" | "indicator"
  buttonAppearance?: "default" | "v2"
  placement?: ComponentProps<typeof TooltipV2>["placement"]
}

function ContextTooltipRow(props: { name: JSX.Element; value: JSX.Element }) {
  return (
    <div class="flex min-w-0 items-center gap-4">
      <span class="shrink-0 text-v2-text-text-muted">{props.name}</span>
      <span class="ml-auto min-w-0 truncate text-right text-v2-text-text-base">{props.value}</span>
    </div>
  )
}

export function SessionContextUsage(props: SessionContextUsageProps) {
  const sync = useSync()
  const language = useLanguage()
  const sdk = useSDK()
  const providers = useProviders(() => sdk().directory)
  const { params } = useSessionLayout()

  const variant = createMemo(() => props.variant ?? "button")
  const buttonAppearance = createMemo(() => props.buttonAppearance ?? "default")
  const messages = createMemo(() => (params.id ? (sync().data.message[params.id] ?? []) : []))
  const info = createMemo(() => (params.id ? sync().session.get(params.id) : undefined))

  const usd = createMemo(
    () =>
      new Intl.NumberFormat(language.intl(), {
        style: "currency",
        currency: "USD",
      }),
  )

  const context = useSessionContext().reading
  // The same task totals as the cost beside it: the session's own tokens plus what its subagents and Vector's helpers
  // used for it.
  const children = () =>
    sync().data.session.filter((child) => child.parentID !== undefined && child.parentID === info()?.id)
  const tokens = createMemo(() => sessionTokens(info(), messages(), children()))
  const cost = createMemo(() => {
    const model = lastAssistantModel(messages())
    const spend = sessionSpend(info(), messages(), children())
    return sessionReading({
      ...spend,
      tokens: tokens(),
      kind: spendKind(providers.all(), model?.providerID, model?.modelID),
      format: (value) => usd().format(value),
      t: language.t,
    }).label
  })
  // The pop-up hangs from the ring that is on screen.
  const watch = (ring: HTMLElement) => onCleanup(contextPopup.watch(ring))
  const toggle = (event: { currentTarget: HTMLElement }) => contextPopup.toggle(event.currentTarget)

  const circle = () => (
    <div class="flex items-center justify-center">
      <ProgressCircle
        size={16}
        strokeWidth={2}
        percentage={context()?.usage ?? 0}
        style={
          variant() === "indicator"
            ? {
                "--progress-circle-background": "var(--v2-background-bg-layer-04, var(--border-weak-base))",
                "--progress-circle-background-overlay": "var(--v2-overlay-simple-overlay-pressed, transparent)",
                "--progress-circle-progress": "var(--v2-icon-icon-base, var(--icon-base))",
              }
            : undefined
        }
      />
    </div>
  )
  const circleV2 = () => (
    <div class="flex items-center justify-center">
      <ProgressCircleV2 percentage={context()?.usage ?? 0} />
    </div>
  )

  const tooltipValue = () => (
    <div class="flex w-[120px] flex-col gap-2">
      <ContextTooltipRow name={language.t("context.usage.cost")} value={cost()} />
      {/* Null for a model that lists no window, of which nothing can be a share. */}
      <ContextTooltipRow
        name={language.t("context.usage.usage")}
        value={context()?.usage === null ? "Unavailable" : `${context()?.usage ?? 0}%`}
      />
      <ContextTooltipRow
        name={language.t("context.usage.tokens")}
        value={context()?.codium ? Billing.LABEL : (context()?.tokens.toLocaleString(language.intl()) ?? "Unavailable")}
      />
    </div>
  )

  return (
    <Show when={params.id}>
      <TooltipV2 value={tooltipValue()} placement={props.placement ?? "top"} shift={-8}>
        <Switch>
          <Match when={variant() === "indicator"}>{circle()}</Match>
          <Match when={buttonAppearance() === "v2"}>
            <IconButtonV2
              type="button"
              variant="ghost-muted"
              size="large"
              icon={circleV2()}
              ref={watch}
              onClick={toggle}
              aria-label={language.t("context.usage.view")}
              aria-haspopup="dialog"
              aria-expanded={contextPopup.opened()}
            />
          </Match>
          <Match when={true}>
            <Button
              type="button"
              variant="ghost"
              class="size-6"
              ref={watch}
              onClick={toggle}
              aria-label={language.t("context.usage.view")}
              aria-haspopup="dialog"
              aria-expanded={contextPopup.opened()}
            >
              {circle()}
            </Button>
          </Match>
        </Switch>
      </TooltipV2>
    </Show>
  )
}
