// Keyboard focus and the rows that move between the Live strip and the list. Every row carries `data-vxs-key`: a
// session row its session's id, a repository row its folder.
import { createComputed, createEffect } from "solid-js"
import type { Tree } from "./use-tree"

/** Puts focus on the first of these rows that the sidebar draws. */
export function focusRow(sidebar: Element, keys: readonly string[]) {
  for (const key of keys) {
    const row = sidebar.querySelector<HTMLElement>(`[data-vxs-key="${CSS.escape(key)}"] button`)
    if (row) return row.focus()
  }
}

/** When the focused row is drawn somewhere else, focus follows it (or what stands for it: `tree.trail`). */
export function followFocus(sidebar: () => HTMLElement, tree: Tree) {
  const drawn = () => [tree.strip.rows(), tree.shown(), tree.pins()]
  let key: string | undefined
  // A computed runs before the page is redrawn, an effect after it.
  createComputed(() => {
    drawn()
    key = document.activeElement?.closest<HTMLElement>("[data-vxs-key]")?.dataset.vxsKey
  })
  createEffect(() => {
    drawn()
    if (key && document.activeElement === document.body) focusRow(sidebar(), tree.trail(key))
  })
}
