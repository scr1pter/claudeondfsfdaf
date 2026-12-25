import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsChip } from "@vectordevai/ui/signature/recipes/chip"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { VxsMenu, VxsMenuContent, VxsMenuItem, VxsMenuTrigger } from "@vectordevai/ui/signature/recipes/menu"
import { createAutoScroll } from "@vectordevai/ui/hooks"
import { getFilename } from "@vectordevai/core/util/path"
import { createEffect, createMemo, createSignal, lazy, Match, on, Show, Suspense, Switch, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { useCommand } from "@/context/command"
import { FileProvider } from "@/context/file"
import { useLanguage } from "@/context/language"
import { PromptProvider } from "@/context/prompt"
import { SDKProvider } from "@/context/sdk"
import { ServerSDKProvider } from "@/context/server-sdk"
import { ServerSyncProvider, useServerSync } from "@/context/server-sync"
import { TerminalProvider } from "@/context/terminal"
import { agentReviewCopy } from "@/features/agents/agent-runtime-copy"
import { ExternalAgentFiles, ExternalAgentTerminal } from "@/features/agents/external-agent-workspace"
import type { ExternalAgentWorkspaceView } from "@/features/agents/external-agent-workspace-model"
import { BACKGROUND_TASKS_COMMAND, backgroundTasksPane } from "@/features/background-tasks/background-tasks-state"
import { BackgroundTasksProvider } from "@/features/background-tasks/use-background-tasks"
import { DirectoryDataProvider } from "@/pages/directory-layout"
import { homePath } from "../../../composer/home-path"
import { useFrameContext } from "../../../frame/frame-context"
import { headerPaddingLeft } from "../../../frame/sidebar-store"
import { BranchChip } from "../../../header/branch-popover"
import { LiveOrbit, LivePill } from "../../../header/live-popover"
import { PANELS_TOGGLE_KEYBIND, PanelsMenuContent, type PanelsMenuRow } from "../../../header/panels-button"
import { TasksButton } from "../../../header/tasks-button"
import { panels } from "../../../registry/load.glob"
import { panelCommand, panelKeyCommand } from "../../../registry/panels"
import { TasksPane } from "../../tasks"
import { AgentComposer } from "./composer"
import type { AgentRecord, InstalledAgentHost } from "./host"
import { agentStatus, hasContext } from "./model"
import { ChangesPane, DetailsPane } from "./panes"
import { Problem } from "./parts"
import { AgentTranscript } from "./transcript"

const PreviewPanel = lazy(() =>
  import("@/pages/session/preview-panel").then((module) => ({ default: module.PreviewPanel })),
)

type Pane = "changes" | "browser" | "activity"
type Layout = { pane: Pane | undefined; last: Pane; terminal: boolean; files: boolean; focus: string | undefined }

/**
 * Two folders are in play. Background tasks belong to the chat that started this agent, so they read the user's own
 * repository; the branch, the files, the terminal and the browser read the agent's copy of it.
 */
export function AgentSession(props: { record: AgentRecord; host: InstalledAgentHost }) {
  // The desktop computes the edits only when a workspace is read: not when its agent stops or fails, nor in its list.
  // Read once on opening and at the end of each turn. Never because the record changed: the answer is a new record.
  const running = createMemo(() => props.host.running(props.record))
  createEffect(
    on(running, (now, before) => {
      if (!now || before === undefined) void props.host.read(props.record.id)
    }),
  )
  // The copy and the task are on this computer, whichever server is open: files, terminal and Rewind must not reach
  // for the same path on another one.
  return (
    <ServerSDKProvider server={() => props.host.connection()}>
      <ServerSyncProvider server={() => props.host.connection()}>
        <SDKProvider directory={() => props.record.sourcePath}>
          <DirectoryDataProvider directory={() => props.record.sourcePath} server={() => props.host.server()}>
            <PromptProvider>
              <BackgroundTasksProvider sessionID={() => props.record.parentSessionId}>
                <WorkspaceSession
                  record={props.record}
                  host={props.host}
                  tasksButton={<TasksButton />}
                  tasksPane={<TasksPane />}
                />
              </BackgroundTasksProvider>
            </PromptProvider>
          </DirectoryDataProvider>
        </SDKProvider>
      </ServerSyncProvider>
    </ServerSDKProvider>
  )
}

function WorkspaceSession(props: {
  record: AgentRecord
  host: InstalledAgentHost
  tasksButton: JSX.Element
  tasksPane: JSX.Element
}) {
  // Made here, under the providers of the user's repository; the header only places them.
  const tasksButton = props.tasksButton
  const tasksPane = props.tasksPane
  const directory = () => props.host.directory(props.record)
  return (
    <SDKProvider directory={directory}>
      <DirectoryDataProvider directory={directory} server={() => props.host.server()}>
        <TerminalProvider>
          <FileProvider>
            <Stage record={props.record} host={props.host} tasksButton={tasksButton} tasksPane={tasksPane} />
          </FileProvider>
        </TerminalProvider>
      </DirectoryDataProvider>
    </SDKProvider>
  )
}

function Stage(props: {
  record: AgentRecord
  host: InstalledAgentHost
  tasksButton: JSX.Element
  tasksPane: JSX.Element
}) {
  const language = useLanguage()
  const command = useCommand()
  const [state, setState] = createStore<Layout>({
    pane: undefined,
    last: "changes",
    terminal: false,
    files: false,
    focus: undefined,
  })
  const copy = () => agentReviewCopy(props.record.runtime, { running: false, resumable: true })
  const running = () => props.host.running(props.record)

  // The address holds one view, as today; a terminal under an open pane is the pane's address.
  const view = (): ExternalAgentWorkspaceView => {
    if (state.files) return "files"
    return state.pane ?? (state.terminal ? "terminal" : "chat")
  }
  const change = (next: Partial<Layout>) => {
    setState(next)
    if (view() !== props.host.view()) props.host.openView(props.record, view())
  }
  createEffect(
    on(
      () => props.host.view(),
      (next) => {
        if (next === view()) return
        if (next === "terminal") return setState({ terminal: true, pane: undefined, files: false })
        if (next === "files") return setState({ files: true })
        if (next === "chat") return setState({ pane: undefined, terminal: false, files: false })
        setState({ pane: next, last: next, files: false })
      },
    ),
  )

  const show = (pane: Pane, focus?: string) => change({ pane, last: pane, files: false, focus })
  const toggle = (pane: Pane) => (state.pane === pane && !state.files ? change({ pane: undefined }) : show(pane))
  const toggleTerminal = () => change({ terminal: state.files || !state.terminal, files: false })
  const toggleSide = () => (state.pane && !state.files ? change({ pane: undefined }) : show(state.last))

  command.register("vector-signature-agent-session", () => [
    {
      id: "review.toggle",
      title: language.t("command.review.toggle"),
      category: language.t("command.category.view"),
      keybind: "mod+shift+r",
      onSelect: () => toggle("changes"),
    },
    {
      id: "terminal.toggle",
      title: language.t("command.terminal.toggle"),
      category: language.t("command.category.view"),
      keybind: "ctrl+`",
      onSelect: toggleTerminal,
    },
    {
      id: "panels.toggle",
      title: language.t("vxs.header.panels.toggle"),
      category: language.t("vxs.frame.group.navigation"),
      keybind: PANELS_TOGGLE_KEYBIND,
      shell: true,
      onSelect: toggleSide,
    },
    {
      // The same command as in a chat, so its key and the one the person recorded are the same here.
      id: panelCommand("preview"),
      title: language.t("vxs.panels.toggle", { pane: language.t("vxs.panels.browser") }),
      category: language.t("vxs.frame.group.navigation"),
      keybind: panels.get("preview")?.shortcut,
      shell: true,
      onSelect: (source) => (source === "keybind" || source === "palette" ? toggle("browser") : show("browser")),
    },
    ...(props.record.parentSessionId
      ? [
          {
            id: BACKGROUND_TASKS_COMMAND,
            title: language.t("vxs.header.tasks.title"),
            category: language.t("command.category.view"),
            keybind: "mod+shift+b",
            onSelect: () => backgroundTasksPane.toggle(),
          },
        ]
      : []),
  ])

  const transcript = () => (
    <AgentTranscript
      record={props.record}
      host={props.host}
      name={copy().label}
      ownership={copy().ownership}
      onReview={(path) => show("changes", path)}
    />
  )
  const composer = () => (
    <>
      <Problem text={props.host.problem(props.record.id)} />
      <Show when={props.record.mergeState === "none"}>
        <Show
          when={props.host.unavailable(props.record)}
          fallback={<AgentComposer record={props.record} host={props.host} name={copy().label} />}
        >
          {(notice) => <div data-vxs-agent="composer">{notice()}</div>}
        </Show>
      </Show>
    </>
  )

  return (
    <section
      data-vxs-agent="session"
      data-vector-external-agent-workspace
      data-workspace-id={props.record.id}
      data-workspace-directory={props.host.directory(props.record)}
      data-active-view={view()}
      aria-label={props.record.name}
    >
      <Header
        record={props.record}
        running={running()}
        ownership={copy().ownership}
        layout={state}
        tasks={props.tasksButton}
        onPane={toggle}
        onOpen={show}
        onFiles={() => change({ files: !state.files })}
        onTerminal={toggleTerminal}
        onSide={toggleSide}
      />
      <div data-slot="body">
        <Show
          when={!state.files}
          fallback={
            <div data-slot="files">
              <ExternalAgentFiles
                workspaceId={props.record.id}
                changedFiles={() => props.record.changedFiles}
                runtimeLabel={copy().label}
                running={running()}
                chat={transcript()}
                composer={composer()}
                onClose={() => change({ files: false })}
                onReview={() => show("changes")}
              />
            </div>
          }
        >
          <div data-slot="stage" data-beside={state.pane}>
            <div data-slot="chat">
              <section data-slot="conversation" aria-label={language.t("vxs.agentSession.conversation")}>
                <div data-slot="row2">
                  <span data-slot="space" />
                  {/* Its maker reports no context window, so the ring has no arc: it opens what Vector gave the agent. */}
                  <Show when={hasContext(props.record)}>
                    <VxsIconButton
                      label={language.t("vxs.agentSession.context.view")}
                      title={language.t("vxs.agentSession.context.tip", {
                        tokens: (props.record.contextTokenEstimate ?? 0).toLocaleString(),
                      })}
                      onClick={() => show("activity")}
                    >
                      <svg data-slot="ring" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                        <circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" stroke-width="1.5" />
                      </svg>
                    </VxsIconButton>
                  </Show>
                  <VxsMenu placement="bottom-end" gutter={4}>
                    <VxsMenuTrigger
                      as={VxsIconButton}
                      name="outline-dots"
                      label={language.t("vxs.agentSession.options.more")}
                      title={language.t("vxs.agentSession.options.more")}
                      data-vxs-part="session-menu-trigger"
                    />
                    <VxsMenuContent width={220} label={language.t("vxs.agentSession.options")} data-vxs-header-surface>
                      <VxsMenuItem onSelect={() => show("activity")}>
                        {language.t("vxs.agentSession.options.details")}
                      </VxsMenuItem>
                      <VxsMenuItem onSelect={() => void props.host.refresh(props.record.id)}>
                        {language.t("vxs.agentSession.options.refresh")}
                      </VxsMenuItem>
                    </VxsMenuContent>
                  </VxsMenu>
                </div>
                <Conversation>{transcript()}</Conversation>
                {composer()}
              </section>
              <Show when={state.terminal}>
                <div id="vxs-agent-terminal" data-slot="terminal">
                  <ExternalAgentTerminal />
                </div>
              </Show>
            </div>
            <Show when={state.pane}>
              {(pane) => (
                <aside id="vxs-agent-pane" data-slot="pane" data-pane={pane()}>
                  <Switch>
                    <Match when={pane() === "changes"}>
                      <ChangesPane
                        record={props.record}
                        host={props.host}
                        name={copy().label}
                        focus={state.focus}
                        onClose={() => change({ pane: undefined })}
                      />
                    </Match>
                    <Match when={pane() === "activity"}>
                      <DetailsPane
                        record={props.record}
                        name={copy().label}
                        ownership={copy().ownership}
                        running={running()}
                        onClose={() => change({ pane: undefined })}
                      />
                    </Match>
                    <Match when={pane() === "browser"}>
                      <div data-slot="browser" data-vector-agent-browser>
                        <Suspense
                          fallback={
                            <div data-vxs-agent="loading" role="status">
                              {language.t("vxs.agentSession.loading")}
                            </div>
                          }
                        >
                          <PreviewPanel
                            sessionKey={`external-agent:${props.record.id}`}
                            contextId={`external-agent:${props.record.id}`}
                            directory={props.host.directory(props.record)}
                            onClose={() => change({ pane: undefined })}
                          />
                        </Suspense>
                      </div>
                    </Match>
                  </Switch>
                </aside>
              )}
            </Show>
          </div>
        </Show>
        {props.tasksPane}
      </div>
    </section>
  )
}

/** The scroller follows new text until the reader scrolls away, then offers the way back. */
function Conversation(props: { children: JSX.Element }) {
  const language = useLanguage()
  const scroll = createAutoScroll({ working: () => true, overflowAnchor: "dynamic" })
  return (
    <div data-slot="scroll-area">
      <div
        data-slot="scroller"
        data-vxs-transcript
        ref={scroll.scrollRef}
        onScroll={scroll.handleScroll}
        onPointerUp={scroll.handleInteraction}
      >
        <div ref={scroll.contentRef}>{props.children}</div>
      </div>
      <Show when={scroll.userScrolled()}>
        <button type="button" data-slot="latest" onClick={scroll.resume}>
          <VxsIcon name="chevron-down" size={12} />
          {language.t("vxs.agentSession.latest")}
        </button>
      </Show>
    </div>
  )
}

function Header(props: {
  record: AgentRecord
  running: boolean
  ownership: string | undefined
  layout: Layout
  tasks: JSX.Element
  onPane: (pane: Pane) => void
  onOpen: (pane: Pane) => void
  onFiles: () => void
  onTerminal: () => void
  onSide: () => void
}) {
  const ctx = useFrameContext()
  const language = useLanguage()
  const command = useCommand()
  const serverSync = useServerSync()
  const [ref, setRef] = createSignal<HTMLElement>()
  const status = () => agentStatus(props.record.status, props.running)
  const pane = () => (props.layout.files ? undefined : props.layout.pane)
  const elsewhere = () => props.layout.files || pane() === "browser" || pane() === "activity"
  const terminal = () => props.layout.terminal && !props.layout.files
  const tip = (label: string, id: string) => [label, command.keybind(id)].filter(Boolean).join("  ")

  // The registry's names, glyphs and keys, for the panes an installed agent has. Plan, Artifacts, Simulator and
  // Context read a chat with Vector, which this is not.
  const row = (id: "review" | "preview", checked: boolean): PanelsMenuRow[] => {
    const panel = panels.get(id)
    if (!panel) return []
    return [
      {
        type: "panel",
        id,
        label: ctx.t(panel.label),
        glyph: panel.glyph,
        shortcut: command.keybind(panelKeyCommand(id)),
        checked,
      },
    ]
  }
  const rows = (): PanelsMenuRow[] => [
    ...row("review", pane() === "changes"),
    ...row("preview", pane() === "browser"),
    { type: "panel", id: "files", label: ctx.t("vxs.agentSession.files"), glyph: "file", checked: props.layout.files },
    { type: "separator", id: "toggle" },
    {
      type: "toggle",
      label: ctx.t(pane() ? "vxs.header.panels.hide" : "vxs.header.panels.show"),
      shortcut: command.keybind("panels.toggle"),
    },
  ]
  const pick = (id: string) => {
    if (id === "files") return props.layout.files || props.onFiles()
    props.onOpen(id === "preview" ? "browser" : "changes")
  }

  return (
    <header
      ref={setRef}
      data-vxs-header
      data-vector-session-header
      data-kind="session"
      data-sidebar={ctx.sidebar.mode()}
      data-scrolled=""
      style={{ "padding-left": headerPaddingLeft(ctx.sidebar.mode()) }}
    >
      <Show when={ctx.sidebar.mode() === "hidden"}>
        <span data-vxs-part="header-sidebar-room" />
      </Show>
      <div data-vxs-part="header-title-group">
        <span data-vxs-part="header-glyph" aria-hidden="true">
          <VxsIcon name="session-branch" size={14} />
        </span>
        <h1 data-vxs-part="header-title">{props.record.name}</h1>
        <span data-vxs-part="header-project" title={homePath(props.record.sourcePath, serverSync().data.path.home)}>
          {getFilename(props.record.sourcePath)}
        </span>
        <span data-slot="tag" title={props.ownership}>
          {ctx.t("vxs.agentSession.tag")}
        </span>
      </div>
      <Show
        when={props.record.isolation === "git-worktree" && props.record.gitBranch}
        fallback={
          <span data-vxs-part="branch-static" title={props.record.isolatedPath}>
            {ctx.t("vxs.agentSession.copyFolder")}
          </span>
        }
      >
        {(branch) => <BranchChip branch={branch()} />}
      </Show>
      <span data-vxs-part="header-status" data-status={status()} role="status">
        <Show when={status() === "running"} fallback={<span data-vxs-part="header-status-dot" aria-hidden="true" />}>
          <span data-vxs-part="header-status-orbit" aria-hidden="true">
            <LiveOrbit size={10} spin />
          </span>
        </Show>
        <span>{ctx.t(`vxs.agentSession.status.${status()}`)}</span>
      </span>
      <span data-vxs-part="header-spacer" />
      <LivePill anchor={ref} />
      {props.tasks}
      <VxsChip
        kind="tool"
        icon={pane() === "changes" ? "review-active" : "review"}
        data-vector-session-tool
        data-vxs-tool="changes"
        aria-label={language.t("command.review.toggle")}
        aria-pressed={pane() === "changes"}
        aria-expanded={pane() === "changes"}
        aria-controls="vxs-agent-pane"
        title={tip(language.t("command.review.toggle"), "review.toggle")}
        onClick={() => props.onPane("changes")}
      >
        {ctx.t("vxs.header.changes")}
      </VxsChip>
      <VxsChip
        kind="tool"
        icon="terminal"
        data-vector-session-tool
        data-vxs-tool="terminal"
        aria-label={language.t("command.terminal.toggle")}
        aria-pressed={terminal()}
        aria-expanded={terminal()}
        aria-controls="vxs-agent-terminal"
        title={tip(language.t("command.terminal.toggle"), "terminal.toggle")}
        onClick={() => props.onTerminal()}
      >
        {ctx.t("vxs.header.terminal")}
      </VxsChip>
      <VxsMenu placement="bottom-end" gutter={6}>
        <VxsMenuTrigger
          as={VxsChip}
          kind="tool"
          icon="panel-right"
          chevron
          active={elsewhere()}
          data-vector-session-tool
          data-vxs-tool="panels"
          aria-label={ctx.t("vxs.header.panels")}
          aria-pressed={elsewhere()}
          title={tip(ctx.t("vxs.header.panels"), "panels.toggle")}
        />
        <PanelsMenuContent
          label={ctx.t("vxs.header.panels")}
          rows={rows()}
          surface="header"
          onPick={pick}
          onToggle={() => props.onSide()}
        />
      </VxsMenu>
    </header>
  )
}
