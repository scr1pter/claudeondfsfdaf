// A place that takes the whole window (`cover: "window"` in the place registry: Settings). While one is on screen the
// sidebar, its hidden chrome and the session tabs are not drawn (window-cover.css). Their own state is left alone, so
// they come back as they were. frame-root.tsx says which place it is; the place says how wide its own first column is,
// because the toasts and the see-through material go by it as they do by the sidebar.
import { createSignal, untrack } from "solid-js"

const [covered, setCovered] = createSignal(false)
const [column, setColumn] = createSignal(0)

/** True while a place takes the whole window. */
export const windowCovered = covered

const opened: { by?: Element } = {}

/** Call it before the sidebar goes: what has the focus then opened the place. */
export function setWindowCovered(on: boolean) {
  if (on && !untrack(covered)) opened.by = document.activeElement ?? undefined
  if (!on) opened.by = undefined
  setCovered(on)
}

/** What had the focus as the window was covered. */
export const coverOpener = () => opened.by

/** The width of the covering place's own first column, in px. */
export const coverColumn = column
export const setCoverColumn = setColumn

/**
 * A question over the stage (today's trust banner) stands on the place instead of above it, so that the place's first
 * column keeps the window's full height. Its height is `--vxs-cover-top`, for the place to leave free.
 */
export function followQuestion(shell: Element) {
  const root = document.documentElement
  const sizes = new ResizeObserver(([entry]) =>
    root.style.setProperty("--vxs-cover-top", `${(entry?.target as HTMLElement | undefined)?.offsetHeight ?? 0}px`),
  )
  const look = () => {
    // Read before anything is asked: a question that comes later has to follow the column too.
    const left = column()
    const question = shell.querySelector<HTMLElement>(':scope > [data-component="prompt-trust-banner"]')
    sizes.disconnect()
    if (question) {
      question.style.setProperty("--vxs-stage-left", `${left}px`)
      return sizes.observe(question)
    }
    root.style.removeProperty("--vxs-cover-top")
  }
  const children = new MutationObserver(look)
  children.observe(shell, { childList: true })
  look()
  return () => {
    children.disconnect()
    sizes.disconnect()
    root.style.removeProperty("--vxs-cover-top")
  }
}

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
