// The code editor with the Vector agent in it (SessionTools board, view=editor). The side panel's CodespaceWorkbench
// owns the state and hands it over as a view; today's look stays in that file and is drawn while the flag is off.
//
// The agent column is the session's own conversation, not a second copy: the route is marked while the editor is open
// (`data-vxs-editor`), and editor.css then keeps the conversation beside the editor instead of folding it away.
import { createEffect, createMemo, createSignal, For, Index, on, onCleanup, onMount, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { ResizeHandle } from "@vectordevai/ui/resize-handle"
import { MonacoCodeEditor, type MonacoAgentCursor } from "@/components/monaco-code-editor"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { provideChat } from "@/signature/composer/ask-on-screen"
import { useFrameContext } from "@/signature/frame/frame-context"
import { headerPaddingLeft } from "@/signature/frame/sidebar-store"
import { LivePill } from "@/signature/header/live-popover"
import { codeLook } from "./code-look"
import { diffMarks } from "./diff-marks"
import { EditorSidebar } from "./explorer"
import { Glyph, Orbit } from "./glyphs"
import { baseName, type CodeEditorView } from "./view"

const EXPLORER = { start: 222, min: 180, max: 420 }
const AGENT = { start: 338, min: 300, max: 640 }
/** The session's own agent is Vector, whichever mode it runs in; a subagent keeps its name. */
const VECTOR = { name: "Vector", color: "#7c5ce6" }

export function SignatureCodeEditor(props: { view: CodeEditorView }) {
  const language = useLanguage()
  const [explorer, setExplorer] = createSignal(true)
  const [explorerWidth, setExplorerWidth] = createSignal(EXPLORER.start)
  const [agent, setAgent] = createSignal(true)
  const [agentWidth, setAgentWidth] = createSignal(AGENT.start)
  provideChat(() => setAgent(true))
  const [jump, setJump] = createSignal<{ path: string; line: number; token: number }>()
  const [route, setRoute] = createSignal<HTMLElement>()
  const [conversation, setConversation] = createSignal<HTMLElement>()
  let root: HTMLDivElement | undefined

  onMount(() => {
    const frame = root?.closest<HTMLElement>("[data-vxs-session-route]")
    if (!frame) return
    setRoute(frame)
    setConversation(frame.querySelector<HTMLElement>("[data-vector-session-conversation]") ?? undefined)
    onCleanup(() => {
      frame.removeAttribute("data-vxs-editor")
      frame.removeAttribute("data-vxs-editor-live")
      frame.style.removeProperty("--vxs-editor-agent")
    })
  })
  const live = () => props.view.running || props.view.workspaces.length > 0 || Boolean(props.view.workspaceError)
  createEffect(() => {
    route()?.setAttribute("data-vxs-editor", agent() ? "agent" : "alone")
    route()?.toggleAttribute("data-vxs-editor-live", live())
    route()?.style.setProperty("--vxs-editor-agent", `${agentWidth()}px`)
  })

  const own = (agentId: string | undefined) => agentId !== undefined && agentId === props.view.sessionID
  const named = (cursor: MonacoAgentCursor): MonacoAgentCursor =>
    own(cursor.agentId) ? { ...cursor, agentName: VECTOR.name, color: VECTOR.color } : cursor
  const following = createMemo(() => {
    const agent = props.view.following
    const name = !agent?.agentId || own(agent.agentId) ? VECTOR.name : agent.name
    return { name, state: agent?.state, file: agent?.path ? baseName(agent.path) : undefined }
  })
  const status = () => {
    const agent = following()
    if (agent.state === "waiting") return language.t("vxs.editor.followingWaiting", { name: agent.name })
    if (agent.state === "editing" && agent.file)
      return language.t("vxs.editor.followingFile", { name: agent.name, file: agent.file })
    return language.t("vxs.editor.following", { name: agent.name })
  }

  const marks = createMemo(() => (props.view.loaded ? diffMarks(props.view.patch) : undefined))
  const label = {
    removed: language.t("vxs.editor.removedLine"),
    waiting: (name: string) => language.t("vxs.editor.caretWaiting", { name }),
  }
  const look = codeLook({ marks, removedLabel: label.removed, waitingLabel: label.waiting })
  const copyLook = codeLook({ marks: () => undefined, removedLabel: label.removed, waitingLabel: label.waiting })
  // A line picked in Search or Problems, or the agent's: whichever came last.
  const reveal = createMemo(() => {
    const picked = jump()
    const followed = props.view.reveal
    if (!picked || picked.path !== props.view.path || (followed && followed.token > picked.token)) return followed
    return { line: picked.line, token: picked.token }
  })
  const onJump = (path: string, line: number) => {
    props.view.open(path)
    setJump({ path, line, token: Date.now() })
  }

  // Edit with Vector gives the focus back to the code it opened over.
  createEffect(
    on(
      () => props.view.inline.open,
      (open, before) => before && !open && focusNext(codeField),
    ),
  )

  return (
    <div ref={root} data-vxs-code-editor>
      <Show when={route()}>
        {(frame) => (
          <Portal mount={frame()} ref={(element) => element.setAttribute("data-vxs-part", "editor-header")}>
            <EditorHeader
              view={props.view}
              status={status()}
              name={following().name}
              explorer={explorer()}
              toggleExplorer={() => setExplorer((open) => !open)}
              agent={agent()}
              toggleAgent={() => setAgent((open) => !open)}
            />
          </Portal>
        )}
      </Show>
      <Show when={agent() && conversation()}>
        {(column) => (
          <Portal mount={column()} ref={(element) => element.setAttribute("data-vxs-part", "editor-live")}>
            <Separator
              label={language.t("vxs.editor.resizeAgent")}
              edge="start"
              size={agentWidth()}
              range={AGENT}
              onResize={setAgentWidth}
            />
            <Show when={live()}>
              <LiveAgents view={props.view} name={following().name} state={following().state} file={following().file} />
            </Show>
          </Portal>
        )}
      </Show>
      <Show when={explorer()}>
        <aside
          aria-label={language.t("vxs.editor.sidebar")}
          data-vxs-part="editor-sidebar"
          style={{ width: `${explorerWidth()}px` }}
        >
          <EditorSidebar view={props.view} onJump={onJump} />
          <Separator
            label={language.t("vxs.editor.resizeExplorer")}
            edge="end"
            size={explorerWidth()}
            range={EXPLORER}
            onResize={setExplorerWidth}
          />
        </aside>
      </Show>
      <section aria-label={language.t("vxs.editor.code")} data-vxs-part="editor-main">
        <Show when={props.view.openFiles.length > 0}>
          <FileTabs view={props.view} />
        </Show>
        <Show when={props.view.copy}>
          {(copy) => <CopyBar view={props.view} name={copy().name} file={copy().relative} />}
        </Show>
        <Show when={!props.view.copy && props.view.path}>
          {(path) => <CopiesNote view={props.view} path={path()} />}
        </Show>
        <div data-vxs-part="editor-code">
          <Show
            when={props.view.copy}
            fallback={
              <Show when={props.view.path} fallback={<NoFile />}>
                {(path) => (
                  <Show
                    when={props.view.loaded}
                    fallback={
                      <div data-vxs-part="editor-message" role="status">
                        {props.view.error ?? language.t("vxs.editor.loading", { file: baseName(path()) })}
                      </div>
                    }
                  >
                    <InlineEdit view={props.view} />
                    <MonacoCodeEditor
                      path={props.view.absolute(path())}
                      value={props.view.draft}
                      readOnly={props.view.readOnly}
                      look={look}
                      attributions={props.view.follow.attributionsFor(path())}
                      reveal={reveal()}
                      cursors={props.view.follow.cursorsFor(path()).map(named)}
                      typing={props.view.followAgent ? props.view.follow.typingFor(path()) : undefined}
                      onChange={(next) => props.view.update(path(), next)}
                      inlineComplete={props.view.complete}
                      languageService={props.view.languageService}
                      onInlineEdit={props.view.inline.show}
                    />
                  </Show>
                )}
              </Show>
            }
          >
            {(copy) => (
              <Show
                when={copy().text !== undefined}
                fallback={
                  <div data-vxs-part="editor-message" role="status">
                    {copy().error ?? language.t("vxs.editor.copyLoading")}
                  </div>
                }
              >
                <MonacoCodeEditor
                  path={copy().key}
                  value={copy().text ?? ""}
                  readOnly
                  look={copyLook}
                  attributions={props.view.follow.attributionsFor(copy().key)}
                  reveal={copy().reveal}
                  cursors={props.view.follow.cursorsFor(copy().key)}
                  typing={props.view.followAgent ? props.view.follow.typingFor(copy().key) : undefined}
                  onChange={() => undefined}
                />
              </Show>
            )}
          </Show>
        </div>
      </section>
    </div>
  )
}

function EditorHeader(props: {
  view: CodeEditorView
  status: string
  name: string
  explorer: boolean
  toggleExplorer: () => void
  agent: boolean
  toggleAgent: () => void
}) {
  const language = useLanguage()
  const command = useCommand()
  const ctx = useFrameContext()
  let header: HTMLElement | undefined
  const path = () => props.view.copy?.relative ?? props.view.path
  const folders = () => (path() ?? "").split("/").slice(0, -1)
  return (
    <header
      ref={header}
      data-vxs-header
      data-kind="editor"
      data-sidebar={ctx.sidebar.mode()}
      style={{ "padding-left": headerPaddingLeft(ctx.sidebar.mode()) }}
    >
      <Show when={ctx.sidebar.mode() === "hidden"}>
        <span data-vxs-part="header-sidebar-room" />
      </Show>
      <div data-vxs-part="editor-path" title={path()}>
        <Show when={path()} fallback={<span data-slot="file">{baseName(props.view.directory)}</span>}>
          {(shown) => (
            <>
              <Glyph name="file" />
              <span data-slot="text">
                {folders()
                  .map((folder) => `${folder} / `)
                  .join("")}
                <span data-slot="file">{baseName(shown())}</span>
              </span>
            </>
          )}
        </Show>
      </div>
      <LivePill anchor={() => header} />
      <button
        type="button"
        role="switch"
        data-component="vxs-editor-control"
        data-slot="vector-tab"
        data-vector-tab-toggle
        aria-checked={props.view.vectorTab}
        aria-label={language.t("vxs.editor.tab")}
        title={language.t(props.view.vectorTab ? "vxs.editor.tabOff" : "vxs.editor.tabOn")}
        onClick={() => props.view.setVectorTab(!props.view.vectorTab)}
      >
        <span>{language.t("vxs.editor.tab")}</span>
        <span data-slot="track" aria-hidden="true" />
      </button>
      <div data-vxs-part="editor-toggles">
        <div role="status" data-vxs-part="editor-following">
          <Show
            when={props.view.waiting}
            fallback={
              <Show when={props.view.followAgent && props.view.running}>
                <span title={language.t("vxs.editor.followingTip", { status: props.status })}>
                  <span data-slot="dot" aria-hidden="true" />
                  <span data-slot="text">{props.status}</span>
                </span>
              </Show>
            }
          >
            {(waiting) => (
              <button
                type="button"
                data-component="vxs-editor-control"
                title={language.t("vxs.editor.followingWaitTip")}
                // The code keeps the focus while the button is pressed, or the editor would go there by itself first.
                onMouseDown={(event) => event.preventDefault()}
                aria-label={language.t("vxs.editor.followingGo", {
                  name: props.name,
                  file: baseName(waiting().path),
                })}
                onClick={() => {
                  waiting().go()
                  focusNext(codeField)
                }}
              >
                <span data-slot="dot" aria-hidden="true" />
                <span data-slot="text">
                  {language.t("vxs.editor.followingGo", { name: props.name, file: baseName(waiting().path) })}
                </span>
              </button>
            )}
          </Show>
        </div>
        <Toggle
          glyph="eye"
          on={props.view.followAgent}
          label={language.t(props.view.followAgent ? "vxs.editor.unfollow" : "vxs.editor.follow")}
          title={language.t(props.view.followAgent ? "vxs.editor.unfollowTip" : "vxs.editor.followTip")}
          onClick={() => props.view.setFollowAgent(!props.view.followAgent)}
        />
        <Toggle
          glyph="explorer-pane"
          on={props.explorer}
          label={language.t(props.explorer ? "vxs.editor.hideExplorer" : "vxs.editor.showExplorer")}
          onClick={props.toggleExplorer}
        />
        <Toggle
          glyph="agent-pane"
          on={props.agent}
          label={language.t(props.agent ? "vxs.editor.hideAgent" : "vxs.editor.showAgent")}
          onClick={props.toggleAgent}
        />
      </div>
      <button
        type="button"
        data-component="vxs-editor-control"
        data-slot="back"
        title={`${language.t("vxs.editor.back")}  ${command.keybind("workspace.mode.toggle")}`.trimEnd()}
        onClick={() => {
          props.view.back()
          focusNext(messageBox)
        }}
      >
        <Glyph name="back" />
        {language.t("vxs.editor.back")}
      </button>
    </header>
  )
}

function Toggle(props: {
  glyph: "eye" | "explorer-pane" | "agent-pane"
  on: boolean
  label: string
  title?: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      data-component="vxs-editor-control"
      data-slot="toggle"
      aria-pressed={props.on}
      aria-label={props.label}
      title={props.title ?? props.label}
      onClick={() => props.onClick()}
    >
      <Glyph name={props.glyph} />
    </button>
  )
}

function FileTabs(props: { view: CodeEditorView }) {
  const language = useLanguage()
  let list: HTMLDivElement | undefined
  const copied = (path: string) => props.view.workspaces.some((item) => item.files.includes(path))
  createEffect(
    on(
      () => [props.view.path, props.view.openFiles.length],
      () =>
        queueMicrotask(() =>
          list?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ inline: "nearest", block: "nearest" }),
        ),
    ),
  )
  return (
    <div
      ref={list}
      role="tablist"
      aria-label={language.t("vxs.editor.open")}
      data-vxs-part="editor-tabs"
      onKeyDown={(event) => {
        const files = props.view.openFiles
        const index = files.indexOf(props.view.path ?? "")
        if (!(event.target instanceof HTMLElement) || event.target.role !== "tab") return
        if (event.key === "Delete" && files[index]) {
          event.preventDefault()
          props.view.close(files[index])
          focusNext(
            () =>
              document.querySelector<HTMLElement>('[data-vxs-part="editor-tabs"] [aria-selected="true"]') ??
              document.querySelector<HTMLElement>('[data-vxs-part="editor-sidebar"] [tabindex="0"]'),
          )
          return
        }
        const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0
        const next = step ? files[(index + step + files.length) % files.length] : undefined
        if (!next) return
        event.preventDefault()
        props.view.open(next)
        queueMicrotask(() => list?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus())
      }}
    >
      <For each={props.view.openFiles}>
        {(path) => {
          const selected = () => props.view.path === path
          return (
            <span
              role="presentation"
              data-vxs-part="editor-tab"
              data-unsaved={props.view.unsaved(path) ? "" : undefined}
            >
              <button
                type="button"
                role="tab"
                data-component="vxs-editor-control"
                data-slot="tab"
                aria-selected={selected()}
                tabIndex={selected() ? 0 : -1}
                title={path}
                onClick={() => props.view.open(path)}
                onAuxClick={(event) => event.button === 1 && props.view.close(path)}
              >
                <span>{baseName(path)}</span>
                <Show when={copied(path)}>
                  <span
                    role="img"
                    data-slot="copied"
                    aria-label={language.t("vxs.editor.copies")}
                    title={language.t("vxs.editor.copies")}
                  />
                </Show>
              </button>
              <Show when={props.view.unsaved(path)}>
                <span
                  role="img"
                  data-slot="unsaved"
                  aria-label={language.t("vxs.editor.unsaved")}
                  title={language.t("vxs.editor.unsaved")}
                />
              </Show>
              <button
                type="button"
                data-component="vxs-editor-control"
                data-slot="close"
                tabIndex={selected() ? 0 : -1}
                aria-label={language.t("vxs.editor.closeFile", { file: baseName(path) })}
                title={language.t("vxs.editor.close")}
                onClick={() => props.view.close(path)}
              >
                <Glyph name="close" />
              </button>
            </span>
          )
        }}
      </For>
    </div>
  )
}

/** Says who else edits this file, in a copy of their own. */
function CopiesNote(props: { view: CodeEditorView; path: string }) {
  const language = useLanguage()
  const holders = createMemo(() => props.view.workspaces.filter((item) => item.files.includes(props.path)))
  const words = () => {
    const one = holders().length === 1
    if (holders().some((item) => item.running)) return one ? "vxs.editor.copyOne" : "vxs.editor.copyMany"
    return one ? "vxs.editor.copyHeldOne" : "vxs.editor.copyHeldMany"
  }
  return (
    <Show when={holders().length > 0}>
      <div role="note" data-vxs-part="editor-bar">
        <span data-slot="dot" aria-hidden="true" />
        <span data-slot="text">
          <span data-slot="name">
            {holders()
              .map((item) => item.name)
              .join(", ")}
          </span>{" "}
          {language.t(words())}
        </span>
      </div>
    </Show>
  )
}

/** Over another agent's copy: whose it is, and the way back to your own file. */
function CopyBar(props: { view: CodeEditorView; name: string; file: string }) {
  const language = useLanguage()
  return (
    <div data-vxs-part="editor-bar">
      <span data-slot="dot" aria-hidden="true" />
      <span data-slot="text">
        <span data-slot="name">{props.name}</span> · {language.t("vxs.editor.copyReadOnly")}
      </span>
      <button
        type="button"
        data-component="vxs-editor-control"
        data-slot="text-button"
        onClick={() => {
          props.view.open(props.file)
          focusNext(codeField)
        }}
      >
        {language.t("vxs.editor.copyMine")}
      </button>
      <button
        type="button"
        data-component="vxs-editor-control"
        data-slot="toggle"
        aria-label={language.t("vxs.editor.copyStop", { name: props.name })}
        title={language.t("vxs.editor.copyStop", { name: props.name })}
        onClick={() => {
          props.view.stopWatching()
          focusNext(codeField)
        }}
      >
        <Glyph name="close" />
      </button>
    </div>
  )
}

function LiveAgents(props: { view: CodeEditorView; name: string; state?: string; file?: string }) {
  const language = useLanguage()
  const doing = () => {
    if (props.state === "waiting") return language.t("vxs.editor.waiting")
    if (props.state === "editing" && props.file) return language.t("vxs.editor.editing", { file: props.file })
    return language.t("vxs.editor.working")
  }
  return (
    <div role="group" aria-label={language.t("vxs.editor.liveLabel")} data-vxs-part="editor-live-row">
      <span data-slot="title">{language.t("vxs.editor.live")}</span>
      <Show when={props.view.running}>
        <span data-slot="agent">
          <Orbit />
          <span data-slot="name">{props.name}</span>
          <span>{doing()}</span>
        </span>
      </Show>
      <Show when={!props.view.workspaceError} fallback={<span data-slot="error">{props.view.workspaceError}</span>}>
        {/* By place: the list is made anew on every event, and its buttons keep the focus. */}
        <Index each={props.view.workspaces}>
          {(item) => (
            <button
              type="button"
              data-component="vxs-editor-control"
              data-slot="agent"
              aria-pressed={item().watched}
              disabled={!item().file}
              title={item().tip}
              onClick={() => item().watch()}
            >
              <Show when={item().running}>
                <Orbit />
              </Show>
              <span data-slot="name">{item().name}</span>
              <Show when={item().file}>{(file) => <span>{baseName(file())}</span>}</Show>
              <Show when={!item().running}>
                <span>{item().status}</span>
              </Show>
            </button>
          )}
        </Index>
      </Show>
    </div>
  )
}

function NoFile() {
  const language = useLanguage()
  const command = useCommand()
  return (
    <div data-vxs-part="editor-clear">
      <Glyph name="files" />
      <div data-slot="title">{language.t("vxs.editor.empty")}</div>
      <div data-slot="hint">{language.t("vxs.editor.emptyHint", { keys: command.keybind("file.open") })}</div>
    </div>
  )
}

/** ⌘K: say what to change in the selected code, or in the whole file. */
function InlineEdit(props: { view: CodeEditorView }) {
  const language = useLanguage()
  const inline = () => props.view.inline
  const selected = () => (inline().selection?.text ? inline().selection : undefined)
  return (
    <Show when={inline().open}>
      <form
        data-vxs-part="editor-inline"
        aria-label={language.t("vxs.editor.inline")}
        onSubmit={(event) => {
          event.preventDefault()
          // The pressed button is disabled while the edit runs, which would drop the focus.
          event.currentTarget.querySelector("input")?.focus()
          inline().run()
        }}
      >
        <input
          ref={(field) => queueMicrotask(() => field.focus())}
          aria-label={language.t("vxs.editor.inline")}
          value={inline().text}
          readOnly={inline().running}
          placeholder={language.t(selected() ? "vxs.editor.inlineSelection" : "vxs.editor.inlineFile")}
          onInput={(event) => inline().type(event.currentTarget.value)}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key !== "Escape" || event.isComposing) return
            event.preventDefault()
            inline().escape()
          }}
        />
        <button
          type="submit"
          data-component="vxs-editor-control"
          data-slot="run"
          disabled={inline().running || !inline().text.trim()}
        >
          {language.t(inline().running ? "vxs.editor.inlineRunning" : "vxs.editor.inlineRun")}
        </button>
        <div data-slot="note">
          <Show when={selected()}>
            {(selection) => (
              <span>
                {language.t("vxs.editor.inlineLines", { start: selection().startLine, end: selection().endLine })}{" "}
                ·{" "}
              </span>
            )}
          </Show>
          {language.t("vxs.editor.inlineNote")}
        </div>
      </form>
    </Show>
  )
}

const codeField = () =>
  document.querySelector<HTMLElement>(
    '[data-vxs-part="editor-code"] .monaco-editor :is(.native-edit-context, textarea.inputarea)',
  )
const messageBox = () => document.querySelector<HTMLElement>('[data-component="prompt-input"]')

/** After a control that takes itself away: the focus goes on to what it led to, unless something has taken it. */
export function focusNext(target: () => HTMLElement | null, tries = 20) {
  requestAnimationFrame(() => {
    if (document.activeElement && document.activeElement !== document.body) return
    const next = target()
    if (next) return next.focus()
    if (tries > 0) focusNext(target, tries - 1)
  })
}

/** A column's edge: drag it, or focus it and use the arrow keys. */
function Separator(props: {
  label: string
  edge: "start" | "end"
  size: number
  range: { min: number; max: number }
  onResize: (size: number) => void
}) {
  let handle: HTMLDivElement | undefined
  // A narrow window draws the column smaller than the size asked for; the handle works from what is drawn.
  const [drawn, setDrawn] = createSignal(Infinity)
  onMount(() => {
    if (!handle?.parentElement) return
    const observer = new ResizeObserver((entries) => setDrawn(Math.round(entries[0]!.contentRect.width)))
    observer.observe(handle.parentElement)
    onCleanup(() => observer.disconnect())
  })
  const size = () => Math.min(props.size, drawn())
  // Where the window is what makes the column small, only a smaller size changes anything.
  const resize = (next: number) => {
    if (drawn() < props.size && next >= drawn()) return
    props.onResize(next)
  }
  return (
    <ResizeHandle
      ref={handle}
      data-vxs-part="editor-resize"
      data-side={props.edge}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={props.label}
      aria-valuenow={size()}
      aria-valuemin={Math.min(props.range.min, size())}
      aria-valuemax={size() < props.size ? size() : props.range.max}
      title={props.label}
      direction="horizontal"
      edge={props.edge}
      size={size()}
      min={props.range.min}
      max={props.range.max}
      onResize={resize}
      onKeyDown={(event) => {
        const step = event.key === "ArrowRight" ? 16 : event.key === "ArrowLeft" ? -16 : 0
        if (!step) return
        event.preventDefault()
        const next = size() + (props.edge === "end" ? step : -step)
        resize(Math.min(props.range.max, Math.max(props.range.min, next)))
      }}
    />
  )
}
