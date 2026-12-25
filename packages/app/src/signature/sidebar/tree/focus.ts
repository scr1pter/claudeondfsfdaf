// Keyboard focus and the rows that move between the Live strip and the list, or go. Every row carries `data-vxs-key`:
// a session row its session's id, a repository row its folder.
import { menuButton } from "@vectordevai/ui/signature/recipes/menu-button"
import { createComputed, createEffect, onCleanup } from "solid-js"
import type { Tree } from "./use-tree"

/** Puts focus on the first of these rows that the sidebar draws. One drawn twice is taken in `part` first. */
export function focusRow(sidebar: Element, keys: readonly string[], part?: Element | null, options?: FocusOptions) {
  for (const key of keys) {
    const button = `[data-vxs-key="${CSS.escape(key)}"] button`
    // A part that has gone, as Pinned with its last row, still holds the rows it had.
    const near = part?.isConnected ? part.querySelector<HTMLElement>(button) : undefined
    const row = near ?? sidebar.querySelector<HTMLElement>(button)
    if (row) return row.focus(options)
  }
}

/** For a part that has the focus and goes by itself, called as it goes: the keyboard goes on to `next`. */
export function passFocus(next: () => HTMLElement | null | undefined) {
  // A popover first gives it back to its button, which is gone by then, and a row that has moved takes it along.
  setTimeout(() =>
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) next()?.focus({ preventScroll: true })
    }),
  )
}

const ROW = "[data-vxs-key]"
/** Live, Pinned and each host's list. A pinned session has a row in Pinned and one in its repository. */
const PART = '[data-vxs-part="live"], [data-vxs-part="tree-pinned"], [data-vxs-part="tree-host"]'
/** A row's own menu is drawn outside the sidebar; while it is open, the focus is in there. */
const MENU = "[data-vxs-sidebar-menu]"

/** The rows drawn after this one, nearest first, then the ones before it. */
function around(sidebar: Element, key: string, part: Element | null) {
  const rows = [...sidebar.querySelectorAll<HTMLElement>(ROW)]
  const keys = rows.map((row) => row.dataset.vxsKey!)
  const own = rows.findIndex((row) => row.dataset.vxsKey === key && part?.contains(row))
  const at = own < 0 ? keys.indexOf(key) : own
  return [...keys.slice(at + 1), ...keys.slice(0, at).reverse()]
}

/**
 * When the focused row is drawn somewhere else, focus follows it. When it is gone (archived, its repository closed),
 * focus goes to what it belonged to (`tree.trail`), or else to the nearest row. After a pointer press the list stays
 * where it is: only someone at the keyboard has to see where the focus went. Returns the sidebar's focus listener.
 */
export function followFocus(sidebar: () => HTMLElement | undefined, tree: Tree) {
  const drawn = () => [tree.strip.rows(), tree.shown(), tree.pins()]
  // The row that has the focus, then what it belongs to. Looked up when it takes the focus: once its session is
  // archived, the tree no longer knows where it was.
  let trail: string[] = []
  let next: string[] = []
  // Where the focus was before a menu gave it to its button. In Safari a press gives a button no focus: the person is
  // still on the row they were on, and when the menu's own row goes, the focus goes back there.
  let before: string[] = []
  let part: Element | null = null
  let pointer = false
  // A menu that closes leaves the focus on the page for a moment before its row gets it back. Until something takes
  // the focus, it still counts as the menu's.
  let inMenu = false
  // It gives the focus to its button by itself, if that is still there.
  let opener: HTMLElement | undefined
  const track = (event: FocusEvent) => {
    const menu = event.target instanceof Element ? event.target.closest(MENU) : null
    before = inMenu && !menu && event.target === opener ? trail : []
    inMenu = !!menu
    opener = menuButton(menu)
  }
  const pressed = (event: Event) => {
    pointer = event.type === "pointerdown"
  }
  document.addEventListener("focusin", track, true)
  document.addEventListener("pointerdown", pressed, true)
  document.addEventListener("keydown", pressed, true)
  onCleanup(() => {
    document.removeEventListener("focusin", track, true)
    document.removeEventListener("pointerdown", pressed, true)
    document.removeEventListener("keydown", pressed, true)
  })
  // A computed runs before the page is redrawn, an effect after it.
  createComputed(() => {
    drawn()
    const nav = sidebar()
    const active = document.activeElement
    const inside = active === document.body ? inMenu : active?.closest(`${ROW}, ${MENU}`)
    next = nav && inside && trail[0] ? [trail[0], ...before, ...trail.slice(1), ...around(nav, trail[0], part)] : []
  })
  createEffect(() => {
    drawn()
    const nav = sidebar()
    if (inMenu && opener?.isConnected) return
    if (nav && next.length && document.activeElement === document.body)
      focusRow(nav, next, part, { preventScroll: pointer })
  })
  return (event: FocusEvent) => {
    const target = event.target as Element
    const key = target.closest<HTMLElement>(ROW)?.dataset.vxsKey
    if (!key && target.closest(MENU)) return
    trail = key ? tree.trail(key) : []
    part = target.closest(PART)
  }
}
