// The sidebar's chrome row (FRAME 3.1, Chat 102-116): Hide sidebar, Back, Forward, then the Agent | Editor switch.
// The row is a drag region; frame.css gives it the 44 px height and the 78 px traffic-light inset.
import { useLanguage } from "@/context/language"
import { useShellBridge } from "../../frame/shell-bridge"
import { useShellSidebar } from "../../frame/stores"
import { AgentGlyph, BackGlyph, EditorGlyph, ForwardGlyph, SidebarToggleGlyph } from "../glyphs"
import { useShellHistory } from "./history"

export function ChromeRow() {
  const language = useLanguage()
  const sidebar = useShellSidebar()
  const bridge = useShellBridge()
  const history = useShellHistory()
  const hide = () => language.t("vxs.frame.sidebar.hide")
  const back = () => language.t("vxs.frame.back")
  const forward = () => language.t("vxs.frame.forward")
  const editor = () => bridge.workspaceMode() === "editor"

  return (
    <div data-vxs-part="sidebar-chrome">
      <button
        type="button"
        data-component="vxs-sb-chrome"
        aria-label={hide()}
        title={`${hide()}  ⌘B`}
        onClick={() => sidebar.toggle()}
      >
        <SidebarToggleGlyph />
      </button>
      <button
        type="button"
        data-component="vxs-sb-chrome"
        aria-label={back()}
        title={`${back()}  ⌘[`}
        disabled={!history.canBack()}
        onClick={() => history.back()}
      >
        <BackGlyph />
      </button>
      <button
        type="button"
        data-component="vxs-sb-chrome"
        aria-label={forward()}
        title={`${forward()}  ⌘]`}
        disabled={!history.canForward()}
        onClick={() => history.forward()}
      >
        <ForwardGlyph />
      </button>
      <div
        role="group"
        data-vxs-sb="mode"
        data-mode={editor() ? "editor" : "agent"}
        aria-label={language.t("vxs.sidebar.agentOrEditor")}
      >
        <span data-part="thumb" aria-hidden="true" />
        <button
          type="button"
          data-component="vxs-sb-segment"
          data-segment="agent"
          aria-label={language.t("vxs.sidebar.agent")}
          aria-pressed={!editor()}
          title={`${language.t("vxs.sidebar.agent")}  ⌘⇧E`}
          onClick={() => bridge.open.agentMode()}
        >
          <AgentGlyph />
        </button>
        <button
          type="button"
          data-component="vxs-sb-segment"
          data-segment="editor"
          aria-label={language.t("vxs.sidebar.editor")}
          aria-pressed={editor()}
          title={`${language.t("vxs.sidebar.editor")}  ⌘⇧E`}
          onClick={() => bridge.open.codeEditor()}
        >
          <EditorGlyph />
        </button>
      </div>
    </div>
  )
}
