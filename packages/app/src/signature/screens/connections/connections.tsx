// Connected tools (SCREENS 6, board Connections): everything Vector can use or hand work to, where it runs, where it
// sends the code and whether it can work now. Opens from More › Connected tools, and with its MCP or Plugins dialog from
// More › MCP and More › Plugins (/place/connections/mcp, /place/connections/plugins).
import type { Connect } from "@vectordevai/schema/connect"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { createScrolledHairline } from "@vectordevai/ui/signature/recipes/route-header"
import { getFilename } from "@vectordevai/core/util/path"
import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from "solid-js"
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
import type { PlaceProps } from "../../registry/places"
import { createPlaceClose } from "./close-place"
import {
  PLACES,
  placeCounts,
  toolRows,
  visibleRows,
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

const SEGMENTS = ["all", ...PLACES] as const

export default function ConnectionsScreen(props: PlaceProps) {
  const ctx = useFrameContext()
  const directory = createMemo(() => ctx.bridge.repository() ?? ctx.bridge.lastRepository())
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
  const work = useRunningWork()
  const stopWork = createStopWork(work.currentWork)
  const hairline = createScrolledHairline()
  const place = createPlaceClose(ctx, "connections")
  const [connected, setConnected] = createSignal<ConnectedReader>()
  const [segment, setSegment] = createSignal<"all" | ToolPlace>("all")
  const [query, setQuery] = createSignal("")
  const [selected, setSelected] = createSignal<string | undefined>("vectorscope")
  const [content, setContent] = createSignal<HTMLElement>()

  const directory = () => props.repository?.directory()
  const tools = useToolSources({
    repository: props.repository,
    directory,
    connected: () => ({
      members: connected()?.loaded()?.members ?? [],
      runs: connected()?.loaded()?.runs ?? [],
    }),
  })
  const rows = createMemo(() => toolRows(tools.sources(), ctx.t))
  const shown = createMemo(() => visibleRows(rows(), { place: segment(), query: query() }, ctx.t))
  const counts = createMemo(() => placeCounts(rows()))
  const name = () => {
    const path = directory()
    return path && getFilename(path)
  }
  const subtitle = () => {
    const count = rows().length
    const repository = name()
    if (!repository) return count === 1 ? ctx.t("vxs.connections.count.one") : ctx.t("vxs.connections.count", { count })
    return count === 1
      ? ctx.t("vxs.connections.subtitle.one", { repository })
      : ctx.t("vxs.connections.subtitle", { repository, count })
  }

  // The dialogs have addresses, so More › MCP opens one also while this screen is already there, and Back closes it.
  const open = createMemo(() => (props.rest === "mcp" || props.rest === "plugins" ? props.rest : undefined))
  const opener: { element?: HTMLElement } = {}
  const manage = (id: ManageDialog) => {
    opener.element = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    ctx.openPlace("connections", id)
  }
  const closeDialog = () => open() && ctx.openPlace("connections")
  const restore = () => (opener.element?.isConnected ? opener.element : content())
  createEffect(
    on(open, (id) => {
      if (!id || props.repository) return
      showToast({
        title: ctx.t("vxs.connections.openRepository.title"),
        description: ctx.t(`vxs.connections.openRepository.${id}`),
      })
      ctx.openPlace("connections")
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
    dialog.show(() => (
      <DialogAllowSource source={item.source} status={status} client={client} onDone={() => reader.refresh()} />
    ))
  }
  const watchCloud = async (id: string) => {
    const answer = await platform.hosted?.liveView({ id, mode: "view" }).catch(() => undefined)
    if (!answer?.ok) fail(new Error(hostedErrorText(answer)))
  }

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
        if (computer) dialog.show(() => <DialogHostedJobs computer={computer} />)
      },
      link: () => target && platform.openLink(target),
      "github-agents": () => ctx.bridge.open.settings("github"),
      authorize: () => target && props.repository?.turn(target, true),
      workflow: () => target && void runWorkflow(ctx, target, rootOf),
      memory: () => ctx.bridge.open.settings("memory"),
      why: () => setSelected(row.id),
      allow: () => target && allow(target),
    }
    run[action.id]()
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

  const again = () => {
    tools.again()
    connected()?.refresh()
  }
  onMount(() => {
    // Opened with nothing focused (a menu row that is gone, a link): the content takes it, so Tab goes on from here.
    if (document.activeElement === document.body) content()?.focus({ preventScroll: true })
    // What other programs changed (a workflow on GitHub, an agent's sign-in) is read again when the person comes back.
    window.addEventListener("focus", again)
    onCleanup(() => window.removeEventListener("focus", again))
  })

  // What today's card says above its list, and its Refresh: only when something could not be read.
  const problem = () => {
    const reader = connected()
    if (!reader || !directory() || reader.loading()) return
    if (reader.loaded()?.externalFailed) return ctx.t("vxs.connections.externalFailed")
    if (serverSync().capabilities().connections && !reader.loaded()) return ctx.t("vxs.connections.error")
  }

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
        data-windows={ctx.platform.desktop && ctx.platform.os === "windows" ? "" : undefined}
      >
        <span data-part="glyph" aria-hidden="true">
          <VxsIcon name="connected" size={14} />
        </span>
        <h1>{ctx.t("vxs.connections.title")}</h1>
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
            onKeyDown={(event) => {
              // The first Escape clears the filter, the next one leaves the screen.
              if (event.key !== "Escape" || event.isComposing || !query()) return
              event.preventDefault()
              setQuery("")
            }}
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
              <button type="button" data-ct="button" data-kind="ghost" data-h="" onClick={() => ctx.bridge.open.folder()}>
                {ctx.t("vxs.connections.openRepository")}
              </button>
            </div>
          </Show>
          <Show when={problem()}>
            {(text) => (
              <div data-vxs-connections="line" role="status">
                <span data-part="text">{text()}</span>
                <button type="button" data-ct="button" data-kind="ghost" data-h="" onClick={again}>
                  {ctx.t("vxs.connections.refresh")}
                </button>
              </div>
            )}
          </Show>

          <Segments value={segment()} counts={counts()} onPick={setSegment} t={ctx.t} />

          <ToolTable
            rows={shown()}
            keepHeads={segment() === "all" && !query().trim()}
            selected={selected()}
            switching={props.repository?.switching()}
            onSelect={(id) => setSelected((current) => (current === id ? undefined : id))}
            onAct={act}
            onSwitch={(name) => props.repository?.turn(name, props.repository.servers.status(name)?.status !== "connected")}
            onManage={manage}
            loops={() => (
              <Show when={connected()?.loaded() && connected()?.editable() ? connected() : undefined}>
                {(reader) => (
                  <ReviewLoops
                    tools={reader()}
                    priced={tools.sources().reviewModel?.to.startsWith("provider:") === true}
                    t={ctx.t}
                  />
                )}
              </Show>
            )}
            runs={() => (
              <Show when={connected()}>
                {(reader) => (
                  <ReviewRuns tools={reader()} runs={reader().loaded()?.runs ?? []} onFix={fix} t={ctx.t} />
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
              restore={restore}
              t={ctx.t}
            />
            <PluginsDialog
              open={open() === "plugins"}
              onClose={closeDialog}
              repository={repository()}
              restore={restore}
              t={ctx.t}
            />
          </>
        )}
      </Show>
      <StopWorkDialog state={stopWork} t={ctx.t} />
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
    if (id === "all") return { text: props.t("vxs.connections.where.all"), tip: props.t("vxs.connections.where.all.tip") }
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
