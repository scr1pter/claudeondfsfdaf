// "Clear site data…": what Vector's own browser keeps on this computer, and clearing it. Every clear asks first and
// says what goes. The user's own browser is never touched.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsPopover, VxsPopoverContent } from "@vectordevai/ui/signature/recipes/popover"
import { VxsSwitch } from "@vectordevai/ui/signature/recipes/switch"
import { createEffect, createSignal, For, on, Show } from "solid-js"
import { formatServerError } from "@/utils/server-errors"
import { showToast } from "@/utils/toast"
import type { BrowserController } from "./controller"
import { browserDataApi, type BrowserSites } from "./desktop-window"
import { browserRuns } from "./control-store"
import { CrossGlyph, GlobeGlyph } from "./glyphs"

type Asked = { site?: string }

export function SiteData(props: {
  browser: BrowserController
  anchor: () => HTMLElement | undefined
  open: boolean
  onOpenChange(open: boolean): void
}) {
  const t = props.browser.t
  const api = browserDataApi()
  const run = () => browserRuns(props.browser.sessionKey)
  const [kept, setKept] = createSignal<BrowserSites>()
  /** What is about to be cleared, waiting for a yes: one site, or everything. */
  const [asked, setAsked] = createSignal<Asked>()
  const [busy, setBusy] = createSignal(false)
  const change = (work: Promise<BrowserSites> | undefined) => {
    setBusy(true)
    return work
      ?.then(setKept, (error: unknown) =>
        showToast({ variant: "error", title: t("vxs.browser.data.failed"), description: formatServerError(error) }),
      )
      .finally(() => setBusy(false))
  }
  createEffect(
    on(
      () => props.open,
      (open) => {
        props.browser.cover("data", open)
        setAsked(undefined)
        if (open) void change(api?.sites())
      },
      { defer: true },
    ),
  )
  const clear = async (what: Asked) => {
    await change(api?.clear(what.site))
    setAsked(undefined)
  }
  return (
    <VxsPopover
      open={props.open}
      onOpenChange={props.onOpenChange}
      placement="bottom-end"
      gutter={run() ? 2 : 6}
      anchorRef={props.anchor}
    >
      <VxsPopoverContent
        width={280}
        aria-label={t("vxs.browser.data")}
        aria-labelledby=""
        data-vxs-browser-data
        data-run={run() ? "" : undefined}
        onCloseAutoFocus={(event: Event) => {
          // Opened from a menu, it has no trigger of its own to go back to.
          event.preventDefault()
          props.anchor()?.focus({ preventScroll: true })
        }}
      >
        <div data-slot="top">
          <span data-slot="title">{t("vxs.browser.data.title")}</span>
          <button
            type="button"
            data-slot="tool"
            data-hover
            aria-label={t("vxs.browser.film.close")}
            title={t("vxs.browser.film.close")}
            onClick={() => props.onOpenChange(false)}
          >
            <CrossGlyph size={12} />
          </button>
        </div>
        <p data-slot="note">{t("vxs.browser.data.note")}</p>
        <Show
          when={asked()}
          fallback={
            <>
              <div data-slot="heading">{t("vxs.browser.data.sites")}</div>
              <ul data-slot="sites">
                <For
                  each={kept()?.sites}
                  fallback={
                    <Show when={kept()}>
                      <li data-slot="none">{t(run() ? "vxs.browser.data.none.run" : "vxs.browser.data.none")}</li>
                    </Show>
                  }
                >
                  {(site) => (
                    <li>
                      <span data-slot="globe">
                        <GlobeGlyph />
                      </span>
                      <span data-slot="site" title={site}>
                        {site}
                      </span>
                      <button
                        type="button"
                        data-slot="tool"
                        data-hover
                        aria-label={t("vxs.browser.data.clearSite", { site })}
                        title={t("vxs.browser.data.clearSite.title")}
                        onClick={() => setAsked({ site })}
                      >
                        <CrossGlyph size={10} width={2.25} />
                      </button>
                    </li>
                  )}
                </For>
              </ul>
              <div data-slot="switch">
                <span>
                  <span>{t("vxs.browser.data.remember")}</span>
                  <span data-slot="detail">{t("vxs.browser.data.remember.detail")}</span>
                </span>
                <VxsSwitch
                  ariaLabel={t("vxs.browser.data.remember")}
                  checked={kept()?.remember ?? true}
                  disabled={!kept() || busy()}
                  onChange={(on: boolean) => void change(api?.remember(on))}
                />
              </div>
              <VxsButton kind="danger" size={24} disabled={!kept() || busy()} onClick={() => setAsked({})}>
                {t("vxs.browser.data.clear")}
              </VxsButton>
            </>
          }
        >
          {(what) => (
            <div role="group" aria-label={t("vxs.browser.data.confirm")} data-slot="confirm">
              <p>
                {what().site
                  ? t("vxs.browser.data.confirm.site", { site: what().site ?? "" })
                  : t("vxs.browser.data.confirm.all")}
              </p>
              <div>
                <VxsButton
                  kind="ghost"
                  size={24}
                  disabled={busy()}
                  ref={(button: HTMLElement) => queueMicrotask(() => button.focus())}
                  onClick={() => setAsked(undefined)}
                >
                  {t("vxs.browser.data.cancel")}
                </VxsButton>
                <VxsButton kind="danger" size={24} disabled={busy()} onClick={() => void clear(what())}>
                  {t("vxs.browser.data.confirm")}
                </VxsButton>
              </div>
            </div>
          )}
        </Show>
      </VxsPopoverContent>
    </VxsPopover>
  )
}
