// The tour points at the full sidebar, so it opens a rail or a hidden one for its run and puts the person's own mode
// back afterwards. The width is never touched. Modes are saved to disk, so the earlier one is also noted for this
// window: a reload in the middle of the tour gives it back too (feeds/walkthrough.feed.ts).
import { createEffect } from "solid-js"
import { isSidebarMode, type SidebarMode } from "../../frame/sidebar-store"
import { useShellSidebar } from "../../frame/stores"

const KEY = "vector.walkthrough.sidebar"

type Sidebar = ReturnType<typeof useShellSidebar>

const loan: { mode?: SidebarMode } = {}

function note(mode?: SidebarMode) {
  loan.mode = mode
  try {
    if (mode) sessionStorage.setItem(KEY, mode)
    else sessionStorage.removeItem(KEY)
  } catch {
    // Only a reload in the middle of the tour needs the note.
  }
}

function noted() {
  if (loan.mode) return loan.mode
  try {
    return sessionStorage.getItem(KEY)
  } catch {
    return null
  }
}

/** Opens the sidebar in full. */
export function borrowSidebar(sidebar: Sidebar) {
  if (sidebar.mode() === "expanded") return
  note(sidebar.mode())
  sidebar.setMode("expanded")
}

/** Puts the earlier mode back, unless the person closed the sidebar themselves in the meantime. */
export function returnSidebar(sidebar: Sidebar) {
  const mode = noted()
  note()
  if (isSidebarMode(mode) && sidebar.mode() === "expanded") sidebar.setMode(mode)
}

/** Once per window, when its saved sidebar has loaded. */
export function returnSidebarAfterReload() {
  const sidebar = useShellSidebar()
  createEffect((done?: boolean) => {
    if (done || !sidebar.ready()) return done
    returnSidebar(sidebar)
    return true
  })
}
