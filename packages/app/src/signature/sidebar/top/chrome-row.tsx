// The sidebar's chrome row (FRAME 3.1): Hide sidebar, Back, Forward and the Agent | Editor switch. The row's box and
// its 78 px inset for the traffic lights are the frame's (frame.css).
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { VectorLogo } from "@vectordevai/ui/signature/vector-logo"
import { useLocation } from "@solidjs/router"
import { createEffect, untrack } from "solid-js"
import { useTabs } from "@/context/tabs"
import { useFrameContext } from "../../frame/frame-context"
import { handFocus, SIDEBAR_TOGGLE } from "../../frame/hand-focus"
import { BackGlyph, EditorGlyph, ForwardGlyph, HideSidebarGlyph } from "../glyphs"
import { useShortcuts } from "../keys"
import { canBack, canForward, followHistory, historyBack, historyForward } from "./history"

export function SidebarChromeRow() {
  const ctx = useFrameContext()
  const shortcuts = useShortcuts()
  const location = useLocation()
  const tabs = useTabs()
  const editor = () => ctx.bridge.workspaceMode() === "editor"

  createEffect(() => {
    const current = `${location.pathname}${location.search}${location.hash}`
    const drafts = tabs.drafts()
    untrack(() => followHistory(current, drafts, tabs.sentTo))
  })

  return (
    <div data-vxs-part="sidebar-chrome">
      <VxsIconButton
        size={28}
        label={ctx.t("vxs.frame.sidebar.hide")}
        title={shortcuts.tip(ctx.t("vxs.frame.sidebar.hide"), "sidebar")}
        onClick={() => handFocus(ctx.sidebar.toggle, SIDEBAR_TOGGLE)}
      >
        <HideSidebarGlyph />
      </VxsIconButton>
      <VxsIconButton
        size={28}
        label={ctx.t("vxs.frame.back")}
        title={shortcuts.tip(ctx.t("vxs.frame.back"), "back")}
        disabled={!canBack()}
        onClick={() => historyBack(ctx.trigger)}
      >
        <BackGlyph />
      </VxsIconButton>
      <VxsIconButton
        size={28}
        label={ctx.t("vxs.frame.forward")}
        title={shortcuts.tip(ctx.t("vxs.frame.forward"), "forward")}
        disabled={!canForward()}
        onClick={() => historyForward(ctx.trigger)}
      >
        <ForwardGlyph />
      </VxsIconButton>
      <div
        role="group"
        aria-label={ctx.t("vxs.sidebar.mode.group")}
        data-vxs-part="mode-switch"
        data-vector-mode-switch
        data-mode={editor() ? "editor" : "agent"}
      >
        <span data-slot="thumb" aria-hidden="true" />
        <button
          type="button"
          data-component="vxs-mode-segment"
          aria-label={ctx.t("vxs.sidebar.mode.agent")}
          aria-pressed={!editor()}
          title={shortcuts.tip(ctx.t("vxs.sidebar.mode.agent"), "mode")}
          onClick={() => ctx.bridge.open.agentMode()}
        >
          <VectorLogo size={18} />
        </button>
        <button
          type="button"
          data-component="vxs-mode-segment"
          aria-label={ctx.t("vxs.sidebar.mode.editor")}
          aria-pressed={editor()}
          title={shortcuts.tip(ctx.t("vxs.sidebar.mode.editor"), "mode")}
          onClick={() => ctx.bridge.open.codeEditor()}
        >
          <EditorGlyph />
        </button>
      </div>
    </div>
  )
}
