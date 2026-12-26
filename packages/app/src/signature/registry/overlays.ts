// Overlays (palette, walkthrough, drawers, Getting started, Help drawer), one file per overlay in
// signature/overlays/<id>.overlay.tsx. SignatureOverlays draws the open ones; `open(id, props)` opens one.
import type { Component } from "solid-js"
import { collect } from "./common"

export type OverlayProps<P = Record<string, unknown>> = P & { close(): void }

export type OverlayDefinition = {
  id: string
  // Props differ per overlay; each file types its own component.
  component: Component<OverlayProps<any>>
  /** Opening this overlay closes the others with `exclusive` set (drawers, palette). Default true. */
  exclusive?: boolean
}

export function defineOverlay(def: OverlayDefinition): OverlayDefinition {
  return def
}

export type OpenOverlay = { id: string; props: Record<string, unknown> }

/** Opens (or re-opens on top with new props). An exclusive overlay closes the other exclusive ones. */
export function openOverlay(
  stack: readonly OpenOverlay[],
  id: string,
  props: Record<string, unknown> = {},
  isExclusive: (id: string) => boolean = () => true,
): OpenOverlay[] {
  const exclusive = isExclusive(id)
  return [...stack.filter((item) => item.id !== id && !(exclusive && isExclusive(item.id))), { id, props }]
}

export function closeOverlay(stack: readonly OpenOverlay[], id?: string): OpenOverlay[] {
  if (id === undefined) return stack.slice(0, -1)
  return stack.filter((item) => item.id !== id)
}

export type OverlayRegistry = ReturnType<typeof createOverlayRegistry>

export function createOverlayRegistry(defs: readonly OverlayDefinition[]) {
  const list = collect("overlay", defs)
  const map = new Map(list.map((def) => [def.id, def]))
  return {
    list: () => list,
    get: (id: string) => map.get(id),
    isExclusive: (id: string) => map.get(id)?.exclusive !== false,
  }
}
