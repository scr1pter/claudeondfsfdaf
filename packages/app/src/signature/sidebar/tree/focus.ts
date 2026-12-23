// Keyboard focus and the rows that move between the Live strip and the list, or go. Every row carries `data-vxs-key`:
// a session row its session's id, a repository row its folder.
import { createComputed, createEffect, onCleanup } from "solid-js"
import type { Tree } from "./use-tree"

/** Puts focus on the first of these rows that the sidebar draws. */
export function focusRow(sidebar: Element, keys: readonly string[]) {
  for (const key of keys) {
    const row = sidebar.querySelector<HTMLElement>(`[data-vxs-key="${CSS.escape(key)}"] button`)
    if (row) return row.focus()
  }
}

const ROW = "[data-vxs-key]"
/** A row's own menu is drawn outside the sidebar; while it is open, the focus is in there. */
const MENU = "[data-vxs-sidebar-menu]"

/** The rows drawn after this one, nearest first, then the ones before it. */
function around(sidebar: Element, key: string) {
  const keys = [...sidebar.querySelectorAll<HTMLElement>(ROW)].map((row) => row.dataset.vxsKey!)
  const at = keys.indexOf(key)
  return [...keys.slice(at + 1), ...keys.slice(0, at).reverse()]
}

/**
 * When the focused row is drawn somewhere else, focus follows it. When it is gone (archived, its repository closed),
 * focus goes to what it belonged to (`tree.trail`), or else to the nearest row. Returns the sidebar's focus listener.
 */
export function followFocus(sidebar: () => HTMLElement | undefined, tree: Tree) {
  const drawn = () => [tree.strip.rows(), tree.shown(), tree.pins()]
  // The row that has the focus, then what it belongs to. Looked up when it takes the focus: once its session is
  // archived, the tree no longer knows where it was.
  let trail: string[] = []
  let next: string[] = []
  // A menu that closes leaves the focus on the page for a moment before its row gets it back. Until something takes
  // the focus, it still counts as the menu's.
  let inMenu = false
  const track = (event: FocusEvent) => {
    inMenu = event.target instanceof Element && !!event.target.closest(MENU)
  }
  document.addEventListener("focusin", track, true)
  onCleanup(() => document.removeEventListener("focusin", track, true))
  // A computed runs before the page is redrawn, an effect after it.
  createComputed(() => {
    drawn()
    const nav = sidebar()
    const active = document.activeElement
    const inside = active === document.body ? inMenu : active?.closest(`${ROW}, ${MENU}`)
    next = nav && inside && trail[0] ? [...trail, ...around(nav, trail[0])] : []
  })
  createEffect(() => {
    drawn()
    const nav = sidebar()
    if (nav && next.length && document.activeElement === document.body) focusRow(nav, next)
  })
  return (event: FocusEvent) => {
    const target = event.target as Element
    const key = target.closest<HTMLElement>(ROW)?.dataset.vxsKey
    if (key) trail = tree.trail(key)
    else if (!target.closest(MENU)) trail = []
  }
}
