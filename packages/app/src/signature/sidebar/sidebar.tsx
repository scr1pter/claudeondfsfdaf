// The Signature sidebar container (FRAME 3, 3.11, 3.12): 383 expanded, 52 rail, nothing when hidden. Fixed to the
// window's left edge; NewLayout pads the stage by the same column (useShellSidebar().column()). The slots are filled
// by their own files: top/index.tsx (chrome row, verbs, Live), tree/index.tsx (Pinned, host groups), footer/index.tsx
// (account row), rail.tsx (the collapsed rail), resize-handle.tsx (the edge). Live and the tree read one `useTree()`: a session is in one of them.
import { Match, onCleanup, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { useShellSidebar } from "../frame/stores"
import { SidebarFooter } from "./footer"
import { SidebarRail } from "./rail"
import { SidebarResizeHandle } from "./resize-handle"
import { SidebarTop } from "./top"
import { SidebarTree } from "./tree"
import { followFocus } from "./tree/focus"
import { useTree } from "./tree/use-tree"

export function SignatureSidebar() {
  const sidebar = useShellSidebar()
  const language = useLanguage()

  // One element that stays, with the handle always in place inside it: a node the DOM moves loses its pointer
  // capture, which would end a drag as the sidebar snaps.
  return (
    <div data-vxs-part="sidebar-slot">
      <Switch>
        <Match when={sidebar.mode() === "expanded"}>
          <Expanded />
        </Match>
        <Match when={sidebar.mode() === "rail"}>
          <nav data-vxs-sidebar data-mode="rail" aria-label={language.t("vxs.frame.sidebarCollapsed")}>
            <SidebarRail />
          </nav>
        </Match>
      </Switch>
      {/* Outside the Switch: a drag that snaps the sidebar away keeps the handle it holds. */}
      <Show when={sidebar.mode() !== "hidden" || sidebar.dragging()}>
        <SidebarResizeHandle />
      </Show>
    </div>
  )
}

/** Where rows can slip from under the pointer: Live's rows and the list. */
const ROWS = '[data-vxs-part="live"] ul, [data-vxs-part="sidebar-scroller"]'

function Expanded() {
  const sidebar = useShellSidebar()
  const language = useLanguage()
  const tree = useTree()
  const { hold } = tree.strip
  let nav: HTMLElement | undefined
  const follow = followFocus(() => nav, tree)

  const release = () => hold({ pressed: false })
  window.addEventListener("pointerup", release, true)
  window.addEventListener("pointercancel", release, true)
  onCleanup(() => {
    window.removeEventListener("pointerup", release, true)
    window.removeEventListener("pointercancel", release, true)
  })

  return (
    <nav
      ref={nav}
      data-vxs-sidebar
      data-mode="expanded"
      aria-label={language.t("vxs.frame.sidebar")}
      style={{ width: `${sidebar.column()}px` }}
      onPointerDown={() => hold({ pressed: true })}
      onPointerOver={(event) => hold({ over: !!event.target.closest(ROWS) })}
      onPointerLeave={() => hold({ over: false })}
      onFocusIn={follow}
    >
      <SidebarTop tree={tree} />
      <SidebarTree tree={tree} />
      <SidebarFooter />
    </nav>
  )
}
