// The Browser beside the chat (board Browser A): its tabs, the address, who is using the page, the page and the steps.
// The rows here are the panel's own top rows: the side panel's strip steps aside while this pane is up (browser.css).
import { VxsMenu, VxsMenuContent, VxsMenuItem, VxsMenuSeparator, VxsMenuTrigger } from "@vectordevai/ui/signature/recipes/menu"
import { VxsPopover, VxsPopoverContent, VxsPopoverTrigger } from "@vectordevai/ui/signature/recipes/popover"
import { createEffect, createSignal, For, Match, on, onCleanup, onMount, Show, Switch, type JSX } from "solid-js"
import type { BrowserAgentTab } from "@/features/browser-agent/types"
import { isLocalBrowserUrl } from "@/features/browser-agent/types"
import { useSessionLayout } from "@/pages/session/session-layout"
import { showToast } from "@/utils/toast"
import type { PanelContext } from "../../registry/context"
import { addressParts } from "./browser-state"
import { createBrowserController, type BrowserController } from "./controller"
import { BrowserFilm } from "./film"
import {
  BackGlyph,
  CrossGlyph,
  ExpandGlyph,
  ForwardGlyph,
  GlobeGlyph,
  GoGlyph,
  LockGlyph,
  MoreGlyph,
  NeedsGlyph,
  OrbitGlyph,
  PickGlyph,
  PlayGlyph,
  PlusGlyph,
  ReloadGlyph,
  ServersGlyph,
  SpinGlyph,
} from "./glyphs"
import { ImportSigninsLink } from "./import-signins"
import { INSPECT_VIEW_AVAILABLE } from "./inspect-view"
import { RUN_VIEW_AVAILABLE } from "./run-view"
import { StepsDrawer } from "./steps-drawer"

/** The pane shows one session's browser for its whole life, so a new session gets a new pane. */
export function BrowserPane(props: { ctx: PanelContext }) {
  const layout = useSessionLayout()
  // The same rule today's panel is mounted under: the side panel is open and Browser is in front.
  const key = () =>
    layout.view().reviewPanel.opened() && layout.tabs().active() === "preview" ? layout.sessionKey() : undefined
  return (
    <Show when={key()} keyed>
      {(sessionKey) => (
        <Pane
          ctx={props.ctx}
          sessionKey={sessionKey}
          contextId={layout.params.id ?? sessionKey}
          onClose={() => {
            layout.tabs().close("preview")
            layout.view().reviewPanel.close()
          }}
        />
      )}
    </Show>
  )
}

function Pane(props: { ctx: PanelContext; sessionKey: string; contextId: string; onClose(): void }) {
  const browser = createBrowserController({
    ctx: props.ctx,
    contextId: props.contextId,
    sessionKey: props.sessionKey,
  })
  let section: HTMLElement | undefined
  // The "+" a user picks Browser from is in the strip this pane hides, so its focus would fall to nothing. The menu it
  // was picked in still holds the focus while it closes, for as long as that takes, so this waits for the menu to go.
  onMount(() => {
    const timer = setInterval(() => {
      const on = document.activeElement
      if (on?.closest('[role="menu"]')) return
      clearInterval(timer)
      if (on && on !== document.body && on.checkVisibility()) return
      section?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true })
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
        inRun = !!pressed?.closest('[data-vxs-part="browser-run"]')
      },
      { capture: true },
    ),
  )
  createEffect(
    on(
      [browser.phase, browser.blank, () => browser.tabs().length, browser.giving],
      () => {
        const frame = requestAnimationFrame(() => {
          if (!pressed || pressed.isConnected || document.activeElement !== document.body) return
          const next = inRun
            ? section?.querySelector<HTMLButtonElement>('[data-vxs-part="browser-run"] button')
            : undefined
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
  onMount(() => {
    if (!browser.desktop) return
    // Menus and popovers of the rest of the app (the header's Panels menu lies over this panel) would open under the
    // page. Each is a child of the body for as long as it is open.
    const look = () => {
      const page = browser.viewport()?.getBoundingClientRect()
      if (!page) return
      const over = [...document.querySelectorAll("body > * [data-popper-positioner], body > [data-popper-positioner]")]
        .filter((node) => !node.querySelector('[role="tooltip"]'))
        .map((node) => node.getBoundingClientRect())
        .some((box) => box.width > 0 && box.right > page.left && box.left < page.right && box.bottom > page.top && box.top < page.bottom)
      browser.cover("other", over)
    }
    // A popover is placed a moment after it is added.
    const observer = new MutationObserver(() => {
      requestAnimationFrame(look)
      setTimeout(look, 120)
    })
    observer.observe(document.body, { childList: true })
    onCleanup(() => observer.disconnect())
  })
  return (
    <section ref={section} data-vxs-browser data-phase={browser.phase()} aria-label={browser.t("vxs.browser.label")}>
      <TabRow browser={browser} onClose={props.onClose} />
      <ControlRow browser={browser} />
      <div data-vxs-part="browser-page" data-driving={browser.drivingFront() ? "" : undefined}>
        <div data-slot="viewport" ref={browser.setViewport} data-blank={browser.blank() ? "" : undefined}>
          <Show when={browser.blank()}>
            <BlankPage browser={browser} />
          </Show>
        </div>
      </div>
      <Show when={browser.tabs().length > 0}>
        <StepsDrawer browser={browser} />
      </Show>
      <BrowserFilm browser={browser} />
    </section>
  )
}

/** A 28 px button of the panel's rows. `off` keeps it in place and named while what it opens is not there. */
function Tool(props: {
  label: string
  title?: string
  slot?: string
  disabled?: boolean
  off?: boolean
  onClick?(): void
  children: JSX.Element
}) {
  return (
    <button
      type="button"
      data-slot={props.slot ?? "tool"}
      data-hover={props.off ? undefined : ""}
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

function TabRow(props: { browser: BrowserController; onClose(): void }) {
  const t = props.browser.t
  const [servers, setServers] = createSignal(false)
  const [menu, setMenu] = createSignal(false)
  createEffect(on(servers, (open) => props.browser.cover("servers", open), { defer: true }))
  createEffect(on(menu, (open) => props.browser.cover("menu", open), { defer: true }))
  const several = () => props.browser.tabs().length + (props.browser.showBlank() ? 1 : 0) > 1

  // A narrow panel can cut the front tab down to a letter: the row then scrolls to it. A tab that shows half of itself
  // or more stays where it is, so the row does not jump under the pointer.
  let list: HTMLDivElement | undefined
  const reveal = () => {
    const tab = list?.querySelector<HTMLElement>("[data-selected]")
    if (!list || !tab) return
    const [row, box] = [list.getBoundingClientRect(), tab.getBoundingClientRect()]
    const seen = Math.min(row.right, box.right) - Math.max(row.left, box.left)
    if (seen >= box.width / 2) return
    list.scrollLeft += box.left < row.left ? box.left - row.left : Math.min(box.right - row.right, box.left - row.left)
  }
  createEffect(
    on([props.browser.front, props.browser.blank], () => {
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
              several={several()}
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
      <div data-slot="tools">
        <VxsPopover open={servers()} onOpenChange={setServers} placement="bottom-end">
          <VxsPopoverTrigger
            data-slot="tool"
            data-hover
            aria-label={t("vxs.browser.servers")}
            title={t("vxs.browser.servers")}
          >
            <ServersGlyph />
          </VxsPopoverTrigger>
          <VxsPopoverContent width={300} aria-label={t("vxs.browser.servers")} aria-labelledby="" data-vxs-browser-servers>
            <div data-slot="heading">{t("vxs.browser.servers.in", { project: props.browser.project() })}</div>
            <For
              each={props.browser.servers.rows()}
              fallback={
                <Show when={!props.browser.servers.loading()}>
                  <div data-slot="none">{t("vxs.browser.servers.none")}</div>
                </Show>
              }
            >
              {(server) => <ServerRow browser={props.browser} server={server} onOpen={() => setServers(false)} />}
            </For>
          </VxsPopoverContent>
        </VxsPopover>
        <VxsMenu open={menu()} onOpenChange={setMenu} placement="bottom-end">
          <VxsMenuTrigger data-slot="tool" data-hover aria-label={t("vxs.browser.more")} title={t("vxs.browser.more")}>
            <MoreGlyph />
          </VxsMenuTrigger>
          <MoreMenu browser={props.browser} />
        </VxsMenu>
        <Tool label={t("vxs.browser.expand")} off={!RUN_VIEW_AVAILABLE}>
          <ExpandGlyph />
        </Tool>
        <Tool label={t("vxs.browser.close")} onClick={props.onClose}>
          <CrossGlyph />
        </Tool>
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

function MoreMenu(props: { browser: BrowserController }) {
  const t = props.browser.t
  const url = () => props.browser.front()?.url ?? ""
  const external = () => {
    const link = globalThis.window?.api
    if (link && "openLink" in link && typeof link.openLink === "function") return void link.openLink(url())
    const opened = globalThis.window?.open(url(), "_blank")
    if (opened) {
      opened.opener = null
      return
    }
    showToast({ title: t("vxs.browser.popupBlocked"), description: t("vxs.browser.popupBlocked.detail") })
  }
  return (
    <VxsMenuContent width={248} label={t("vxs.browser.options")}>
      {/* A capture takes the page's turn from Vector while it drives. */}
      <VxsMenuItem
        disabled={!url() || !props.browser.desktop || props.browser.phase() === "driving"}
        onSelect={props.browser.screenshot}
      >
        {t("vxs.browser.menu.shot")}
      </VxsMenuItem>
      <VxsMenuSeparator />
      <VxsMenuItem disabled={!url()} onSelect={external}>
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
    </VxsMenuContent>
  )
}

// ---- Row 2: the address and who is using the page ----

function ControlRow(props: { browser: BrowserController }) {
  const t = props.browser.t
  const none = () => props.browser.blank()
  const phase = () => props.browser.phase()
  const line = () => (phase() === "driving" ? "drive" : ["control", "waiting"].includes(phase()) ? "control" : undefined)
  return (
    <div role="toolbar" aria-label={t("vxs.browser.controls")} data-vxs-part="browser-controls" data-line={line()}>
      <Tool
        slot="back"
        label={t("vxs.browser.back")}
        disabled={none() || !props.browser.back()}
        onClick={props.browser.goBack}
      >
        <BackGlyph />
      </Tool>
      <Tool
        label={t("vxs.browser.forward")}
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
      <Address browser={props.browser} />
      <Show when={line()}>
        <RunControls browser={props.browser} />
      </Show>
      <Tool label={t("vxs.browser.pick")} disabled={none()} off={!INSPECT_VIEW_AVAILABLE}>
        <PickGlyph />
      </Tool>
    </div>
  )
}

function Address(props: { browser: BrowserController }) {
  const t = props.browser.t
  const [draft, setDraft] = createSignal<string>()
  let field: HTMLInputElement | undefined
  const url = () => props.browser.front()?.url ?? ""
  const parts = () => addressParts(url())
  const value = () => draft() ?? url()

  // A blank tab opens ready to type into, unless the user is typing somewhere else.
  const ready = () => {
    const active = document.activeElement
    if (active instanceof HTMLElement && active.matches("input, textarea, [contenteditable]:not([contenteditable=false])"))
      return
    field?.focus()
  }
  createEffect(
    on(props.browser.blank, (blank) => {
      if (!blank) return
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
        void props.browser.navigate(typed)
      }}
    >
      <Show when={parts().secure}>
        <span data-slot="lock" title={t("vxs.browser.address.secure")}>
          <LockGlyph />
        </span>
      </Show>
      <Show when={parts().local}>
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
          onFocus={(event) => event.currentTarget.select()}
          onInput={(event) => setDraft(event.currentTarget.value)}
          onBlur={() => setDraft(undefined)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return
            event.stopPropagation()
            setDraft(undefined)
            event.currentTarget.blur()
          }}
        />
        <span data-slot="shown" aria-hidden="true">
          <span>{parts().host}</span>
          <span data-slot="path">{parts().path}</span>
        </span>
      </span>
      <Show when={!props.browser.blank()}>
        <span data-slot="shared" title={t("vxs.browser.shared.title")}>
          <span aria-hidden="true" />
          <span>{t("vxs.browser.shared")}</span>
        </span>
      </Show>
    </form>
  )
}

function RunControls(props: { browser: BrowserController }) {
  const t = props.browser.t
  const phase = () => props.browser.phase()
  // The ask itself is answered in the chat's own prompt; this only brings the user to it.
  const review = () => {
    const dock = document.querySelector<HTMLElement>('[data-component="dock-prompt"][data-kind="permission"]')
    dock?.scrollIntoView({ block: "nearest" })
    dock?.querySelector<HTMLElement>("button:not(:disabled)")?.focus()
  }
  return (
    <div role="group" aria-label={t("vxs.browser.who")} title={props.browser.who()} data-vxs-part="browser-run">
      <span role="status" data-slot="said">
        {props.browser.who()}
      </span>
      <Switch>
        <Match when={phase() === "waiting"}>
          <button type="button" data-slot="bordered" data-hover title={t("vxs.browser.review.title")} onClick={review}>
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
        <Match when={props.browser.blank()}>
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
        <Tool label={t("vxs.browser.stop")} onClick={props.browser.stop}>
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
        <Show when={!props.browser.desktop}>
          <div data-slot="wait">
            <span>{t("vxs.browser.desktopOnly")}</span>
          </div>
        </Show>
      </Show>
      <ImportSigninsLink />
    </div>
  )
}

function ServerRow(props: { browser: BrowserController; server: Server; card?: boolean; onOpen?(): void }) {
  const t = props.browser.t
  const name = () => props.server.name
  const act = () => {
    const status = props.server.status()
    const opens = props.card || props.browser.blank()
    if (status === "starting")
      return { label: t("vxs.browser.servers.startingNamed", { name: name() }), glyph: "spin", run: () => {} }
    // Also one that never answered: it still runs in its terminal tab.
    if (props.server.ours() && (status === "stopped" || !props.card))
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
  // Any program can hold the port, so only a server started here is said to run.
  const answering = () =>
    props.server.ours()
      ? t("vxs.browser.servers.running")
      : t("vxs.browser.servers.answering", { address: props.server.address })
  return (
    <div data-slot="server">
      <span data-slot="glyph">
        <ServersGlyph />
      </span>
      <span data-slot="name">{name()}</span>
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
      <button
        type="button"
        data-slot="play"
        disabled={act().glyph === "spin"}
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
    </div>
  )
}
