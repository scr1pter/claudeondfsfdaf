// A place that takes the whole window (`cover: "window"` in the place registry: Settings). While one is on screen the
// sidebar, its hidden chrome and the session tabs are not drawn (window-cover.css). Their own state is left alone, so
// they come back as they were. frame-root.tsx says which place it is; the place says how wide its own first column is,
// because the toasts and the see-through material go by it as they do by the sidebar.
import { createSignal } from "solid-js"

const [covered, setCovered] = createSignal(false)
const [column, setColumn] = createSignal(0)

/** True while a place takes the whole window. */
export const windowCovered = covered
export const setWindowCovered = setCovered

/** The width of the covering place's own first column, in px. */
export const coverColumn = column
export const setCoverColumn = setColumn

const leaving: { run?: () => void } = {}

/** The covering place's way back, for its own shortcut. Returns the function that takes it away again. */
export function provideCoverLeave(run: () => void) {
  leaving.run = run
  return () => {
    if (leaving.run === run) leaving.run = undefined
  }
}

/** Goes back from the covering place. False when there is none. */
export function leaveCover() {
  if (!covered() || !leaving.run) return false
  leaving.run()
  return true
}
