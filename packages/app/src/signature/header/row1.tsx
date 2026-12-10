// Header row 1's session contents (FRAME 4.1, 4.4-4.6): title group, spacer, Live pill, branch chip, status chip, then
// Tasks, Changes and Terminal, then the Panels button. Data from components/session/use-session-header-state.ts;
// today's hooks stay on the elements tests and panes read: [data-vector-session-title], [data-vector-session-tool],
// [data-vector-bg-tasks-launch], aria-controls="review-panel" / "terminal-panel", the accessible name "Toggle review".
import { VxsIcon, type VxsIconProps } from "@vectordevai/ui/signature/icon"
import { createEffect, Show, type JSX } from "solid-js"
import type { SessionHeaderState } from "@/components/session/use-session-header-state"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useSync } from "@/context/sync"
import { BACKGROUND_TASKS_COMMAND, backgroundTasksPane } from "@/features/background-tasks/background-tasks-state"
import { useBackgroundTasks } from "@/features/background-tasks/use-background-tasks"
import { BranchChip } from "./branch-popover"
import { RunningRing } from "./glyphs"
import { LivePill } from "./live-popover"
import { PanelsButton } from "./panels-button"

/** "Toggle review  ⌘⇧R": the label, two spaces, the keybind (the boards' title format). */
export function toolTitle(label: string, keybind: string | undefined) {
  return keybind ? `${label}  ${keybind}` : label
}

export function ToolButton(props: {
  icon: VxsIconProps["name"]
  label: string
  title: string
  pressed: boolean
  onClick: () => void
  ariaLabel?: string
  controls?: string
  badge?: JSX.Element
  attrs?: Record<string, string | undefined>
}) {
  return (
    <button
      type="button"
      data-vxs-part="tool"
      data-vector-session-tool
      data-active={props.pressed ? "true" : "false"}
      aria-pressed={props.pressed}
      aria-label={props.ariaLabel}
      aria-controls={props.controls}
      title={props.title}
      onClick={props.onClick}
      {...props.attrs}
    >
      <VxsIcon name={props.icon} size={14} />
      <span data-vxs-part="tool-label">{props.label}</span>
      {props.badge}
    </button>
  )
}

export function TerminalButton(props: { pressed: boolean; onClick: () => void }) {
  const language = useLanguage()
  const command = useCommand()
  return (
    <ToolButton
      icon="terminal"
      label={language.t("vxs.header.terminal")}
      title={toolTitle(language.t("command.terminal.toggle"), command.keybind("terminal.toggle"))}
      ariaLabel={language.t("command.terminal.toggle")}
      controls="terminal-panel"
      pressed={props.pressed}
      onClick={props.onClick}
    />
  )
}

export function StatusChip(props: { status: "ready" | "working" | "testing" }) {
  const language = useLanguage()
  const word = () =>
    language.t(
      props.status === "testing"
        ? "vxs.header.status.testing"
        : props.status === "working"
          ? "vxs.header.status.working"
          : "vxs.header.status.ready",
    )
  return (
    <span role="status" aria-label={word()} data-vxs-part="status" data-status={props.status}>
      <Show when={props.status !== "ready"} fallback={<span data-vxs-part="status-dot" aria-hidden="true" />}>
        <span data-vxs-part="status-orbit" aria-hidden="true">
          <RunningRing size={10} spin />
        </span>
      </Show>
      <span>{word()}</span>
    </span>
  )
}

export function SessionRow1(props: { state: SessionHeaderState }) {
  const language = useLanguage()
  const command = useCommand()
  const tasks = useBackgroundTasks()
  const state = props.state
  const running = () => tasks?.runningCount() ?? 0
  const changed = () => state.changedFiles()
  const reviewOpen = () => state.view().reviewPanel.opened()
  const sync = useSync()
  // The Changes badge counts the session's changed files; load them once if no panel has yet (same guard as
  // pages/session.tsx's review loader).
  createEffect(() => {
    const id = state.params.id
    if (!id) return
    if (sync().data.session_diff[id] !== undefined) return
    if (sync().status === "loading") return
    void sync().session.diff(id)
  })

  return (
    <>
      <div data-vxs-part="header-title-group">
        <span data-vxs-part="header-glyph" aria-hidden="true">
          <VxsIcon name="session-branch" size={14} />
        </span>
        <span data-vxs-part="header-title" data-vector-session-title>
          {state.session()?.title || "Untitled session"}
        </span>
        <span data-vxs-part="header-project" title={state.directory()}>
          {state.projectName()}
        </span>
      </div>
      <span data-vxs-part="header-spacer" />
      <LivePill />
      <BranchChip branch={state.branch()} canSwitch={state.hasBranch()} />
      <StatusChip status={state.activity().status} />
      <ToolButton
        icon="task"
        label={language.t("vxs.header.tasks")}
        title={toolTitle(
          running() > 0
            ? language.t("vxs.header.tasks.titleRunning", { count: running() })
            : language.t("vxs.header.tasks.title"),
          command.keybind(BACKGROUND_TASKS_COMMAND),
        )}
        ariaLabel={
          running() > 0
            ? language.t("vxs.header.tasks.titleRunning", { count: running() })
            : language.t("vxs.header.tasks.title")
        }
        controls="vector-bg-tasks"
        pressed={backgroundTasksPane.opened()}
        onClick={() => backgroundTasksPane.toggle()}
        attrs={{ "data-vector-bg-tasks-launch": "", "data-vxs-tool": "tasks" }}
        badge={
          <Show when={running() > 0}>
            <span data-vxs-part="tool-badge" data-tone="accent" aria-label={language.t("vxs.header.tasks.badge", { count: running() })}>
              {running()}
            </span>
          </Show>
        }
      />
      <ToolButton
        icon={reviewOpen() ? "review-active" : "review"}
        label={language.t("vxs.header.changes")}
        title={toolTitle(language.t("command.review.toggle"), command.keybind("review.toggle"))}
        ariaLabel={language.t("command.review.toggle")}
        controls="review-panel"
        pressed={reviewOpen()}
        onClick={() => state.view().reviewPanel.toggle()}
        badge={
          <Show when={changed() > 0}>
            <span data-vxs-part="tool-badge" aria-label={language.t("vxs.header.changes.badge", { count: changed() })}>
              {changed()}
            </span>
          </Show>
        }
      />
      <TerminalButton pressed={state.view().terminal.opened()} onClick={state.toggleTerminal} />
      <PanelsButton state={state} />
    </>
  )
}
