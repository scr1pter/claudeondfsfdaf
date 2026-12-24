// The account row at the foot of the sidebar (FRAME 3.9): the account chip, Help with its menu, Update while an
// update is waiting (B14, with the real version), and Settings. Today's hooks stay on the parts that play the same
// role (TESTS 2.9): the footer, the chip and its plan, Update and its spinner, Settings.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { createSignal, Match, Show, Switch } from "solid-js"
import { createUpdateRestart } from "@/components/updater-action"
import { signatureSample } from "../../data/sample"
import { useFrameContext } from "../../frame/frame-context"
import { AccountSignIn, useAsksToSignIn, useFirstRun } from "../../screens/onboarding/first-run"
import { parsePlacePath } from "../../registry/places"
import { SettingsGlyph, SpinnerGlyph, UpdateGlyph } from "../glyphs"
import { shortcut } from "../keys"
import { accountWords, useAccountRow } from "./account"
import { AccountPopover } from "./account-popover"
import { SidebarHelpMenu } from "./help-menu"

export function SidebarFooter() {
  const ctx = useFrameContext()
  const reading = useAccountRow()
  const account = reading.row
  const first = useFirstRun()
  const asks = useAsksToSignIn(account)
  const [footer, setFooter] = createSignal<HTMLElement>()
  const pending = () => ctx.bridge.update.pending() ?? signatureSample().update
  const restart = createUpdateRestart({
    update: () => {
      const update = pending()
      return update ? { version: update.version, installing: update.installing === true } : undefined
    },
    install: () => ctx.bridge.update.install(),
    runningAgents: () => ctx.bridge.update.runningAgents(),
  })
  const signedOut = () => {
    const row = account()
    return row.kind === "signed-out" ? row : undefined
  }
  // The plan reads "Codium Max" on a plan Vector sells and "Free" without one.
  const signedIn = () => {
    const row = account()
    if (row.kind !== "account") return undefined
    return {
      ...row,
      plan: row.plan && row.subscribed ? ctx.t("vxs.sidebar.account.plan", { plan: row.plan }) : row.plan,
    }
  }

  return (
    <div data-vxs-part="sidebar-footer" data-vector-nav-footer data-update={pending() ? "" : undefined} ref={setFooter}>
      <Switch>
        <Match when={first() && asks()}>
          <AccountSignIn pending={signedOut()?.pending === true} />
        </Match>
        <Match when={account().kind === "workspace"}>
          <span data-vxs-part="account-plain">{ctx.t("vxs.sidebar.account.workspace")}</span>
        </Match>
        <Match when={signedOut()}>
          {(row) => (
            <button
              type="button"
              data-component="vxs-account-chip"
              data-vector-account-chip
              onClick={() => ctx.bridge.open.account()}
            >
              <span data-slot="text">
                <span data-slot="name">
                  {ctx.t(row().pending ? "vxs.sidebar.account.pending" : "vxs.sidebar.account.signIn")}
                </span>
              </span>
            </button>
          )}
        </Match>
        <Match when={signedIn()}>
          {(row) => (
            <AccountPopover
              footer={footer}
              label={ctx.t("vxs.sidebar.account.label", {
                name: accountWords(row(), ctx.t("vxs.sidebar.account.foundingMember")),
              })}
              title={[row().name, ...(row().plan ? [row().plan] : [])].join(" · ")}
              usage={row().usage}
              codium={reading.codium()}
              onOpen={reading.refresh}
              face={() => (
                <>
                  <Show
                    when={row().photo}
                    fallback={
                      <span data-slot="avatar" aria-hidden="true">
                        {row().initial}
                      </span>
                    }
                  >
                    {(photo) => <img data-slot="avatar" src={photo()} alt="" decoding="async" draggable={false} />}
                  </Show>
                  <span data-slot="text">
                    <span data-slot="name">{row().name}</span>
                    <Show when={row().plan}>
                      <span data-slot="plan" data-vector-account-plan>
                        <span data-slot="dot" aria-hidden="true">
                          {" · "}
                        </span>
                        {row().plan}
                      </span>
                    </Show>
                  </span>
                </>
              )}
            >
              <Show when={row().founding}>
                <span data-slot="founding">{ctx.t("vxs.sidebar.account.founding")}</span>
              </Show>
            </AccountPopover>
          )}
        </Match>
      </Switch>
      <SidebarHelpMenu footer={footer} />
      <Show when={pending()}>
        {(update) => (
          <VxsButton
            kind="tint"
            size={24}
            data-vxs-part="update"
            data-vector-update
            aria-busy={update().installing ? "true" : undefined}
            aria-label={ctx.t(update().installing ? "vxs.sidebar.update.installingTip" : "vxs.sidebar.update.tip", {
              version: update().version,
            })}
            title={ctx.t(update().installing ? "vxs.sidebar.update.installingTip" : "vxs.sidebar.update.tip", {
              version: update().version,
            })}
            onClick={() => {
              if (!update().installing) void restart.start()
            }}
          >
            <Show when={update().installing} fallback={<UpdateGlyph />}>
              <SpinnerGlyph />
            </Show>
            <span>{ctx.t(update().installing ? "vxs.sidebar.update.installing" : "vxs.sidebar.update")}</span>
          </VxsButton>
        )}
      </Show>
      <VxsIconButton
        size={28}
        tone="quiet"
        label={ctx.t("vxs.sidebar.settings")}
        title={`${ctx.t("vxs.sidebar.settings")}  ${shortcut(ctx, "⌘,", "Ctrl+,")}`}
        aria-current={parsePlacePath(ctx.pathname())?.id === "settings" ? "page" : undefined}
        data-vector-settings
        onClick={() => ctx.bridge.open.settings()}
      >
        <SettingsGlyph />
      </VxsIconButton>
      <span data-vxs-part="update-status" role="status" aria-live="polite">
        {restart.announcement()}
      </span>
      <VxsDialog alert open={restart.confirming()} onOpenChange={(open) => restart.setConfirming(open)} width={420}>
        <VxsDialogHeader
          title={ctx.t("vxs.sidebar.update.confirm", { version: pending()?.version ?? "" })}
          closeLabel={ctx.t("vxs.sidebar.update.close")}
        />
        <VxsDialogBody>
          {restart.stopping() === 1
            ? ctx.t("vxs.sidebar.update.stopsOne")
            : ctx.t("vxs.sidebar.update.stopsMany", { count: restart.stopping() })}
        </VxsDialogBody>
        <VxsDialogFooter>
          <VxsButton kind="secondary" data-vxs-safe onClick={() => restart.setConfirming(false)}>
            {ctx.t("vxs.sidebar.update.later")}
          </VxsButton>
          <VxsButton
            kind="primary"
            onClick={() => {
              restart.setConfirming(false)
              ctx.bridge.update.install()
            }}
          >
            {ctx.t("vxs.sidebar.update.restart")}
          </VxsButton>
        </VxsDialogFooter>
      </VxsDialog>
    </div>
  )
}
