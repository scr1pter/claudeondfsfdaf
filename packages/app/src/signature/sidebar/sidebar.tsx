// The Signature sidebar container (FRAME 3, 3.11, 3.12): 383 expanded, 52 rail, nothing when hidden. Fixed to the
// window's left edge; NewLayout pads the stage by the same column (useShellSidebar().column()). The slots are filled
// by their own files: top/index.tsx (chrome row, verbs, Live), tree/index.tsx (Pinned, host groups), footer/index.tsx
// (account row), rail.tsx (the collapsed rail), resize-handle.tsx (the edge). They all read one `useTree()`: a session is in
// Live or in the tree, and previous and next session follow the same order in every mode, also while nothing is drawn.
import { Match, onCleanup, onMount, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { useCloudHost } from "../data/cloud-host"
import { useShellSidebar } from "../frame/stores"
import { SidebarFooter } from "./footer"
import { SidebarRail } from "./rail"
import { SidebarResizeHandle } from "./resize-handle"
import { SidebarTop } from "./top"
import { SidebarTree } from "./tree"
import { useCatchUp } from "./tree/catch-up"
import { followFocus } from "./tree/focus"
import { provideTreeOrder } from "./tree/order"
import { useTree, type Tree } from "./tree/use-tree"

export function SignatureSidebar() {
  const sidebar = useShellSidebar()
  const language = useLanguage()
  useCatchUp()
  // Read once and for as long as the sidebar is there, in every mode: the rail and back would start from nothing.
  const tree = useTree({ cloud: useCloudHost(), archived: () => sidebar.mode() === "expanded", reads: true })
  provideTreeOrder(tree)

  // One element that stays, with the handle always in place inside it: a node the DOM moves loses its pointer
  // capture, which would end a drag as the sidebar snaps.
  return (
    <div data-vxs-part="sidebar-slot">
      <Switch>
        <Match when={sidebar.mode() === "expanded"}>
          <Expanded tree={tree} />
        </Match>
        <Match when={sidebar.mode() === "rail"}>
          <nav data-vxs-sidebar data-mode="rail" aria-label={language.t("vxs.frame.sidebarCollapsed")}>
            <SidebarRail tree={tree} />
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

/** Where rows can slip from under the pointer: Live, which goes with its last row, and the list. */
const ROWS = '[data-vxs-part="live"], [data-vxs-part="sidebar-scroller"]'

/** Where the list was scrolled: the rail and hidden unmount it, and it comes back to the same place. */
let scrolled = 0

function Expanded(props: { tree: Tree }) {
  const sidebar = useShellSidebar()
  const language = useLanguage()
  const { hold } = props.tree.strip
  let nav: HTMLElement | undefined
  const follow = followFocus(() => nav, props.tree)

  onMount(() => {
    const list = nav?.querySelector<HTMLElement>('[data-vxs-part="sidebar-scroller"]')
    if (!list) return
    const remember = () => (scrolled = list.scrollTop)
    // Some rows arrive a moment after the mount. Anchoring would shift the restored place by their height.
    list.style.overflowAnchor = "none"
    const anchor = setTimeout(() => list.style.removeProperty("overflow-anchor"), 1000)
    // Tried again while the list is still too short to hold the place, for half a second at most.
    const place = scrolled
    let tries = 30
    let frame = requestAnimationFrame(function restore() {
      list.scrollTop = place
      if (list.scrollTop < place && --tries > 0) return void (frame = requestAnimationFrame(restore))
      list.addEventListener("scroll", remember, { passive: true })
    })
    onCleanup(() => {
      clearTimeout(anchor)
      cancelAnimationFrame(frame)
      list.removeEventListener("scroll", remember)
    })
  })

  const release = () => hold({ pressed: false })
  window.addEventListener("pointerup", release, true)
  window.addEventListener("pointercancel", release, true)
  onCleanup(() => {
    window.removeEventListener("pointerup", release, true)
    window.removeEventListener("pointercancel", release, true)
    // No pointer leaves rows that are gone.
    hold({ over: false, pressed: false })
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
      <SidebarTop tree={props.tree} />
      <SidebarTree tree={props.tree} />
      <SidebarFooter />
    </nav>
  )
}
