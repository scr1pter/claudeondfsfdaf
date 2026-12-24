// The hidden sidebar's chrome (FRAME 3.11; Chat 384-389): Show sidebar, Back and Forward at the window's top left,
// beside the traffic lights. The frame draws them, so they are there on every route; the header keeps their room.
// Back and Forward follow the same history as the sidebar's chrome row (sidebar/top/history.ts), also while the
// sidebar is a rail or hidden, so they know when there is somewhere to go. An update that waits to be installed puts a
// dot on Show sidebar, where Update is.
import { useLocation } from "@solidjs/router"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { createEffect, Show, untrack } from "solid-js"
import { useTabs } from "@/context/tabs"
import { useSidebarUpdate } from "../sidebar/footer/update"
import { BackGlyph, ForwardGlyph, HideSidebarGlyph } from "../sidebar/glyphs"
import { shortcut } from "../sidebar/keys"
import { canBack, canForward, followHistory, historyBack, historyForward } from "../sidebar/top/history"
import { useFrameContext } from "./frame-context"
import { handFocus, SIDEBAR_TOGGLE } from "./hand-focus"

export function HiddenSidebarChrome() {
  const ctx = useFrameContext()
  const location = useLocation()
  const tabs = useTabs()
  const update = useSidebarUpdate()
  const waits = () => update.pending()?.installing === false
  const show = () => ctx.t(waits() ? "vxs.frame.sidebar.showUpdate" : "vxs.frame.sidebar.show")

  createEffect(() => {
    const current = `${location.pathname}${location.search}${location.hash}`
    const drafts = tabs.drafts()
    untrack(() => followHistory(current, drafts, tabs.sentTo))
  })

  return (
    <Show when={ctx.sidebar.mode() === "hidden"}>
      <div data-vxs-part="hidden-chrome">
        <VxsIconButton
          size={28}
          label={show()}
          title={`${show()}  ${shortcut(ctx, "⌘B", "Ctrl+B")}`}
          data-update={waits() ? "" : undefined}
          onClick={() => handFocus(ctx.sidebar.toggle, SIDEBAR_TOGGLE)}
        >
          <HideSidebarGlyph />
        </VxsIconButton>
        <VxsIconButton
          size={28}
          label={ctx.t("vxs.frame.back")}
          title={`${ctx.t("vxs.frame.back")}  ${shortcut(ctx, "⌘[", "Ctrl+[")}`}
          disabled={!canBack()}
          onClick={() => historyBack(ctx.trigger)}
        >
          <BackGlyph />
        </VxsIconButton>
        <VxsIconButton
          size={28}
          label={ctx.t("vxs.frame.forward")}
          title={`${ctx.t("vxs.frame.forward")}  ${shortcut(ctx, "⌘]", "Ctrl+]")}`}
          disabled={!canForward()}
          onClick={() => historyForward(ctx.trigger)}
        >
          <ForwardGlyph />
        </VxsIconButton>
      </div>
    </Show>
  )
}
