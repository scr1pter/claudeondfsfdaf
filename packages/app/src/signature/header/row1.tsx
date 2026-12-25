// Header row 1 for a session (FRAME 4; BLEND 4.1): the session glyph, title and project on the left; on the right the
// branch chip, the status chip, Tasks, Changes, Terminal and the Panels button. Same set and order as today's header
// (components/session/session-header.tsx), whose data it shares through useSessionHeaderState(). A subagent's session
// has its two chips beside the title (SessionTools board, view=child).
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsBadge } from "@vectordevai/ui/signature/recipes/badge"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsChip } from "@vectordevai/ui/signature/recipes/chip"
import { Show } from "solid-js"
import { PresenceBanner } from "@/components/presence-banner"
import { ProjectTrustPrompt } from "@/components/project-trust-prompt"
import { useSessionHeaderState } from "@/components/session/use-session-header-state"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useChatAgent } from "../composer/agent-notice"
import { useShellBridge } from "../frame/shell-bridge"
import { BranchChip } from "./branch-popover"
import { PanelsButton, useSidePanelState } from "./panels-button"
import { changesActive } from "./panels-menu"
import { TasksButton } from "./tasks-button"
import { shownTitle } from "../data/session-title"
import { StatusChip } from "../screens/session-dialogs/status-chip"

const tip = (label: string, keybind: string) => [label, keybind].filter(Boolean).join("  ")

export function SessionTitle(props: { title?: string; project?: string }) {
  const language = useLanguage()
  const state = useSessionHeaderState()
  return (
    <div data-vxs-part="header-title-group">
      <span data-vxs-part="header-glyph" aria-hidden="true">
        <VxsIcon name="session-branch" size={14} />
      </span>
      <span data-vxs-part="header-title" data-vector-session-title>
        {shownTitle(props.title || state.session()?.title || "", language.t("vxs.frame.newSession")) ||
          language.t("vxs.frame.newSession")}
      </span>
      <span data-vxs-part="header-project" title={state.projectDirectory()}>
        {props.project || state.name()}
      </span>
    </div>
  )
}

/** The branch and the status: at the right in a session, and after the title in a subagent's. */
export function SessionChips(props: { child: boolean }) {
  const state = useSessionHeaderState()
  return (
    <Show when={Boolean(state.session()?.parentID) === props.child}>
      <Show when={state.branch()}>{(branch) => <BranchChip branch={branch()} />}</Show>
      <StatusChip />
    </Show>
  )
}

export function SessionTools() {
  const language = useLanguage()
  const command = useCommand()
  const state = useSessionHeaderState()
  const layout = useSessionLayout()
  const panel = useSidePanelState()
  const bridge = useShellBridge()
  // An agent whose work waits for the person: the one next step stands where they read it.
  const agent = useChatAgent(() => state.params.id)
  // Lit only while Changes is the pane on show; another pane lights Panels instead (panels-menu.ts). aria-expanded
  // speaks for the panel the button controls, so it stays true while another pane shows there.
  const review = () => changesActive(panel())
  const terminal = () => state.view().terminal.opened()
  // An unlit Changes beside another pane brings Changes forward; a lit one closes the panel (Plan 1076).
  const toggleReview = () => {
    if (review()) return layout.view().reviewPanel.close()
    layout.view().reviewPanel.open("other")
    layout.tabs().setActive("review")
  }

  return (
    <>
      <ProjectTrustPrompt />
      <PresenceBanner />
      <SessionChips child={false} />
      <Show when={agent()?.state === "review" && agent()}>
        {(ready) => (
          <VxsButton
            kind="secondary"
            size={24}
            data-vxs-tool="review-merge"
            aria-haspopup="dialog"
            onClick={() => bridge.open.review(ready().record.id)}
          >
            {language.t("vxs.header.menu.review")}
          </VxsButton>
        )}
      </Show>
      <TasksButton />
      <VxsChip
        kind="tool"
        icon={review() ? "review-active" : "review"}
        data-vector-session-tool
        data-vxs-tool="changes"
        aria-label={language.t("command.review.toggle")}
        aria-pressed={review()}
        aria-expanded={panel().open}
        aria-controls="review-panel"
        title={tip(language.t("command.review.toggle"), command.keybind("review.toggle"))}
        onClick={toggleReview}
        trailing={
          <Show when={state.changedFiles() > 0}>
            <VxsBadge
              data-vector-session-count
              aria-label={language.t("vxs.header.changes.badge", { count: state.changedFiles() })}
            >
              {state.changedFiles()}
            </VxsBadge>
          </Show>
        }
      >
        {language.t("vxs.header.changes")}
      </VxsChip>
      <VxsChip
        kind="tool"
        icon="terminal"
        data-vector-session-tool
        data-vxs-tool="terminal"
        aria-label={language.t("command.terminal.toggle")}
        aria-pressed={terminal()}
        aria-expanded={terminal()}
        aria-controls="terminal-panel"
        title={tip(language.t("command.terminal.toggle"), command.keybind("terminal.toggle"))}
        onClick={state.toggleTerminal}
      >
        {language.t("vxs.header.terminal")}
      </VxsChip>
      <PanelsButton />
    </>
  )
}
