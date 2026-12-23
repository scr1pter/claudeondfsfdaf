// The tour points at the full sidebar, so it opens a rail or a hidden one for its run and puts the person's own mode
// back afterwards. The width is never touched. Modes are saved to disk, so the earlier one is noted there too: a window
// that is reloaded, closed or quit in the middle of the tour gives it back at its next start
// (feeds/walkthrough.feed.ts).
import { createEffect } from "solid-js"
import { isSidebarMode, type SidebarMode } from "../../frame/sidebar-store"
import { useShellSidebar } from "../../frame/stores"

const KEY = "vector.walkthrough.sidebar"

type Sidebar = ReturnType<typeof useShellSidebar>

/** What this window's own tour borrowed. The note on disk may be another window's. */
const loan: { mode?: SidebarMode } = {}

/** Opens the sidebar in full. */
export function borrowSidebar(sidebar: Sidebar) {
  const mode = sidebar.mode()
  if (mode === "expanded") return
  loan.mode = mode
  try {
    localStorage.setItem(KEY, mode)
  } catch {
    // Only a tour that is cut off needs the note on disk.
  }
  sidebar.setMode("expanded")
}

/** Takes the note off the disk. */
function takeNote() {
  try {
    const mode = localStorage.getItem(KEY)
    localStorage.removeItem(KEY)
    return mode
  } catch {
    return null
  }
}

/** Puts the earlier mode back, unless the person closed the sidebar themselves in the meantime. */
export function returnSidebar(sidebar: Sidebar) {
  const mode = loan.mode
  if (!mode) return
  loan.mode = undefined
  takeNote()
  if (sidebar.mode() === "expanded") sidebar.setMode(mode)
}

/** Once per window, when its saved sidebar has loaded. */
export function returnSidebarAfterRestart() {
  const sidebar = useShellSidebar()
  createEffect((done?: boolean) => {
    if (done || !sidebar.ready()) return done
    const mode = takeNote()
    if (isSidebarMode(mode) && sidebar.mode() === "expanded") sidebar.setMode(mode)
    return true
  })
}
