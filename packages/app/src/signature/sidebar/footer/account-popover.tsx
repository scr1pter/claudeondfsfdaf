// The account popover (U56.16; BLEND 3.3, the Chat board): who is signed in, the share of this month's Codium usage
// left, this computer's activity, and the ways to Settings and out. It opens upward over the account row, 8 px from the
// sidebar's left edge. Shares and dates only: the status never carries an amount, and the token counts in the usage
// summary are not drawn.
import type { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { VxsPopover, VxsPopoverContent, VxsPopoverTrigger } from "@vectordevai/ui/signature/recipes/popover"
import { createResource, createSignal, For, Match, Show, Switch, type JSX } from "solid-js"
import { remoteTab } from "@/components/settings-v2/remote-model"
import { usePlatform } from "@/context/platform"
import { useServerSDK } from "@/context/server-sdk"
import { useProviders } from "@/hooks/use-providers"
import { showToast } from "@/utils/toast"
import { normalizeUsageSummary, usageStreakCalendar } from "@/utils/usage-summary"
import { useFrameContext } from "../../frame/frame-context"
import type { AccountUsage } from "./account"
import "./account-popover.css"

const LEFT = 8
const WIDTH = 280

export function AccountPopover(props: {
  footer: () => HTMLElement | undefined
  label: string
  title: string
  usage?: AccountUsage
  codium?: ModelPlanStatus.Status
  /** Reads the plan again, at most once a minute. */
  onOpen: () => void
  /** The avatar and the words beside it, drawn in the row and again at the popover's head. */
  face: () => JSX.Element
  /** Drawn in the row only: the Founding pill. */
  children?: JSX.Element
}) {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const [open, setOpen] = createSignal(false)
  const anchor = () => {
    const rect = props.footer()?.getBoundingClientRect()
    if (!rect) return undefined
    return { x: rect.left + LEFT, y: rect.top, width: WIDTH, height: rect.height }
  }
  const go = (page: string) => {
    setOpen(false)
    ctx.bridge.open.settings(page)
  }
  const signOut = () => {
    const footer = props.footer()
    setOpen(false)
    const failed = () => showToast({ variant: "error", title: ctx.t("vxs.sidebar.account.signOut.failed") })
    // The desktop answers a sign-out it could not finish with the account still signed in.
    void platform.vectorAccount?.logout().then((status) => {
      if (status.authenticated || status.error) return failed()
      // The row is "Sign in to Vector" by then, another button than the one that opened this.
      if (document.activeElement !== document.body && !footer?.contains(document.activeElement)) return
      footer?.querySelector<HTMLElement>("[data-vector-account-chip]")?.focus()
    }, failed)
  }

  return (
    <VxsPopover
      open={open()}
      onOpenChange={(value) => {
        setOpen(value)
        if (value) props.onOpen()
      }}
      placement="top-start"
      gutter={4}
      shift={0}
      flip={false}
      getAnchorRect={anchor}
    >
      <VxsPopoverTrigger
        type="button"
        data-component="vxs-account-chip"
        data-vector-account-chip
        aria-label={props.label}
        title={props.title}
      >
        {props.face()}
        {props.children}
      </VxsPopoverTrigger>
      <VxsPopoverContent width={WIDTH} aria-label={ctx.t("vxs.sidebar.account")} data-vxs-account-popover>
        <div data-part="who">{props.face()}</div>
        <Show when={props.usage}>{(usage) => <Usage usage={usage()} />}</Show>
        <div data-vxs="menu-separator" role="separator" />
        <div data-vxs="menu-heading">{ctx.t("vxs.sidebar.account.activity")}</div>
        <Activity />
        <div data-vxs="menu-separator" role="separator" />
        <PairPhone codium={props.codium} onSelect={() => go("remote")} />
        <button type="button" data-vxs="menu-item" onClick={() => go("account")}>
          {ctx.t("vxs.sidebar.account.settings")}
        </button>
        <button type="button" data-vxs="menu-item" onClick={() => go("account")}>
          {ctx.t("vxs.sidebar.account.plans")}
        </button>
        <Show when={platform.vectorAccount}>
          <div data-vxs="menu-separator" role="separator" />
          <button type="button" data-vxs="menu-item" onClick={signOut}>
            {ctx.t("vxs.sidebar.account.signOut")}
          </button>
        </Show>
      </VxsPopoverContent>
    </VxsPopover>
  )
}

/** Only where Settings has its Remote page: the desktop, on an account that may use it. */
function PairPhone(props: { codium?: ModelPlanStatus.Status; onSelect: () => void }) {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const [local] = createResource(async () => platform.remote?.status().catch(() => undefined))
  return (
    <Show when={platform.remote && remoteTab(props.codium, local())}>
      <button type="button" data-vxs="menu-item" onClick={() => props.onSelect()}>
        {ctx.t("vxs.sidebar.account.pair")}
      </button>
    </Show>
  )
}

function Usage(props: { usage: AccountUsage }) {
  const ctx = useFrameContext()
  const percent = () => (props.usage.left === undefined ? undefined : Math.round(props.usage.left * 100))
  const date = () => {
    const day = new Date(props.usage.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })
    return ctx.t(props.usage.ends ? "vxs.sidebar.account.ends" : "vxs.sidebar.account.renews", { date: day })
  }
  const text = () => {
    const share = percent()
    return share === undefined ? ctx.t("vxs.sidebar.account.unknown") : ctx.t("vxs.sidebar.account.left", { share })
  }
  return (
    <div data-part="usage">
      <Show when={percent() !== undefined}>
        <div
          role="meter"
          aria-label={ctx.t("vxs.sidebar.account.meter")}
          aria-valuenow={percent()}
          aria-valuemin={0}
          aria-valuemax={100}
          data-left={percent() === 0 ? "empty" : percent()! < 20 ? "low" : undefined}
        >
          <div style={{ width: `${percent()}%` }} />
        </div>
      </Show>
      <div data-part="line">
        {text()} · {date()}
      </div>
      <Show when={props.usage.notice}>{(notice) => <p data-part="notice">{notice()}</p>}</Show>
    </div>
  )
}

/** Mounted while the popover is open, so each opening reads this computer's activity once. */
function Activity() {
  const ctx = useFrameContext()
  const sdk = useServerSDK()
  const providers = useProviders()
  const [summary] = createResource(async () => {
    const response = await sdk().client.experimental.session.usage()
    if (response.data) return normalizeUsageSummary(response.data)
    throw new Error("Vector could not load the activity.")
  })
  const favorite = () => {
    const model = summary()?.favoriteModels[0]
    return model && (providers.all().get(model.providerID)?.models[model.modelID]?.name ?? model.modelID)
  }
  return (
    <div data-part="activity" aria-busy={summary.loading ? "true" : undefined}>
      <Switch>
        <Match when={summary.state === "errored"}>
          <div data-part="line">{ctx.t("vxs.sidebar.account.activity.failed")}</div>
        </Match>
        <Match when={summary.loading}>
          <div data-part="line">{ctx.t("vxs.sidebar.account.activity.loading")}</div>
        </Match>
        <Match when={summary()}>
          {(value) => {
            const week = usageStreakCalendar(value())
            const dates = new Set(week.map((day) => day.date))
            const tasks = value()
              .days.filter((day) => dates.has(day.date))
              .reduce((count, day) => count + day.tasks, 0)
            return (
              <>
                <div data-part="streak">
                  <span>
                    {value().currentStreak > 0
                      ? ctx.t("vxs.sidebar.account.streak", { count: value().currentStreak })
                      : ctx.t("vxs.sidebar.account.streak.none")}
                  </span>
                  <span data-part="days" aria-hidden="true">
                    <For each={week}>{(day) => <span data-active={day.active ? "" : undefined} />}</For>
                  </span>
                </div>
                <Show when={favorite()}>
                  {(model) => <div data-part="line">{ctx.t("vxs.sidebar.account.favorite", { model: model() })}</div>}
                </Show>
                <div data-part="line">
                  {ctx.t(tasks === 1 ? "vxs.sidebar.account.week.one" : "vxs.sidebar.account.week", { count: tasks })}
                </div>
              </>
            )
          }}
        </Match>
      </Switch>
    </div>
  )
}
