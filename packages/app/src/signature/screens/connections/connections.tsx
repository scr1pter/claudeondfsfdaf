// Connected tools (SCREENS 6, board Connections): everything Vector can use or hand work to, where it runs, where it
// sends the code and whether it can work now. Opens from More › Connected tools, and with its MCP or Plugins dialog from
// More › MCP and More › Plugins (/place/connections/mcp, /place/connections/plugins).
import type { Connect } from "@vectordevai/schema/connect"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { createScrolledHairline } from "@vectordevai/ui/signature/recipes/route-header"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { getFilename } from "@vectordevai/core/util/path"
import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show, type JSX } from "solid-js"
import { useRunningWork } from "@/components/settings-v2/use-running-work"
import { usePlatform } from "@/context/platform"
import { SDKProvider } from "@/context/sdk"
import { useServer } from "@/context/server"
import { useServerSync } from "@/context/server-sync"
import { DialogHostedJobs } from "@/features/cloud/hosted/hosted-composer"
import { hostedErrorText } from "@/features/cloud/hosted/hosted-model"
import { DialogAllowSource } from "@/features/local/allow-dialog"
import { offInLocal } from "@/features/local/local-model"
import { sessionHref } from "@/utils/session-route"
import { showToast } from "@/utils/toast"
import { openDoor } from "../../frame/doors"
import { useFrameContext } from "../../frame/frame-context"
import { headerPaddingLeft } from "../../frame/sidebar-store"
import type { PlaceProps } from "../../registry/places"
import { useSettingsRepository } from "../../settings/page-data"
import { canBack, canForward, historyBack } from "../../sidebar/top/history"
import { createPlaceClose } from "./close-place"
import {
  PLACES,
  placeCounts,
  refusedServer,
  toolRows,
  visibleRows,
  reviewsGoTo,
  type ToolAction,
  type ToolPlace,
  type ToolRow,
} from "./connections-model"
import { CloseMark, LockMark } from "./glyphs"
import { McpDialog } from "./mcp-dialog"
import { PluginsDialog } from "./plugins-dialog"
import { ReviewLoops, ReviewRuns } from "./review-loops"
import { fixInSession, openBrowser, runWorkflow } from "./session-steps"
import { createStopWork, StopWorkDialog } from "./stop-work"
import { ToolTable, type ManageDialog } from "./tool-table"
import {
  Feed,
  Feeds,
  useConnectedReader,
  useRepositoryTools,
  useToolSources,
  type ConnectedReader,
  type RepositoryTools,
} from "./tool-sources"

/** A dialog was closed by going on to the list, so its own step is still behind it, also once the screen was left. */
const steps = { behind: false }

const SEGMENTS = ["all", ...PLACES] as const

export default function ConnectionsScreen(props: PlaceProps) {
  // The recent one stands in only when no task is open: what is switched here is never switched in another repository.
  const directory = createMemo(useSettingsRepository())
  return (
    <Show when={directory()} keyed fallback={<Screen rest={props.rest} />}>
      {(path) => (
        <SDKProvider directory={path}>
          <InRepository rest={props.rest} />
        </SDKProvider>
      )}
    </Show>
  )
}

function InRepository(props: { rest: string }) {
  const repository = useRepositoryTools()
  return <Screen rest={props.rest} repository={repository} />
}

function Screen(props: { rest: string; repository?: RepositoryTools }) {
  const ctx = useFrameContext()
  const dialog = useDialog()
  const platform = usePlatform()
  const server = useServer()
  const serverSync = useServerSync()
  const work = useRunningWork({ settled: true })
  const stopWork = createStopWork(work.currentWork)
  const hairline = createScrolledHairline()
  const [connected, setConnected] = createSignal<ConnectedReader>()
  const [segment, setSegment] = createSignal<"all" | ToolPlace>("all")
  const [query, setQuery] = createSignal("")
  const [selected, setSelected] = createSignal<string | undefined>("vectorscope")
  const [content, setContent] = createSignal<HTMLElement>()
  // The first Escape clears the filter, wherever the focus is; the next one leaves the screen.
  const place = createPlaceClose(ctx, "connections", () => {
    if (!query()) return false
    setQuery("")
    return true
  })

  const directory = () => props.repository?.directory()
  // The engine should answer for this repository and has not: still on its way, or it could not be read.
  const missing = () => {
    const reader = connected()
    return serverSync().capabilities().connections && !!directory() && !!reader && !reader.seen() ? reader : undefined
  }
  const unread = () => missing()?.loading() === false
  const tools = useToolSources({
    repository: props.repository,
    directory,
    connected: () => ({
      members: connected()?.seen()?.members ?? [],
      runs: connected()?.seen()?.runs ?? [],
      unread: unread(),
    }),
  })
  const rows = createMemo(() => toolRows(tools.sources(), ctx.t))
  const shown = createMemo(() => visibleRows(rows(), { place: segment(), query: query() }, ctx.t))
  const counts = createMemo(() => placeCounts(rows()))
  const name = () => {
    const path = directory()
    if (!path || server.key === server.windowKey) return path && getFilename(path)
    return ctx.t("vxs.connections.repository.on", { repository: getFilename(path), server: server.name })
  }
  const subtitle = () => {
    const count = rows().length
    const repository = name()
    if (!repository) return count === 1 ? ctx.t("vxs.connections.count.one") : ctx.t("vxs.connections.count", { count })
    return count === 1
      ? ctx.t("vxs.connections.subtitle.one", { repository })
      : ctx.t("vxs.connections.subtitle", { repository, count })
  }

  // The dialogs have addresses, so More › MCP opens one also while this screen is already there. Closing one goes back a
  // step when it was opened from here (closeDialog).
  const address = createMemo((): ManageDialog | undefined =>
    props.rest === "mcp" || props.rest === "plugins" ? props.rest : undefined,
  )
  const [open, setOpen] = createSignal<ManageDialog | undefined>(address())
  const opener: {
    element?: HTMLElement
    /** Opened from this screen, which is the step before the dialog's in the history. */
    here?: boolean
  } = {}
  createEffect(
    on(
      address,
      (id) => {
        if (place.closing()) return
        if (!id) opener.here = false
        if (!id || !steps.behind) return void setOpen(id)
        // Back passes by a dialog that was closed. The history knows a moment later whether this was Back.
        const timer = setTimeout(() => (canForward() ? historyBack(ctx.trigger) : setOpen(id)))
        onCleanup(() => clearTimeout(timer))
      },
      { defer: true },
    ),
  )
  const focused = () => (document.activeElement instanceof HTMLElement ? document.activeElement : undefined)
  const manage = (id: ManageDialog) => {
    opener.element = focused()
    opener.here = true
    ctx.openPlace("connections", id)
  }
  // Opened from this screen, closing is a step back, so Back does not bring the closed dialog up again.
  const closeDialog = () => {
    if (!open()) return
    setOpen(undefined)
    if (opener.here && canBack()) return historyBack(ctx.trigger)
    steps.behind = true
    ctx.openPlace("connections")
  }
  const restore = () => (opener.element?.isConnected ? opener.element : content())
  /** Today's dialogs over this screen: the focus goes back to the button that opened one. */
  const showDialog = (element: () => JSX.Element) => {
    const from = focused()
    dialog.show(element, () => setTimeout(() => (from?.isConnected ? from : content())?.focus({ preventScroll: true })))
  }
  createEffect(
    on(open, (id) => {
      if (!id || props.repository) return
      showVxsToast({
        title: ctx.t("vxs.connections.openRepository.title"),
        description: ctx.t(`vxs.connections.openRepository.${id}`),
        icon: (
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.25"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <circle cx="8" cy="8" r="6.1" />
            <path d="M8 7.2v3.6" />
            <circle cx="8" cy="5.1" r="0.7" fill="currentColor" stroke="none" />
          </svg>
        ),
      })
      closeDialog()
    }),
  )

  const fail = (error: unknown) =>
    showToast({
      variant: "error",
      title: ctx.t("vxs.connections.failed"),
      description: error instanceof Error ? error.message : String(error),
    })
  const rootOf = (sessionID: string): string => {
    const parent = serverSync().session.get(sessionID)?.parentID
    return parent ? rootOf(parent) : sessionID
  }
  const allow = (id: string) => {
    const reader = tools.local()
    const status = tools.status()
    const client = reader?.client()
    const item = status && offInLocal(status).find((entry) => entry.source.id === id)
    if (!reader || !client || !item) return
    showDialog(() => (
      <DialogAllowSource
        source={item.source}
        status={status}
        client={client}
        onDone={() => {
          reader.refresh()
          // The engine does not try a server again by itself, so the ones it refused are started now.
          if (id !== "mcp-remote") return
          const stopped = props.repository?.mcp().filter((server) => refusedServer(server) !== undefined) ?? []
          stopped.forEach((server) => props.repository?.turn(server.name, true))
        }}
      />
    ))
  }
  const watchCloud = async (id: string) => {
    const answer = await platform.hosted?.liveView({ id, mode: "view" }).catch(() => undefined)
    if (!answer?.ok) fail(new Error(hostedErrorText(answer)))
  }

  // What became of the server the person turned on, off or signed in to is said aloud too: its row changes silently.
  const [turned, setTurned] = createSignal<string>()
  const [said, setSaid] = createSignal("")
  const turn = (name: string, on: boolean) => {
    setTurned(`mcp:${name}`)
    props.repository?.turn(name, on)
  }
  createEffect(
    on(
      () => rows().find((row) => row.id === turned()),
      (row, before) => {
        if (row && before?.id === row.id && before.reason !== row.reason) setSaid(`${row.name}: ${row.reason ?? ""}`)
      },
    ),
  )

  const act = (action: ToolAction, row: ToolRow) => {
    const target = action.target
    const run: Record<ToolAction["id"], () => void> = {
      vectorscope: () => ctx.bridge.open.vectorscope(),
      // The Vectorscope screen starts the review itself: it asks for the model and shows what is sent.
      review: () => openDoor("vectorscope", { rest: "changes" }, ctx.bridge.open.vectorscope),
      agents: () => ctx.bridge.open.settings("subagents"),
      browser: () => void openBrowser(ctx),
      "hands-watch": () => target && ctx.navigate(sessionHref(server.key, target)),
      "hands-settings": () => ctx.bridge.open.settings("hands"),
      "cloud-watch": () => target && void watchCloud(target),
      "cloud-morning": () => {
        const computer = props.repository?.hosted()
        if (!computer) return
        openDoor("cloud-jobs", { computer }, () => showDialog(() => <DialogHostedJobs computer={computer} />))
      },
      link: () => target && platform.openLink(target),
      "github-agents": () => ctx.bridge.open.settings("github"),
      authorize: () => target && turn(target, true),
      workflow: () => target && void runWorkflow(ctx, target, rootOf).catch(fail),
      memory: () => ctx.bridge.open.settings("memory"),
      why: () => setSelected(row.id),
      allow: () => target && allow(target),
    }
    run[action.id]()
  }
  const disconnect = (row: ToolRow) => {
    const provider = row.disconnect?.provider
    if (!provider) return
    const unread = row.state === "cantcheck"
    // Asked of the page itself: it can have been left and opened again by the time the answer comes.
    const drawn = () => [...document.querySelectorAll<HTMLElement>('[data-vxs-connections="screen"] [data-tool]')]
    void tools.accounts
      .disconnect(provider)
      .then((answer) => {
        if (!answer) return
        const at = drawn().findIndex((item) => item.dataset.tool === row.id)
        const held = drawn()[at]?.contains(document.activeElement)
        answer.drop()
        // The button went with its row: the next row has the focus then, or the page's title after the last one.
        const next =
          drawn()[at]?.querySelector<HTMLElement>('[data-cell="tool"]') ??
          document.querySelector<HTMLElement>('[data-vxs-connections="screen"] h1')
        if (held) next?.focus({ preventScroll: true })
        const words = unread ? "unread" : answer.revoked ? "revoked" : "kept"
        showVxsToast({
          title: ctx.t("vxs.connections.disconnect.done", { name: row.name }),
          description: answer.missing ? undefined : ctx.t(`vxs.connections.disconnect.${words}`, { name: row.name }),
        })
      })
      .catch(fail)
  }
  const left = new AbortController()
  onCleanup(() => left.abort())
  const fix = (run: Connect.Run, action: "fix" | "worktree") => {
    const reader = connected()
    const client = reader?.loaded()?.client
    if (!reader || !client || reader.state.acting) return
    const epoch = reader.state.epoch
    const current = () => !left.signal.aborted && reader.state.epoch === epoch
    reader.setState("acting", run.id)
    void fixInSession({
      ctx,
      run,
      action,
      href: (sessionID) => sessionHref(server.key, sessionID),
      client,
      signal: left.signal,
      current,
    })
      .catch(fail)
      .finally(() => current() && reader.setState("acting", ""))
  }

  // What the line above the list says while it is read again, so its button stays and keeps the focus.
  const [kept, setKept] = createSignal<string>()
  createEffect(() => !connected()?.loading() && setKept(undefined))
  const refresh = () => {
    if (connected()?.loading()) return
    setKept(problem())
    tools.again()
    connected()?.refresh()
  }
  // What other programs changed (a workflow on GitHub) is read again when the person comes back. The members are not,
  // unless they are missing: one failed answer would take them and the review settings off the screen.
  const returned = () => (unread() ? refresh() : tools.again())
  onMount(() => {
    // Opened with nothing focused (a link) or from a menu, which hands the focus back to its button a moment later:
    // the content takes it, so Tab goes on from here. A person who presses something meanwhile has gone on already.
    const take = () => {
      const at = document.activeElement
      if (!at || at === document.body || at.matches("[data-vxs-sidebar] [aria-haspopup]"))
        content()?.focus({ preventScroll: true })
    }
    take()
    const settle = () => {
      clearTimeout(settled)
      document.removeEventListener("focusin", take)
      document.removeEventListener("pointerdown", settle, true)
    }
    const settled = setTimeout(settle, 600)
    document.addEventListener("focusin", take)
    document.addEventListener("pointerdown", settle, true)
    window.addEventListener("focus", returned)
    onCleanup(() => {
      settle()
      window.removeEventListener("focus", returned)
    })
  })

  // What today's card says above its list, and its Refresh: only when something could not be read.
  const problem = createMemo(() => {
    const reader = connected()
    if (!reader || !directory()) return
    if (reader.seen()) return reader.seen()?.externalFailed ? ctx.t("vxs.connections.externalFailed") : undefined
    if (reader.loading()) return kept()
    if (unread()) return ctx.t("vxs.connections.error")
  })
  // The review settings go when their list cannot be read again, and Refresh goes when it can: whoever used one of them
  // is on the page then, and keepFocus would take the nearest button, which starts a review.
  let again: HTMLButtonElement | undefined
  createEffect(
    on(problem, (text, before) => {
      if (!text === !before || document.activeElement !== document.body) return
      ;(text ? again : content())?.focus({ preventScroll: true })
    }),
  )
  // A quick answer needs no word; a slow one does, or the list would look complete.
  const [slow, setSlow] = createSignal(false)
  createEffect(() => {
    setSlow(false)
    if (!missing() || unread() || problem()) return
    const timer = setTimeout(() => setSlow(true), 600)
    onCleanup(() => clearTimeout(timer))
  })

  /** The review settings are the owner's to see. */
  const settings = () => (connected()?.seen() && connected()?.editable() ? connected() : undefined)

  return (
    <section
      data-vxs-connections="screen"
      data-closing={place.closing() ? "" : undefined}
      aria-label={ctx.t("vxs.connections.title")}
    >
      <Feeds>
        {tools.feeds()}
        <Feed use={() => useConnectedReader({ directory, confirm: stopWork.ask })} ready={setConnected} />
      </Feeds>
      <header
        data-vxs-connections="header"
        data-scrolled={hairline.scrolled() ? "" : undefined}
        style={{ "padding-left": headerPaddingLeft(ctx.sidebar.mode()) }}
      >
        <Show when={ctx.sidebar.mode() === "hidden"}>
          <span data-vxs-part="header-sidebar-room" />
        </Show>
        <span data-part="glyph" aria-hidden="true">
          <VxsIcon name="connected" size={14} />
        </span>
        <h1 tabIndex={-1}>{ctx.t("vxs.connections.title")}</h1>
        <span data-part="subtitle">{subtitle()}</span>
        <span data-part="spacer" />
        <div data-part="filter">
          <label data-sr="" for="ct-filter">
            {ctx.t("vxs.connections.filter")}
          </label>
          <span aria-hidden="true">
            <VxsIcon name="search" size={14} />
          </span>
          <input
            id="ct-filter"
            data-ct="field"
            type="search"
            autocomplete="off"
            placeholder={ctx.t("vxs.connections.filter")}
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
          />
        </div>
        <button
          type="button"
          data-part="close"
          data-h=""
          aria-label={ctx.t("vxs.connections.close")}
          title={`${ctx.t("vxs.connections.close")}  Esc`}
          onClick={place.close}
        >
          <CloseMark />
        </button>
      </header>

      <div data-vxs-connections="scroll" tabIndex={-1} ref={setContent} onScroll={hairline.onScroll}>
        <div data-vxs-connections="column">
          <h2>{ctx.t("vxs.connections.heading")}</h2>
          <p data-part="lead">{ctx.t("vxs.connections.lead")}</p>

          <Show when={tools.status()}>
            {(status) => (
              <div data-vxs-connections="line">
                <span data-part="mark" aria-hidden="true">
                  <LockMark />
                </span>
                <span data-part="text">
                  {ctx.t(status().policy.enabled ? "vxs.connections.local.on" : "vxs.connections.local.off")}
                </span>
                <button
                  type="button"
                  data-ct="button"
                  data-kind="ghost"
                  data-h=""
                  title={ctx.t("vxs.connections.local.settings.tip")}
                  onClick={() => ctx.bridge.open.settings("local")}
                >
                  {ctx.t("vxs.connections.local.settings")}
                </button>
              </div>
            )}
          </Show>
          <Show when={!props.repository}>
            <div data-vxs-connections="line">
              <span data-part="text">{ctx.t("vxs.connections.noRepository")}</span>
              <button
                type="button"
                data-ct="button"
                data-kind="ghost"
                data-h=""
                onClick={() => ctx.bridge.open.folder()}
              >
                {ctx.t("vxs.connections.openRepository")}
              </button>
            </div>
          </Show>
          <Show when={problem()}>
            {(text) => (
              <div data-vxs-connections="line" role="status">
                <span data-part="text">{text()}</span>
                <button
                  ref={again}
                  type="button"
                  data-ct="button"
                  data-kind="ghost"
                  data-h=""
                  aria-disabled={connected()?.loading() ? "true" : undefined}
                  onClick={refresh}
                >
                  {ctx.t("vxs.connections.refresh")}
                </button>
              </div>
            )}
          </Show>
          <Show when={slow()}>
            <div data-vxs-connections="line" role="status">
              <span data-part="text">{ctx.t("vxs.connections.loading")}</span>
            </div>
          </Show>

          <Segments value={segment()} counts={counts()} onPick={setSegment} t={ctx.t} />

          <ToolTable
            rows={shown()}
            keepHeads={segment() === "all" && !query().trim()}
            selected={selected()}
            switching={(name) => props.repository?.switching(name) === true}
            onSelect={(id) => setSelected((current) => (current === id ? undefined : id))}
            onAct={act}
            onSwitch={(name) => turn(name, props.repository?.servers.status(name)?.status !== "connected")}
            onDisconnect={disconnect}
            onManage={manage}
            loops={() => (
              <Show when={settings()}>
                {(reader) => (
                  <ReviewLoops
                    tools={reader()}
                    priced={reviewsGoTo(tools.sources())?.startsWith("provider:") === true}
                    t={ctx.t}
                  />
                )}
              </Show>
            )}
            runs={() => (
              <Show when={connected()}>
                {(reader) => (
                  <ReviewRuns
                    tools={reader()}
                    runs={reader().seen()?.runs ?? []}
                    alone={!settings()}
                    onFix={fix}
                    t={ctx.t}
                  />
                )}
              </Show>
            )}
            t={ctx.t}
          />
          <p data-vxs-connections="footnote">{ctx.t("vxs.connections.footnote")}</p>
        </div>
      </div>

      <Show when={props.repository}>
        {(repository) => (
          <>
            <McpDialog
              open={open() === "mcp"}
              onClose={closeDialog}
              repository={repository()}
              servers={tools.sources().mcp}
              restore={restore}
              t={ctx.t}
            />
            <PluginsDialog
              open={open() === "plugins"}
              onClose={closeDialog}
              repository={repository()}
              servers={tools.sources().mcp}
              restore={restore}
              t={ctx.t}
            />
          </>
        )}
      </Show>
      <StopWorkDialog state={stopWork} t={ctx.t} />
      <div data-sr="" role="status">
        {said()}
      </div>
    </section>
  )
}

function Segments(props: {
  value: "all" | ToolPlace
  counts: ReturnType<typeof placeCounts>
  onPick: (value: "all" | ToolPlace) => void
  t: Parameters<typeof toolRows>[1]
}) {
  const buttons: HTMLButtonElement[] = []
  // One stop for Tab; the arrows move and choose, as in any radio group.
  const move = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
    const at = SEGMENTS.indexOf(props.value)
    const next = event.key === "Home" ? 0 : event.key === "End" ? SEGMENTS.length - 1 : step && at + step
    if (next === undefined) return
    event.preventDefault()
    const index = (next + SEGMENTS.length) % SEGMENTS.length
    props.onPick(SEGMENTS[index]!)
    buttons[index]?.focus()
  }
  const label = (id: "all" | ToolPlace) => {
    if (id === "all")
      return { text: props.t("vxs.connections.where.all"), tip: props.t("vxs.connections.where.all.tip") }
    if (id === "remote")
      return { text: props.t("vxs.connections.where.remote"), tip: props.t("vxs.connections.where.remote.tip") }
    const place = props.t(`vxs.connections.place.${id}`)
    return {
      text: place,
      tip: props.t("vxs.connections.where.tip", { place: id === "computer" ? place.toLowerCase() : place }),
    }
  }
  return (
    <div data-vxs-connections="places">
      <div role="radiogroup" aria-label={props.t("vxs.connections.where")} onKeyDown={move}>
        <For each={SEGMENTS}>
          {(id, index) => (
            <button
              type="button"
              role="radio"
              ref={(element) => (buttons[index()] = element)}
              aria-checked={props.value === id}
              tabIndex={props.value === id ? 0 : -1}
              data-h=""
              title={label(id).tip}
              onClick={() => props.onPick(id)}
            >
              {label(id).text}
              <span>{props.counts[id]}</span>
            </button>
          )}
        </For>
      </div>
    </div>
  )
}
