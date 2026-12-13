// The sidebar's chrome row (FRAME 3.1): Hide sidebar, Back, Forward and the Agent | Editor switch. The row's box and
// its 78 px inset for the traffic lights are the frame's (frame.css).
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { useLocation } from "@solidjs/router"
import { createEffect, untrack } from "solid-js"
import { useFrameContext } from "../../frame/frame-context"
import { AgentGlyph, BackGlyph, EditorGlyph, ForwardGlyph, HideSidebarGlyph } from "../glyphs"
import { canBack, canForward, followHistory, historyBack, historyForward } from "./history"

export function SidebarChromeRow() {
  const ctx = useFrameContext()
  const location = useLocation()
  // "⌘B" on a Mac, "Ctrl+B" elsewhere.
  const keys = (mac: string, other: string) => (ctx.platform.os === "macos" || !ctx.platform.os ? mac : other)
  const editor = () => ctx.bridge.workspaceMode() === "editor"

  createEffect(() => {
    const current = `${location.pathname}${location.search}${location.hash}`
    untrack(() => followHistory(current))
  })

  return (
    <div data-vxs-part="sidebar-chrome">
      <VxsIconButton
        size={28}
        label={ctx.t("vxs.frame.sidebar.hide")}
        title={`${ctx.t("vxs.frame.sidebar.hide")}  ${keys("⌘B", "Ctrl+B")}`}
        onClick={() => ctx.sidebar.toggle()}
      >
        <HideSidebarGlyph />
      </VxsIconButton>
      <VxsIconButton
        size={28}
        label={ctx.t("vxs.frame.back")}
        title={`${ctx.t("vxs.frame.back")}  ${keys("⌘[", "Ctrl+[")}`}
        disabled={!canBack()}
        onClick={() => historyBack(ctx.trigger)}
      >
        <BackGlyph />
      </VxsIconButton>
      <VxsIconButton
        size={28}
        label={ctx.t("vxs.frame.forward")}
        title={`${ctx.t("vxs.frame.forward")}  ${keys("⌘]", "Ctrl+]")}`}
        disabled={!canForward()}
        onClick={() => historyForward(ctx.trigger)}
      >
        <ForwardGlyph />
      </VxsIconButton>
      <div
        role="group"
        aria-label={ctx.t("vxs.sidebar.mode.group")}
        data-vxs-part="mode-switch"
        data-mode={editor() ? "editor" : "agent"}
      >
        <span data-slot="thumb" aria-hidden="true" />
        <button
          type="button"
          data-component="vxs-mode-segment"
          aria-label={ctx.t("vxs.sidebar.mode.agent")}
          aria-pressed={!editor()}
          title={`${ctx.t("vxs.sidebar.mode.agent")}  ${keys("⌘⇧E", "Ctrl+Shift+E")}`}
          onClick={() => ctx.bridge.open.agentMode()}
        >
          <AgentGlyph />
        </button>
        <button
          type="button"
          data-component="vxs-mode-segment"
          aria-label={ctx.t("vxs.sidebar.mode.editor")}
          aria-pressed={editor()}
          title={`${ctx.t("vxs.sidebar.mode.editor")}  ${keys("⌘⇧E", "Ctrl+Shift+E")}`}
          onClick={() => ctx.bridge.open.codeEditor()}
        >
          <EditorGlyph />
        </button>
      </div>
    </div>
  )
}
