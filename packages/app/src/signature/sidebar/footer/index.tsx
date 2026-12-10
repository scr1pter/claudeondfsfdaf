// The account row at the foot of the expanded sidebar (FRAME 3.9, Chat 296-306, More 300-313): the account chip
// ("You · Codium Max", the Founding pill), Help, Update (only while an update waits, B14) and Settings. Update asks
// before a restart that would stop running agents (today's rule, createUpdateRestart).
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { Show, createMemo } from "solid-js"
import { createUpdateRestart, type PendingUpdate } from "@/components/updater-action"
import { useSidebarAccount } from "../../data/account"
import { devSample } from "../../data/dev-sample"
import { useFrameContext } from "../../frame/frame-context"
import { places } from "../../registry/load.glob"
import { GearGlyph, SpinnerGlyph, UpdateGlyph } from "../glyphs"
import { HelpMenu } from "./help-menu"

export function SidebarFooter() {
  const ctx = useFrameContext()
  const t = ctx.t
  const { account } = useSidebarAccount()
  const update = (): PendingUpdate | undefined => {
    const sample = devSample()?.update
    if (sample) return { version: sample.version, installing: !!sample.installing }
    return ctx.bridge.update.pending()
  }
  const restart = createUpdateRestart({
    update,
    install: () => ctx.bridge.update.install(),
    runningAgents: () => ctx.bridge.update.runningAgents(),
  })

  const name = () => account().label || t("vxs.sidebar.account.you")
  const plan = () => (account().plan ? t("vxs.sidebar.account.plan", { plan: account().plan! }) : undefined)
  const words = createMemo(() => [name(), plan()].filter(Boolean).join(" · "))
  const aria = () => {
    const base = plan()
      ? t("vxs.sidebar.account.ariaPlan", { name: name(), plan: plan()! })
      : t("vxs.sidebar.account.aria", { name: name() })
    return account().founding ? `${base}, ${t("vxs.sidebar.account.foundingMember")}` : base
  }
  const settingsOpen = createMemo(() => places.match(ctx.pathname())?.id === "settings")
  const openSettings = () => (places.get("settings") ? ctx.openPlace("settings") : ctx.bridge.open.settings())
  const updateTip = (pending: PendingUpdate) =>
    pending.installing
      ? t("vxs.sidebar.update.tipInstalling", { version: pending.version })
      : t("vxs.sidebar.update.tip", { version: pending.version })

  return (
    <div data-vxs-part="sidebar-footer" data-update={update() ? "" : undefined}>
      <button
        type="button"
        data-component="vxs-sb-account"
        data-vector-account-chip
        aria-haspopup="dialog"
        aria-label={aria()}
        title={words()}
        onClick={() => ctx.bridge.open.account()}
      >
        <span data-part="avatar" aria-hidden="true">
          <Show when={account().photo} fallback={(account().initial || name().charAt(0)).toUpperCase()}>
            {(photo) => <img src={photo()} alt="" />}
          </Show>
        </span>
        <span data-part="words">
          <span data-part="name">{name()}</span>
          <Show when={plan()}>
            <span data-part="sep"> · </span>
            <span data-part="plan" data-vector-account-plan>
              {plan()}
            </span>
          </Show>
        </span>
        <Show when={account().founding}>
          <span data-part="founding" data-vector-account-founding>
            {t("vxs.sidebar.account.founding")}
          </span>
        </Show>
      </button>
      <HelpMenu />
      <Show when={update()}>
        {(pending) => (
          <button
            type="button"
            data-component="vxs-sb-update"
            aria-haspopup="dialog"
            aria-expanded={restart.confirming()}
            aria-busy={pending().installing}
            aria-label={updateTip(pending())}
            title={updateTip(pending())}
            onClick={() => void restart.start()}
          >
            <Show when={pending().installing} fallback={<UpdateGlyph />}>
              <span data-part="spinner" aria-hidden="true">
                <SpinnerGlyph />
              </span>
            </Show>
            <span>{pending().installing ? t("vxs.sidebar.updating") : t("vxs.sidebar.update")}</span>
          </button>
        )}
      </Show>
      <button
        type="button"
        data-component="vxs-sb-quiet"
        data-selected={settingsOpen() ? "" : undefined}
        aria-current={settingsOpen() ? "page" : undefined}
        aria-label={t("vxs.sidebar.settings")}
        title={`${t("vxs.sidebar.settings")}  ⌘,`}
        onClick={openSettings}
      >
        <GearGlyph />
      </button>
      <span data-part="announce" role="status" aria-live="polite">
        {restart.announcement()}
      </span>
      <Show when={update()}>
        {(pending) => (
          <VxsDialog open={restart.confirming()} onOpenChange={restart.setConfirming} width={420}>
            <VxsDialogHeader
              title={t("vxs.sidebar.update.confirm", { version: pending().version })}
              description={
                restart.stopping() === 1
                  ? t("vxs.sidebar.update.stopping.one")
                  : t("vxs.sidebar.update.stopping.other", { count: restart.stopping() })
              }
              closeLabel={t("vxs.sidebar.update.later")}
            />
            <VxsDialogFooter>
              <VxsButton kind="secondary" onClick={() => restart.setConfirming(false)}>
                {t("vxs.sidebar.update.later")}
              </VxsButton>
              <VxsButton
                kind="primary"
                onClick={() => {
                  restart.setConfirming(false)
                  ctx.bridge.update.install()
                }}
              >
                {t("vxs.sidebar.update.restart")}
              </VxsButton>
            </VxsDialogFooter>
          </VxsDialog>
        )}
      </Show>
    </div>
  )
}
