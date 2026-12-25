// The Browser beside the chat (board Browser A): its tabs, the address, who is using the page, the page and the steps.
// The rows here are the panel's own top rows: the side panel's strip steps aside while this pane is up (browser.css).
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { VxsPopover, VxsPopoverContent, VxsPopoverTrigger } from "@vectordevai/ui/signature/recipes/popover"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { useLocation } from "@solidjs/router"
import { createEffect, createSignal, For, Match, on, onCleanup, onMount, Show, Switch, type JSX } from "solid-js"
import type { BrowserAgentTab } from "@/features/browser-agent/types"
import { isLocalBrowserUrl } from "@/features/browser-agent/types"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useCommand } from "@/context/command"
import { formatServerError } from "@/utils/server-errors"
import { showToast } from "@/utils/toast"
import { openDoor } from "../../frame/doors"
import { AFTER_CLOSE, handFocus, handUsed, SIDEBAR_TOGGLE } from "../../frame/hand-focus"
import { openSignatureOverlays } from "../../frame/overlays"
import type { PanelContext } from "../../registry/context"
import { useBrowserCheck } from "../../settings/pages/browser-check"
import { addressParts } from "./browser-state"
import { inOwnWindow } from "./browser-stage"
import { createBrowserController, type BrowserController } from "./controller"
import { askCopies, browserRuns, cardKeys, setBrowserView, setRunCard, sideView, surface } from "./control-store"
import { browserDataApi, browserWindowApi } from "./desktop-window"
import { onEscape } from "./escape"
import { BrowserFilm } from "./film"
import { focusAsk } from "./focus-ask"
import {
  BackGlyph,
  CollapseGlyph,
  CrossGlyph,
  ExpandGlyph,
  ForwardGlyph,
  GlobeGlyph,
  GoGlyph,
  LockGlyph,
  MoreGlyph,
  NeedsGlyph,
  OrbitGlyph,
  PlayGlyph,
  PlusGlyph,
  ReloadGlyph,
  ServersGlyph,
  PausedGlyph,
  SpinGlyph,
  WindowGlyph,
} from "./glyphs"
import { ChevronGlyph } from "./inspect/glyphs"
import { ImportSigninsLink } from "./import-signins"
import {
  createInspect,
  FrozenPage,
  InspectDrawer,
  InspectTools,
  PageErrors,
  PageCaption,
  PickMarks,
  PickPalette,
  StatusBar,
  type Inspect,
} from "./inspect-view"
import { BrowserRunView } from "./run-view"
import { SiteData } from "./site-data"
import { StepsDrawer } from "./steps-drawer"
import { toChat } from "./to-chat"

/** Who is using the page, with its buttons: in row 1, in row 2, or in Inspect's own bar. */
const RUN = ':is([data-vxs-part="browser-run"], [data-vxs-part="inspect-status"])'

/** The pane shows one session's browser for its whole life, so a new session gets a new pane. */
export function BrowserPane(props: { ctx: PanelContext }) {
  const layout = useSessionLayout()
  // The same rule today's panel is mounted under: the side panel is open and Browser is in front.
  const key = () =>
    layout.view().reviewPanel.opened() && layout.tabs().active() === "preview" ? layout.sessionKey() : undefined
  return (
    <Show when={key()} keyed>
      {(sessionKey) => (
        <Show
          when={inOwnWindow(layout.params.id ?? sessionKey)}
          fallback={
            <Pane
              ctx={props.ctx}
              sessionKey={sessionKey}
              contextId={layout.params.id ?? sessionKey}
              onClose={() => {
                layout.tabs().close("preview")
                layout.view().reviewPanel.close()
              }}
            />
          }
        >
          <Away ctx={props.ctx} contextId={layout.params.id ?? sessionKey} />
        </Show>
      )}
    </Show>
  )
}

const windowFailed = (t: PanelContext["t"]) => (error: unknown) =>
  showToast({ variant: "error", title: t("vxs.browser.window.failed"), description: formatServerError(error) })

/** The browser is in its own window: the panel says so, and brings it forward or back. */
function Away(props: { ctx: PanelContext; contextId: string }) {
  const t = props.ctx.t
  const location = useLocation()
  const api = browserWindowApi()
  return (
    <section data-vxs-browser aria-label={t("vxs.browser.label")}>
      <div data-slot="blank" data-away="">
        <div data-slot="wait">
          <span>{t("vxs.browser.window.away")}</span>
          <span>{t("vxs.browser.window.away.detail")}</span>
        </div>
        <div data-slot="actions">
          <VxsButton
            kind="secondary"
            onClick={() =>
              void api?.open({ contextId: props.contextId, route: location.pathname }).catch(windowFailed(t))
            }
          >
            {t("vxs.browser.window.show")}
          </VxsButton>
          <VxsButton kind="ghost" onClick={() => void api?.close(props.contextId)}>
            {t("vxs.browser.window.back")}
          </VxsButton>
        </div>
      </div>
    </section>
  )
}

function Pane(props: { ctx: PanelContext; sessionKey: string; contextId: string; onClose(): void }) {
  const browser = createBrowserController({
    ctx: props.ctx,
    contextId: props.contextId,
    sessionKey: props.sessionKey,
  })
  const inspect = createInspect(browser)
  const dialog = useDialog()
  let section: HTMLElement | undefined
  const [tools, setTools] = createSignal<HTMLElement>()
  // The "+" a user picks Browser from is in the strip this pane hides, so its focus would fall to nothing. The menu it
  // was picked in gives the focus to its button once it is gone, in a timer of its own, so this comes after that.
  onMount(() => {
    if (!handUsed()) return
    const timer = setInterval(() => {
      if (document.querySelector('[role="menu"]')) return
      clearInterval(timer)
      setTimeout(() => {
        const on = document.activeElement
        if (on && on !== document.body && on.checkVisibility()) return
        section?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true })
      })
    }, 50)
    onCleanup(() => clearInterval(timer))
  })
  // Taking over, giving back, stopping and closing a tab remove the button that was pressed: the focus goes to what
  // took its place, or to the front tab.
  let pressed: Element | null = null
  let inRun = false
  // In the capture phase: by the time the click has bubbled up, the button may be out of the page.
  onMount(() =>
    section?.addEventListener(
      "click",
      (event) => {
        pressed = event.target instanceof Element ? event.target.closest("button") : null
        inRun = !!pressed?.closest(RUN)
      },
      { capture: true },
    ),
  )
  createEffect(
    on(
      [browser.phase, browser.blank, () => browser.tabs().length, browser.giving, browser.back, browser.forward],
      () => {
        const frame = requestAnimationFrame(() => {
          // Going back to the first page ends Go back, and going on to the last one Go forward: the other one is left.
          const history = pressed instanceof HTMLButtonElement && pressed.disabled && pressed.closest("[data-history]")
          if (history && [pressed, document.body].includes(document.activeElement ?? document.body))
            return section?.querySelector<HTMLElement>("[data-history]:not(:disabled)")?.focus({ preventScroll: true })
          if (!pressed || document.activeElement !== document.body) return
          // Off while the page changes hands, which drops the focus: it stays with the button if that comes back.
          if (pressed instanceof HTMLButtonElement && pressed.isConnected) {
            if (inRun && !pressed.disabled) pressed.focus({ preventScroll: true })
            return
          }
          const next = inRun ? section?.querySelector<HTMLButtonElement>(`${RUN} button`) : undefined
          // It takes the focus once it can be pressed: this runs again then.
          if (next?.disabled) return
          const target = next ?? section?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
          target?.focus({ preventScroll: true })
          pressed = null
        })
        onCleanup(() => cancelAnimationFrame(frame))
      },
      { defer: true },
    ),
  )
  // The app's own overlays (the tour, Coordinated runs, a review sheet, the palette) stand over the whole stage.
  createEffect(() => browser.cover("overlay", openSignatureOverlays().length > 0))
  onMount(() => {
    if (!browser.desktop) return
    // Menus and popovers of the rest of the app (the header's Panels menu lies over this panel) would open under the
    // page, and so would a dialog of its own ("Restart to update?"). Each is a child of the body
    // for as long as it is open.
    const look = () => {
      const page = browser.viewport()?.getBoundingClientRect()
      if (!page) return
      const over = [
        ...document.querySelectorAll(
          'body > * [data-popper-positioner], body > [data-popper-positioner], [data-vxs="dialog-frame"]',
        ),
      ]
        .filter((node) => !node.querySelector('[role="tooltip"]'))
        .map((node) => node.getBoundingClientRect())
        .some((box) => lies(box, page))
      browser.cover("other", over)
      // The page ends above a toast. Hiding it would take the keyboard from it, and the chat card with it; only a page
      // with no room left above the toast is hidden.
      const top = Math.min(
        ...[...document.querySelectorAll(TOASTS)]
          .map((node) => node.getBoundingClientRect())
          .filter((box) => lies(box, page))
          .map((box) => box.top - TOAST_GAP),
      )
      const room = top - page.top >= PAGE_LEAST
      browser.cut(Number.isFinite(top) && room ? page.bottom - top : 0)
      browser.cover("toast", Number.isFinite(top) && !room)
    }
    // Toasts come and go inside a region that stays. It may be drawn after this panel, so it is looked for each time.
    const regions = () =>
      document
        .querySelectorAll(TOAST_REGIONS)
        // It moves by its own style, out of the way of the message box and of dialogs (frame/toast-place.ts).
        .forEach((region) =>
          observer.observe(region, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] }),
        )
    // A popover or a toast is placed a moment after it is added.
    const observer = new MutationObserver(() => {
      regions()
      requestAnimationFrame(look)
      setTimeout(look, 120)
    })
    observer.observe(document.body, { childList: true })
    regions()
    // The page moves as well: into the full view, back, and with the window.
    const sizes = new ResizeObserver(look)
    const viewport = browser.viewport()
    if (viewport) sizes.observe(viewport)
    sizes.observe(document.documentElement)
    onCleanup(() => {
      observer.disconnect()
      sizes.disconnect()
    })
  })
  onCleanup(
    onEscape({
      active: () => browser.phase() === "driving" && !browser.menuOver() && !dialog.active,
      stop: browser.stop,
    }),
  )
  return (
    <section
      ref={section}
      data-vxs-browser
      data-phase={browser.phase()}
      data-run={browserRuns(props.sessionKey) ? "" : undefined}
      data-inspect={inspect.active() ? "" : undefined}
      aria-label={browser.t("vxs.browser.label")}
    >
      <TabRow browser={browser} inspect={inspect} ctx={props.ctx} onClose={props.onClose} />
      <ControlRow browser={browser} inspect={inspect} tools={setTools} />
      <PageErrors browser={browser} tools={tools()} />
      <Show when={inspect.active() && ["driving", "control", "waiting"].includes(browser.phase())}>
        <StatusBar browser={browser} stopTitle={stopTitle(browser)} onReview={() => review(browser)} />
      </Show>
      <div
        ref={inspect.setRoom}
        data-vxs-part="browser-page"
        data-driving={browser.drivingFront() ? "" : undefined}
        data-inspect={inspect.framed() ? "" : undefined}
        style={{ "--vxs-pick-room": `${inspect.reserve()}px` }}
      >
        <Show when={inspect.framed() && browser.drivingFront()}>
          <span
            aria-hidden="true"
            data-slot="drive"
            style={{
              width: `${inspect.frame().width + 6}px`,
              height: `${inspect.frame().height + 6}px`,
              "border-radius": `${inspect.frame().radius + 3}px`,
            }}
          />
        </Show>
        <div
          data-slot="viewport"
          ref={browser.setViewport}
          data-blank={browser.blank() ? "" : undefined}
          role={inspect.framed() || inspect.pick.shot ? "region" : undefined}
          aria-label={pageLabel(browser, inspect)}
          style={
            inspect.framed()
              ? {
                  width: `${inspect.frame().width}px`,
                  height: `${inspect.frame().height}px`,
                  "border-radius": `${inspect.frame().radius}px`,
                }
              : undefined
          }
        >
          <Show when={browser.blank()}>
            <BlankPage browser={browser} />
          </Show>
          <Show when={inspect.pick.shot}>
            <FrozenPage browser={browser} inspect={inspect} />
          </Show>
        </div>
        <Show when={inspect.framed()}>
          <PageCaption browser={browser} />
        </Show>
        <Show when={inspect.pick.shot}>
          <PickMarks browser={browser} inspect={inspect} />
        </Show>
        <Show when={inspect.pick.on}>
          <PickPalette browser={browser} inspect={inspect} />
        </Show>
        <Show when={browserRuns(props.sessionKey)}>
          <BrowserRunView browser={browser} />
        </Show>
      </div>
      <Show when={inspect.active()}>
        <InspectDrawer
          browser={browser}
          inspect={inspect}
          action={(server) => <ServerAction browser={browser} server={server} />}
        />
      </Show>
      <Show when={browser.tabs().length > 0 && !browserRuns(props.sessionKey) && !inspect.active()}>
        <StepsDrawer browser={browser} />
      </Show>
      <BrowserFilm browser={browser} />
    </section>
  )
}

/** What the page's frame is called while Inspect shows it as a device, or a picture of it stands there. */
function pageLabel(browser: BrowserController, inspect: Inspect) {
  const tab = browser.front()
  if (!tab || (!inspect.framed() && !inspect.pick.shot)) return undefined
  return browser.t(inspect.pick.shot ? "vxs.inspect.page.frozen" : "vxs.inspect.page", {
    title: browser.title(tab),
    width: Math.round(inspect.frame().page.width),
    height: Math.round(inspect.frame().page.height),
  })
}

/** A 28 px button of the panel's rows. `off` keeps it in place and named while what it opens is not there. */
function Tool(props: {
  label: string
  title?: string
  slot?: string
  disabled?: boolean
  off?: boolean
  /** Go back or Go forward. */
  history?: boolean
  onClick?(): void
  children: JSX.Element
}) {
  return (
    <button
      type="button"
      data-slot={props.slot ?? "tool"}
      data-hover={props.off ? undefined : ""}
      data-history={props.history ? "" : undefined}
      aria-label={props.label}
      title={props.title ?? props.label}
      disabled={props.disabled}
      aria-disabled={props.off ? true : undefined}
      onClick={() => (props.off ? undefined : props.onClick?.())}
    >
      {props.children}
    </button>
  )
}

// ---- Row 1: the pages ----

/** A tab is no wider than this (browser.css). */
const TAB_MOST = 200

function TabRow(props: { browser: BrowserController; inspect: Inspect; ctx: PanelContext; onClose(): void }) {
  const t = props.browser.t
  const [servers, setServers] = createSignal(false)
  const [menu, setMenu] = createSignal(false)
  const [data, setData] = createSignal(false)
  const [more, setMore] = createSignal<HTMLElement>()
  // Its question is a dialog: what it was asked from closes first, and the focus comes back to the menu's button.
  const check = useBrowserCheck(() => {
    more()?.focus({ preventScroll: true })
    setServers(false)
    setMenu(false)
  })
  const location = useLocation()
  const runs = () => browserRuns(props.browser.sessionKey)
  const away = browserWindowApi()
  const toWindow = () =>
    void away
      ?.open({ contextId: props.browser.contextId, route: location.pathname })
      .catch(windowFailed(props.browser.t))
  createEffect(on(servers, (open) => props.browser.cover("servers", open), { defer: true }))
  createEffect(on(menu, (open) => props.browser.cover("menu", open), { defer: true }))
  const several = () => props.browser.tabs().length + (props.browser.showBlank() ? 1 : 0) > 1

  // A narrow panel can cut the front tab down to a letter: the row then scrolls to it. A tab that shows half of itself
  // or more stays where it is, so the row does not jump under the pointer; only a row with no room for more than one
  // tab always has it whole, with its close button.
  let list: HTMLDivElement | undefined
  const reveal = () => {
    const tab = list?.querySelector<HTMLElement>("[data-selected]")
    if (!list || !tab) return
    const [row, box] = [list.getBoundingClientRect(), tab.getBoundingClientRect()]
    const seen = Math.min(row.right, box.right) - Math.max(row.left, box.left)
    if (seen >= (row.width < TAB_MOST ? box.width - 1 : box.width / 2)) return
    list.scrollLeft += box.left < row.left ? box.left - row.left : Math.min(box.right - row.right, box.left - row.left)
  }
  createEffect(
    on([props.browser.front, props.browser.blank, () => props.browser.front()?.title], () => {
      const frame = requestAnimationFrame(reveal)
      onCleanup(() => cancelAnimationFrame(frame))
    }),
  )
  onMount(() => {
    if (!list) return
    const observer = new ResizeObserver(reveal)
    observer.observe(list)
    onCleanup(() => observer.disconnect())
  })

  // Arrow keys walk the tabs. A tab is picked with Enter or Space: picking one can take the page over from Vector.
  const rove = (event: KeyboardEvent & { currentTarget: HTMLElement }) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
    const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')]
    const at = tabs.findIndex((tab) => tab === event.target)
    if (at < 0) return
    event.preventDefault()
    if (event.key === "Home") return tabs[0]?.focus()
    if (event.key === "End") return tabs.at(-1)?.focus()
    tabs[(at + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length]?.focus()
  }

  return (
    <div data-vxs-part="browser-tabs">
      <div ref={list} role="tablist" aria-label={t("vxs.browser.pages")} onKeyDown={rove}>
        <For each={props.browser.tabs()}>
          {(tab) => (
            <PageTab
              browser={props.browser}
              tab={tab}
              selected={props.browser.front() === tab}
              // Board Browser C draws no close button on the tab Vector is using.
              several={several() && !(props.inspect.active() && props.browser.using(tab))}
            />
          )}
        </For>
        <Show when={props.browser.showBlank()}>
          <span data-slot="page" data-selected="" data-several={several() ? "" : undefined}>
            <button type="button" role="tab" aria-selected="true" title={t("vxs.browser.tab.new")}>
              <span data-slot="name">{t("vxs.browser.tab.new")}</span>
            </button>
            <Show when={several()}>
              <button
                type="button"
                data-slot="close"
                data-hover
                aria-label={t("vxs.browser.tab.closeNamed", { title: t("vxs.browser.tab.new") })}
                title={t("vxs.browser.tab.close")}
                onClick={() => props.browser.closeBlank()}
              >
                <CrossGlyph size={10} width={2.25} />
              </button>
            </Show>
          </span>
        </Show>
      </div>
      <Tool slot="add" label={t("vxs.browser.tab.new")} onClick={props.browser.newTab}>
        <PlusGlyph />
      </Tool>
      <span data-slot="gap" />
      <Show when={runs() && ["driving", "control", "waiting"].includes(props.browser.phase())}>
        <RunPill browser={props.browser} />
      </Show>
      <div data-slot="tools">
        <VxsPopover open={servers()} onOpenChange={setServers} placement="bottom-end" gutter={runs() ? 4 : 6}>
          <VxsPopoverTrigger
            data-slot="tool"
            data-hover
            aria-label={t("vxs.browser.servers")}
            title={t("vxs.browser.servers")}
          >
            <ServersGlyph />
          </VxsPopoverTrigger>
          <VxsPopoverContent
            width={runs() ? 280 : 300}
            aria-label={t("vxs.browser.servers")}
            aria-labelledby=""
            data-vxs-browser-servers
            data-run={runs() ? "" : undefined}
          >
            <div data-slot="heading">{t("vxs.browser.servers.in", { project: props.browser.project() })}</div>
            <For
              each={props.browser.servers.rows()}
              fallback={
                <Show when={!props.browser.servers.loading()}>
                  <div data-slot="none">{t("vxs.browser.servers.none")}</div>
                </Show>
              }
            >
              {(server) => (
                <Show
                  when={runs()}
                  fallback={<ServerRow browser={props.browser} server={server} onOpen={() => setServers(false)} />}
                >
                  <RunServerRow browser={props.browser} server={server} onOpen={() => setServers(false)} />
                </Show>
              )}
            </For>
            <Show when={props.browser.servers.rows().length > 0 && props.browser.servers.elsewhere()}>
              {(server) => <div data-slot="none">{t("vxs.browser.servers.elsewhere", { server: server() })}</div>}
            </Show>
            <Show when={props.inspect.active()}>
              <ServersMore browser={props.browser} check={check} />
            </Show>
            <Show when={runs() && props.browser.servers.rows().length > 0}>
              <div role="separator" />
              <button
                type="button"
                data-slot="all"
                disabled={!props.browser.servers.rows().some((server) => server.ours())}
                onClick={() => {
                  props.browser.servers.rows().forEach((server) => server.stop())
                  setServers(false)
                }}
              >
                {t("vxs.browser.servers.stopAll")}
              </button>
            </Show>
          </VxsPopoverContent>
        </VxsPopover>
        <VxsMenu open={menu()} onOpenChange={setMenu} placement="bottom-end" gutter={runs() ? 4 : 6}>
          <VxsMenuTrigger
            ref={setMore}
            data-slot="tool"
            data-hover
            aria-label={t("vxs.browser.more")}
            title={t("vxs.browser.more")}
          >
            <MoreGlyph />
          </VxsMenuTrigger>
          <Show
            when={props.inspect.active()}
            fallback={
              <MoreMenu
                browser={props.browser}
                inspect={props.inspect}
                ctx={props.ctx}
                check={check}
                onData={() => setData(true)}
              />
            }
          >
            <InspectMenu
              browser={props.browser}
              inspect={props.inspect}
              ctx={props.ctx}
              check={check}
              onData={() => setData(true)}
              onServers={() => setServers(true)}
            />
          </Show>
        </VxsMenu>
        {check.dialog()}
        <SiteData browser={props.browser} anchor={more} open={data()} onOpenChange={setData} />
        <Show
          when={!surface()}
          fallback={
            <Tool label={t("vxs.browser.collapse")} onClick={() => void away?.close(props.browser.contextId)}>
              <CollapseGlyph />
            </Tool>
          }
        >
          <Tool
            slot="window"
            label={t("vxs.browser.window")}
            title={away ? undefined : t("vxs.browser.window.off")}
            off={!away}
            onClick={toWindow}
          >
            <WindowGlyph />
          </Tool>
          <Tool
            slot="mode"
            label={t(runs() ? "vxs.browser.collapse" : "vxs.browser.expand")}
            onClick={() =>
              setBrowserView(props.browser.sessionKey, runs() ? sideView(props.browser.sessionKey) : "run")
            }
          >
            <Show when={runs()} fallback={<ExpandGlyph />}>
              <CollapseGlyph />
            </Show>
          </Tool>
          <Tool label={t("vxs.browser.close")} onClick={() => handFocus(props.onClose, AFTER_CLOSE)}>
            <CrossGlyph />
          </Tool>
        </Show>
      </div>
    </div>
  )
}

function PageTab(props: { browser: BrowserController; tab: BrowserAgentTab; selected: boolean; several: boolean }) {
  const t = props.browser.t
  const using = () => props.browser.using(props.tab)
  const title = () => props.browser.title(props.tab)
  return (
    <span
      data-slot="page"
      data-selected={props.selected ? "" : undefined}
      data-several={props.several ? "" : undefined}
    >
      <button
        type="button"
        role="tab"
        aria-selected={props.selected}
        tabIndex={props.selected || (props.browser.blank() && using()) ? 0 : -1}
        data-hover={props.selected ? undefined : ""}
        title={using() ? t("vxs.browser.tab.using", { title: title() }) : title()}
        onClick={() => void props.browser.pick(props.tab)}
      >
        <Show when={props.selected || using()}>
          <span data-slot="glyph">
            <Switch fallback={<GlobeGlyph />}>
              <Match when={using()}>
                <span data-slot="using">
                  <OrbitGlyph />
                </span>
              </Match>
              <Match when={isLocalBrowserUrl(props.tab.url)}>
                <span data-slot="local" />
              </Match>
            </Switch>
          </span>
        </Show>
        <span data-slot="name">{title()}</span>
      </button>
      <Show when={props.several}>
        <button
          type="button"
          data-slot="close"
          data-hover={using() ? undefined : ""}
          aria-disabled={using() ? true : undefined}
          aria-label={t("vxs.browser.tab.closeNamed", { title: title() })}
          title={using() ? t("vxs.browser.tab.using", { title: title() }) : t("vxs.browser.tab.close")}
          onClick={() => props.browser.closeTab(props.tab)}
        >
          <CrossGlyph size={10} width={2.25} />
        </button>
      </Show>
    </span>
  )
}

/** Opens the page in front in the user's own browser. */
function openExternal(browser: BrowserController) {
  const url = browser.front()?.url ?? ""
  const link = globalThis.window?.api
  if (link && "openLink" in link && typeof link.openLink === "function") return void link.openLink(url)
  const opened = globalThis.window?.open(url, "_blank")
  if (opened) {
    opened.opener = null
    return
  }
  showToast({ title: browser.t("vxs.browser.popupBlocked"), description: browser.t("vxs.browser.popupBlocked.detail") })
}

/**
 * The menu hands the focus back to its button as it goes. A popover open by then would take that for a click outside,
 * and close: it opens after that.
 */
function createAfterMenu() {
  let next: (() => void) | undefined
  return {
    open: (popover: () => void) => (next = popover),
    closed: () => {
      if (next) setTimeout(next)
      next = undefined
    },
  }
}

/** A picture of the page in front. A capture takes the page's turn from Vector while it drives. */
function ShotItem(props: { browser: BrowserController; name?: string; children: JSX.Element }) {
  return (
    // The title is around the row: a disabled row takes no pointer.
    <div role="none" data-vxs-menu-wraps title={toChat(props.browser, "screenshot").title}>
      <VxsMenuItem
        {...toChat(props.browser, "screenshot", {
          disabled: !props.browser.front()?.url || !props.browser.desktop || props.browser.phase() === "driving",
        })}
        title=""
        onSelect={() => props.browser.screenshot(props.name)}
      >
        {props.children}
      </VxsMenuItem>
    </div>
  )
}

/** The menu of the plain page (board Browser A) and of the full view (board Browser B). */
function MoreMenu(props: {
  browser: BrowserController
  inspect: Inspect
  ctx: PanelContext
  check: Check
  onData(): void
}) {
  const t = props.browser.t
  const command = useCommand()
  const url = () => props.browser.front()?.url ?? ""
  const after = createAfterMenu()
  const settings = () => openDoor("settings", { rest: "browser" }, props.ctx.bridge.open.settings)
  const sidebar = () => (props.ctx.sidebar.mode() === "expanded" ? "hide" : "show")
  const stands = () => browserRuns(props.browser.sessionKey)
  /** The full view's own (board Browser B). What only the other one has is one press away, beside the chat. */
  const stage = () => (
    <>
      <VxsMenuItem
        role="menuitemcheckbox"
        aria-checked={props.check.on()}
        class="vxs-browser-check"
        closeOnSelect={false}
        disabled={!props.check.usable()}
        onSelect={() => props.check.set(!props.check.on())}
        meta={<span aria-hidden="true" data-slot="track" data-on={props.check.on() ? "" : undefined} />}
      >
        {t("vxs.settings.browser.check")}
      </VxsMenuItem>
      <VxsMenuSeparator />
      <VxsMenuItem disabled={!browserDataApi()} onSelect={() => after.open(props.onData)}>
        {t("vxs.browser.menu.browsingData")}
      </VxsMenuItem>
      <VxsMenuItem onSelect={settings}>{t("vxs.browser.menu.permissions")}</VxsMenuItem>
      <VxsMenuSeparator />
      <VxsMenuItem disabled={!url()} onSelect={() => openExternal(props.browser)}>
        {t("vxs.browser.menu.system")}
      </VxsMenuItem>
      <VxsMenuItem
        meta={command.keybind("sidebar.toggle")}
        onSelect={() => handFocus(props.ctx.sidebar.toggle, SIDEBAR_TOGGLE, true)}
      >
        {t(sidebar() === "hide" ? "vxs.browser.menu.sidebar.hide" : "vxs.browser.menu.sidebar.show")}
      </VxsMenuItem>
      <div class="vxs-browser-off">{t("vxs.browser.menu.off")}</div>
    </>
  )
  return (
    <VxsMenuContent width={stands() ? 260 : 248} label={t("vxs.browser.options")} onCloseAutoFocus={after.closed}>
      <Show when={!stands()} fallback={stage()}>
        <ShotItem browser={props.browser}>{t("vxs.browser.menu.shot")}</ShotItem>
        {/* The plain page's row 2 has no place for Inspect's button (board Browser A), so it is turned on here. */}
        <Show when={props.inspect.available && !browserRuns(props.browser.sessionKey)}>
          <VxsMenuItem onSelect={props.inspect.toggle}>{t("vxs.inspect.menu")}</VxsMenuItem>
        </Show>
        <VxsMenuSeparator />
        <VxsMenuItem disabled={!url()} onSelect={() => openExternal(props.browser)}>
          {t("vxs.browser.menu.external")}
        </VxsMenuItem>
        <VxsMenuItem
          disabled={!url()}
          onSelect={() =>
            void navigator.clipboard
              .writeText(url())
              .catch(() => showToast({ variant: "error", title: t("vxs.browser.menu.copyFailed") }))
          }
        >
          {t("vxs.browser.menu.copy")}
        </VxsMenuItem>
        <VxsMenuSeparator />
        <VxsMenuItem disabled={!browserDataApi()} onSelect={() => after.open(props.onData)}>
          {t("vxs.browser.menu.data")}
        </VxsMenuItem>
        <VxsMenuItem onSelect={settings}>{t("vxs.browser.menu.settings")}</VxsMenuItem>
      </Show>
    </VxsMenuContent>
  )
}

type Check = ReturnType<typeof useBrowserCheck>

/** Board Browser C's own menu, while Inspect is on. */
function InspectMenu(props: {
  browser: BrowserController
  inspect: Inspect
  ctx: PanelContext
  check: Check
  onData(): void
  onServers(): void
}) {
  const t = props.browser.t
  const after = createAfterMenu()
  // The picture is as large as the page is drawn, so its name does not give the device's size.
  const name = () =>
    props.inspect.framed()
      ? t("vxs.inspect.shot.name", { device: t(`vxs.inspect.name.${props.inspect.device()}`) })
      : undefined
  const running = () => props.browser.servers.rows().filter((server) => server.status() === "running").length
  return (
    <VxsMenuContent width={272} label={t("vxs.browser.options")} onCloseAutoFocus={after.closed}>
      <ShotItem browser={props.browser} name={name()}>
        {t(props.inspect.framed() ? "vxs.inspect.shot" : "vxs.browser.menu.shot")}
      </ShotItem>
      <Show when={props.browser.desktop}>
        <VxsMenuItem
          role="menuitemcheckbox"
          aria-checked={props.inspect.light()}
          title={t("vxs.inspect.menu.light.title")}
          closeOnSelect={false}
          onSelect={props.inspect.toggleLight}
        >
          <span data-vxs-menu-check>
            <span>{t("vxs.inspect.menu.light")}</span>
            <SwitchTrack on={props.inspect.light()} />
          </span>
        </VxsMenuItem>
      </Show>
      <VxsMenuSeparator />
      <VxsMenuItem onSelect={() => after.open(props.onServers)}>
        <span data-vxs-menu-servers>
          <span>{t("vxs.browser.servers")}</span>
          <span>
            {running() ? t("vxs.inspect.menu.running", { count: running() }) : t("vxs.inspect.menu.running.none")}
          </span>
          <ChevronGlyph />
        </span>
      </VxsMenuItem>
      <Show when={props.browser.desktop}>
        <div role="none" data-vxs-menu-wraps>
          <VxsMenuItem
            role="menuitemcheckbox"
            aria-checked={props.check.on()}
            closeOnSelect={false}
            disabled={!props.check.usable()}
            onSelect={() => props.check.set(!props.check.on())}
          >
            <span data-vxs-menu-check>
              <span>{props.ctx.t("vxs.settings.browser.check")}</span>
              <SwitchTrack on={props.check.on()} />
            </span>
          </VxsMenuItem>
        </div>
      </Show>
      <VxsMenuSeparator />
      <VxsMenuItem disabled={!browserDataApi()} onSelect={() => after.open(props.onData)}>
        {t("vxs.inspect.menu.data")}
      </VxsMenuItem>
      <VxsMenuItem
        onSelect={() =>
          openDoor("settings", { rest: "browser/vxs.settings.browser.access" }, props.ctx.bridge.open.settings)
        }
      >
        {t("vxs.inspect.menu.permissions")}
      </VxsMenuItem>
      <VxsMenuSeparator />
      <VxsMenuItem disabled={!props.browser.front()?.url} onSelect={() => openExternal(props.browser)}>
        {t("vxs.inspect.menu.external")}
      </VxsMenuItem>
      <div data-vxs-menu-off>{t("vxs.inspect.menu.off")}</div>
    </VxsMenuContent>
  )
}

/** A switch as a row draws it: the row itself is what is pressed and named. */
const SwitchTrack = (props: { on: boolean }) => (
  <span aria-hidden="true" data-vxs-track={props.on ? "on" : "off"}>
    <span />
  </span>
)

/** Under the dev servers in Inspect (board Browser C): restarting them, and what Vector does with their pages. */
function ServersMore(props: { browser: BrowserController; check: Check }) {
  const t = props.browser.t
  return (
    <div data-slot="more">
      <div role="separator" />
      <For each={props.browser.servers.rows()}>
        {(server) => {
          const off = () => !server.ours() || server.status() !== "running"
          return (
            <button
              type="button"
              data-slot="line"
              aria-disabled={off() ? true : undefined}
              title={server.ours() ? undefined : t("vxs.browser.servers.restart.off")}
              onClick={() => (off() ? undefined : server.restart())}
            >
              {t("vxs.browser.servers.restart", { name: server.name })}
            </button>
          )
        }}
      </For>
      <Show when={props.browser.desktop}>
        <button
          type="button"
          role="switch"
          data-slot="line"
          aria-checked={props.check.on()}
          disabled={!props.check.usable()}
          onClick={() => props.check.set(!props.check.on())}
        >
          <span>{t("vxs.settings.browser.check")}</span>
          <SwitchTrack on={props.check.on()} />
        </button>
      </Show>
      <div data-slot="never">{t("vxs.browser.servers.never")}</div>
    </div>
  )
}

// ---- Row 2: the address and who is using the page ----

function ControlRow(props: { browser: BrowserController; inspect: Inspect; tools(place: HTMLElement): void }) {
  const t = props.browser.t
  const none = () => props.browser.blank()
  const phase = () => props.browser.phase()
  const line = () =>
    phase() === "driving" && !props.browser.held()
      ? "drive"
      : ["driving", "control", "waiting"].includes(phase())
        ? "control"
        : undefined
  return (
    <div
      role="toolbar"
      aria-label={t("vxs.browser.controls")}
      data-vxs-part="browser-controls"
      data-line={props.inspect.active() ? undefined : line()}
      data-inspect={props.inspect.framed() ? "" : undefined}
    >
      <Tool
        slot="back"
        label={t("vxs.browser.back")}
        history
        disabled={none() || !props.browser.back()}
        onClick={props.browser.goBack}
      >
        <BackGlyph />
      </Tool>
      <Tool
        label={t("vxs.browser.forward")}
        history
        disabled={none() || !props.browser.forward()}
        onClick={props.browser.goForward}
      >
        <ForwardGlyph />
      </Tool>
      <Tool
        slot={props.browser.loading() ? "loading" : "tool"}
        label={t("vxs.browser.reload")}
        disabled={none()}
        onClick={props.browser.reload}
      >
        <ReloadGlyph />
      </Tool>
      <Address browser={props.browser} inspect={props.inspect} />
      <Show when={line() && !browserRuns(props.browser.sessionKey) && !props.inspect.active()}>
        <RunControls browser={props.browser} />
      </Show>
      <div ref={props.tools} data-slot="inspect" />
      <InspectTools browser={props.browser} inspect={props.inspect} />
    </div>
  )
}

function Address(props: { browser: BrowserController; inspect: Inspect }) {
  const t = props.browser.t
  const [draft, setDraft] = createSignal<string>()
  let field: HTMLInputElement | undefined
  const url = () => props.browser.front()?.url ?? ""
  const parts = () => addressParts(url())
  const [focused, setFocused] = createSignal(false)
  // Beside Inspect's buttons the field has little room: until it is typed in it leaves out the protocol.
  const short = () => props.inspect.framed() && !focused() && !!parts().host
  const value = () => draft() ?? (short() ? `${parts().host}${parts().path}` : url())

  // An address kept for the user after Vector could not be stopped goes when another page comes, unless they are at it.
  createEffect(
    on(
      url,
      () => {
        if (document.activeElement !== field) setDraft(undefined)
      },
      { defer: true },
    ),
  )
  // A blank tab opens ready to type into, unless the user is typing somewhere else.
  const ready = () => {
    const active = document.activeElement
    if (
      active instanceof HTMLElement &&
      active.matches("input, textarea, [contenteditable]:not([contenteditable=false])")
    )
      return
    field?.focus()
  }
  createEffect(
    on(props.browser.blank, (blank) => {
      // A browser that was open at the last start comes back by itself, before anybody pressed a thing: it is blank until
      // the saved page is there, and must not take the keyboard from the message box.
      if (!blank || !handUsed()) return
      const frame = requestAnimationFrame(ready)
      onCleanup(() => cancelAnimationFrame(frame))
    }),
  )

  return (
    <form
      data-vxs-part="browser-address"
      data-blank={props.browser.blank() ? "" : undefined}
      onSubmit={(event) => {
        event.preventDefault()
        const typed = value().trim()
        if (!typed) return
        field?.blur()
        void props.browser.navigate(typed).then((taken) => {
          if (taken || draft() !== undefined) return
          setDraft(typed)
          ready()
        })
      }}
    >
      <Show when={props.inspect.framed() && !props.browser.loading()}>
        <span role="img" data-slot="loaded" aria-label={t("vxs.inspect.loaded")} title={t("vxs.inspect.loaded")} />
      </Show>
      <Show when={parts().secure}>
        <span data-slot="lock" title={t("vxs.browser.address.secure")}>
          <LockGlyph />
        </span>
      </Show>
      <Show when={parts().local && !props.inspect.framed()}>
        <span data-slot="local" title={t("vxs.browser.address.local")}>
          <span aria-hidden="true" />
          <span>localhost</span>
        </span>
      </Show>
      <span data-slot="field">
        <input
          ref={field}
          type="text"
          aria-label={t("vxs.browser.address")}
          placeholder={t("vxs.browser.address.placeholder")}
          spellcheck={false}
          autocomplete="off"
          disabled={!props.browser.desktop}
          value={value()}
          onFocus={(event) => {
            setFocused(true)
            event.currentTarget.select()
          }}
          onInput={(event) => setDraft(event.currentTarget.value)}
          onBlur={() => {
            setFocused(false)
            setDraft(undefined)
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return
            event.stopPropagation()
            setDraft(undefined)
            event.currentTarget.blur()
          }}
        />
        <Show when={!props.inspect.framed()}>
          <span data-slot="shown" aria-hidden="true">
            <span>{parts().host}</span>
            <span data-slot="path">{parts().path}</span>
          </span>
        </Show>
      </span>
      <Show when={!props.browser.blank()}>
        <button
          type="button"
          data-slot="shared"
          aria-label={t("vxs.browser.shared.label")}
          aria-pressed={!props.browser.private()}
          title={t(props.browser.private() ? "vxs.browser.private.title" : "vxs.browser.shared.title")}
          disabled={!props.browser.desktop}
          // The focus stays in the field: leaving it takes "Open URL" away, and this button would move from under the press.
          onMouseDown={(event) => focused() && event.preventDefault()}
          onClick={() => props.browser.share(props.browser.private())}
        >
          <span aria-hidden="true" />
          <span>{t(props.browser.private() ? "vxs.browser.private" : "vxs.browser.shared")}</span>
        </button>
      </Show>
      <Show when={props.inspect.framed()}>
        {/* Pressing it must not take the focus from the field: the typed address goes with it. */}
        <button
          type="submit"
          data-slot="go"
          aria-label={t("vxs.browser.address.open")}
          title={`${t("vxs.browser.address.open")}  ↵`}
          onMouseDown={(event) => event.preventDefault()}
        >
          <GoGlyph />
        </button>
      </Show>
    </form>
  )
}

const TOAST_REGIONS = '[data-vxs="toast-region"], [data-component="toast-v2-region"], [data-component="toast-region"]'
const TOASTS = '[data-vxs="toast"], [data-component="toast-v2"], [data-component="toast"]'
/** Between the page's end and a toast, and the least height of a page worth showing above one. */
const TOAST_GAP = 8
const PAGE_LEAST = 160
const lies = (box: DOMRect, page: DOMRect) =>
  box.width > 0 && box.right > page.left && box.left < page.right && box.bottom > page.top && box.top < page.bottom

const stopTitle = (browser: BrowserController) =>
  browser.t(browser.phase() === "driving" ? "vxs.browser.stop.key" : "vxs.browser.stop")

/** Brings the user to the question, wherever the chat is: this window, the card over the page, or the main window. */
function review(browser: BrowserController) {
  const api = browserWindowApi()
  if (surface()) return void api?.showChat()
  if (!browserRuns(browser.sessionKey)) return focusAsk()
  setRunCard(browser.sessionKey, { minimized: false, tab: "chat" })
  if (!api?.chatCard) return void requestAnimationFrame(focusAsk)
  // The button is pressed in this page; the question is in the card's, which needs the keyboard to be answered.
  cardKeys.take?.()
  askCopies(browser.sessionKey, { do: "review" })
}

/** The full view's one line about who is using the page, in row 1 (board Browser B). */
function RunPill(props: { browser: BrowserController }) {
  const t = props.browser.t
  const phase = () => props.browser.phase()
  return (
    <div
      role="group"
      aria-label={t("vxs.browser.who")}
      title={props.browser.who()}
      data-vxs-part="browser-run"
      data-pill={props.browser.held() ? "control" : phase()}
    >
      <span data-slot="glyph">
        <Switch fallback={<OrbitGlyph />}>
          <Match when={phase() === "waiting"}>
            <NeedsGlyph />
          </Match>
          <Match when={phase() === "control" || props.browser.held()}>
            <PausedGlyph />
          </Match>
        </Switch>
      </span>
      <span role="status" data-slot="state">
        {t(
          phase() === "waiting"
            ? "vxs.browser.run.waiting"
            : phase() === "control"
              ? "vxs.browser.run.control"
              : props.browser.held()
                ? "vxs.browser.run.private"
                : "vxs.browser.run.driving",
        )}
      </span>
      <Switch>
        <Match when={phase() === "waiting"}>
          <button
            type="button"
            data-slot="bordered"
            title={t("vxs.browser.review.title")}
            onClick={() => review(props.browser)}
          >
            {t("vxs.browser.review")}
          </button>
        </Match>
        <Match when={phase() === "control"}>
          <button
            type="button"
            data-slot="primary"
            title={t("vxs.browser.giveBack.title")}
            disabled={props.browser.giving()}
            onClick={props.browser.giveBack}
          >
            {t("vxs.browser.giveBack")}
          </button>
        </Match>
        <Match when={phase() === "driving"}>
          <button
            type="button"
            data-slot="filled"
            title={t("vxs.browser.takeOver.title")}
            onClick={props.browser.takeOver}
          >
            {t("vxs.browser.takeOver")}
          </button>
        </Match>
      </Switch>
      <Show when={phase() !== "waiting"}>
        <Tool slot="end" label={t("vxs.browser.stop")} title={stopTitle(props.browser)} onClick={props.browser.stop}>
          <span data-slot="stop" />
        </Tool>
      </Show>
    </div>
  )
}

function RunControls(props: { browser: BrowserController }) {
  const t = props.browser.t
  const phase = () => props.browser.phase()
  return (
    <div role="group" aria-label={t("vxs.browser.who")} title={props.browser.who()} data-vxs-part="browser-run">
      <span role="status" data-slot="said">
        {props.browser.said()}
      </span>
      <Switch>
        <Match when={phase() === "waiting"}>
          <button
            type="button"
            data-slot="bordered"
            data-hover
            title={t("vxs.browser.review.title")}
            onClick={() => review(props.browser)}
          >
            <span data-slot="needs">
              <NeedsGlyph />
            </span>
            {t("vxs.browser.review")}
          </button>
        </Match>
        <Match when={phase() === "control"}>
          <button
            type="button"
            data-slot="primary"
            title={t("vxs.browser.giveBack.title")}
            disabled={props.browser.giving()}
            onClick={props.browser.giveBack}
          >
            {t("vxs.browser.giveBack")}
          </button>
        </Match>
        <Match when={props.browser.blank() && props.browser.vectorsPage()}>
          <button
            type="button"
            data-slot="plain"
            data-hover
            title={t("vxs.browser.show.title")}
            onClick={props.browser.showAgentTab}
          >
            <span data-slot="using">
              <OrbitGlyph />
            </span>
            {t("vxs.browser.show")}
          </button>
        </Match>
        <Match when={phase() === "driving"}>
          <button
            type="button"
            data-slot="bordered"
            data-hover
            title={t("vxs.browser.takeOver.title")}
            onClick={props.browser.takeOver}
          >
            <span data-slot="using">
              <OrbitGlyph />
            </span>
            {t("vxs.browser.takeOver")}
          </button>
        </Match>
      </Switch>
      <Show when={phase() !== "waiting"}>
        <Tool label={t("vxs.browser.stop")} title={stopTitle(props.browser)} onClick={props.browser.stop}>
          <span data-slot="stop" />
        </Tool>
      </Show>
    </div>
  )
}

// ---- The blank page and the dev servers ----

type Server = ReturnType<BrowserController["servers"]["rows"]>[number]

function BlankPage(props: { browser: BrowserController }) {
  const t = props.browser.t
  return (
    <div data-slot="blank">
      <Show
        when={props.browser.servers.rows().length > 0}
        fallback={
          <Show when={!props.browser.servers.loading()}>
            <div data-slot="wait">
              <span>{t("vxs.browser.waiting")}</span>
              <span>{t(props.browser.desktop ? "vxs.browser.waiting.detail" : "vxs.browser.desktopOnly")}</span>
            </div>
          </Show>
        }
      >
        <div role="group" aria-label={t("vxs.browser.servers")} data-slot="card">
          <For each={props.browser.servers.rows()}>
            {(server) => <ServerRow card browser={props.browser} server={server} />}
          </For>
        </div>
        <Show when={!props.browser.desktop || props.browser.servers.elsewhere()}>
          <div data-slot="wait">
            <span>
              {props.browser.desktop
                ? t("vxs.browser.servers.elsewhere", { server: props.browser.servers.elsewhere() ?? "" })
                : t("vxs.browser.desktopOnly")}
            </span>
          </div>
        </Show>
      </Show>
      <ImportSigninsLink />
    </div>
  )
}

/** The same in the full view (board Browser B): a dot, the name, the port and one word. */
function RunServerRow(props: { browser: BrowserController; server: Server; onOpen(): void }) {
  const t = props.browser.t
  const name = () => props.server.name
  const act = () => {
    const status = props.server.status()
    if (status === "starting")
      return {
        word: t("vxs.browser.servers.starting"),
        label: t("vxs.browser.servers.startingNamed", { name: name() }),
        run: () => {},
      }
    if (props.server.ours())
      return {
        word: t("vxs.browser.servers.end"),
        label: t("vxs.browser.servers.stop", { name: name() }),
        run: props.server.stop,
      }
    if (status === "running")
      return {
        word: t("vxs.browser.servers.go"),
        label: t("vxs.browser.servers.open", { name: name() }),
        run: () => {
          props.onOpen()
          props.server.open()
        },
      }
    const opens = !props.server.elsewhere() && props.browser.blank()
    return {
      word: t("vxs.browser.servers.run"),
      label: t(opens ? "vxs.browser.servers.startOpen" : "vxs.browser.servers.start", { name: name() }),
      run: () => props.server.start(opens),
    }
  }
  return (
    <div data-slot="run-server">
      <span aria-hidden="true" data-slot="dot" data-on={props.server.status() === "running" ? "" : undefined} />
      <span data-slot="name">{name()}</span>
      <span data-slot="port">{props.server.port}</span>
      <button
        type="button"
        // Still in reach while it starts: turned off it would drop the focus of whoever pressed Start.
        aria-disabled={props.server.status() === "starting" ? true : undefined}
        aria-label={act().label}
        title={act().label}
        onClick={() => act().run()}
      >
        {act().word}
      </button>
    </div>
  )
}

function ServerRow(props: { browser: BrowserController; server: Server; card?: boolean; onOpen?(): void }) {
  const t = props.browser.t
  // Any program can hold the port, so only a server started here is said to run.
  const answering = () =>
    props.server.elsewhere()
      ? t("vxs.browser.servers.startedOn", { server: props.server.elsewhere()! })
      : props.server.ours()
        ? t("vxs.browser.servers.running")
        : t("vxs.browser.servers.answering", { address: props.server.address })
  return (
    <div data-slot="server">
      <span data-slot="glyph">
        <ServersGlyph />
      </span>
      <span data-slot="name">{props.server.name}</span>
      <span data-slot="gap" />
      <Show when={props.server.status() === "starting"}>
        <span role="status" data-slot="starting">
          {t("vxs.browser.servers.starting")}
        </span>
      </Show>
      <Show when={props.server.status() === "running"}>
        <span role="img" data-slot="running" aria-label={answering()} title={answering()} />
      </Show>
      <span data-slot="port">{props.server.port}</span>
      <ServerAction browser={props.browser} server={props.server} card={props.card} onOpen={props.onOpen} />
    </div>
  )
}

/** Starts, stops or opens one dev server, whichever it can do now. */
function ServerAction(props: { browser: BrowserController; server: Server; card?: boolean; onOpen?(): void }) {
  const t = props.browser.t
  const name = () => props.server.name
  const act = () => {
    const status = props.server.status()
    const opens = !props.server.elsewhere() && (props.card || props.browser.blank())
    if (status === "starting")
      return { label: t("vxs.browser.servers.startingNamed", { name: name() }), glyph: "spin", run: () => {} }
    // Also one that never answered: it still runs in its terminal tab.
    if (props.server.ours() && (status === "stopped" || !props.card || props.server.elsewhere()))
      return { label: t("vxs.browser.servers.stop", { name: name() }), glyph: "stop", run: props.server.stop }
    if (status === "running")
      return {
        label: t("vxs.browser.servers.open", { name: name() }),
        title: t("vxs.browser.servers.openTitle", { address: props.server.address }),
        glyph: "open",
        run: () => {
          props.onOpen?.()
          props.server.open()
        },
      }
    return {
      label: t("vxs.browser.servers.start", { name: name() }),
      title: opens ? t("vxs.browser.servers.startOpen", { name: name() }) : undefined,
      glyph: "play",
      run: () => props.server.start(opens),
    }
  }
  return (
    <button
      type="button"
      data-slot="play"
      // Still in reach while it starts: turned off it would drop the focus of whoever pressed Start.
      aria-disabled={act().glyph === "spin" ? true : undefined}
      aria-label={act().label}
      title={act().title ?? act().label}
      onClick={() => act().run()}
    >
      <Switch>
        <Match when={act().glyph === "play"}>
          <PlayGlyph />
        </Match>
        <Match when={act().glyph === "spin"}>
          <SpinGlyph />
        </Match>
        <Match when={act().glyph === "stop"}>
          <span data-slot="square" />
        </Match>
        <Match when={act().glyph === "open"}>
          <GoGlyph />
        </Match>
      </Switch>
    </button>
  )
}
