// The account row at the foot of the sidebar (FRAME 3.9): the account chip, Help with its menu, Update while an
// update is waiting (B14, with the real version), and Settings. Today's hooks stay on the parts that play the same
// role (TESTS 2.9): the footer, the chip and its plan, Update and its spinner, Settings.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { createSignal, Match, Show, Switch } from "solid-js"
import { useFrameContext } from "../../frame/frame-context"
import { AccountSignIn, useAsksToSignIn, useFirstRun } from "../../screens/onboarding/first-run"
import { parsePlacePath } from "../../registry/places"
import { SettingsGlyph, SpinnerGlyph, UpdateGlyph } from "../glyphs"
import { useShortcuts } from "../keys"
import { accountWords, useAccountRow } from "./account"
import { AccountPopover } from "./account-popover"
import { SidebarHelpMenu } from "./help-menu"
import { useSidebarUpdate } from "./update"

export function SidebarFooter() {
  const ctx = useFrameContext()
  const shortcuts = useShortcuts()
  const reading = useAccountRow()
  const account = reading.row
  const first = useFirstRun()
  const asks = useAsksToSignIn(account)
  const [footer, setFooter] = createSignal<HTMLElement>()
  const update = useSidebarUpdate()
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
    <div
      data-vxs-part="sidebar-footer"
      data-vector-nav-footer
      data-update={update.pending() ? "" : undefined}
      ref={setFooter}
    >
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
      <Show when={update.pending()}>
        {(pending) => (
          <VxsButton
            kind="tint"
            size={24}
            data-vxs-part="update"
            data-vector-update
            aria-busy={pending().installing ? "true" : undefined}
            aria-label={update.tip()}
            title={update.tip()}
            onClick={update.start}
          >
            <Show when={pending().installing} fallback={<UpdateGlyph />}>
              <SpinnerGlyph />
            </Show>
            <span>{ctx.t(pending().installing ? "vxs.sidebar.update.installing" : "vxs.sidebar.update")}</span>
          </VxsButton>
        )}
      </Show>
      <VxsIconButton
        size={28}
        tone="quiet"
        label={ctx.t("vxs.sidebar.settings")}
        title={shortcuts.tip(ctx.t("vxs.sidebar.settings"), "settings")}
        aria-current={parsePlacePath(ctx.pathname())?.id === "settings" ? "page" : undefined}
        data-vector-settings
        onClick={() => ctx.bridge.open.settings()}
      >
        <SettingsGlyph />
      </VxsIconButton>
    </div>
  )
}
