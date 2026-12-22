// Panels: side-panel panes, one file per pane in signature/panels/<id>.panel.tsx. Today's ids keep their names, so
// persisted session tabs keep working; new ids are added and never renamed.
import type { JSX } from "solid-js"
import { collect, type Glyph, type VxsKey } from "./common"
import type { PanelContext } from "./context"

/**
 * A pane's glyph: an icon name, or the pane's own 14 px drawing where the icon set has none (FRAME 4.6). The one
 * source for the header's Panels menu, the strip's "+" menu and the strip's chips.
 */
export type PanelGlyph = Glyph | (() => JSX.Element)

/** The ids today's side panel already persists in `sessionTabs`. */
export const LEGACY_PANEL_IDS = ["context", "review", "codespace", "preview", "sources"] as const

export type PanelDefinition = {
  id: string
  label: VxsKey
  glyph: PanelGlyph
  /** Keybind string in the command format (`mod+shift+r`), shown in the Panels menu. */
  shortcut?: string
  order: number
  canOpen(ctx: PanelContext): boolean
  render(ctx: PanelContext): JSX.Element
}

export function definePanel(def: PanelDefinition): PanelDefinition {
  return def
}

export type PanelRegistry = ReturnType<typeof createPanelRegistry>

export function createPanelRegistry(defs: readonly PanelDefinition[]) {
  const list = collect("panel", defs)
  const map = new Map(list.map((def) => [def.id, def]))
  return {
    list: () => list,
    get: (id: string) => map.get(id),
    /** Panels the Panels menu offers now, in order. */
    openable: (ctx: PanelContext) => list.filter((def) => def.canOpen(ctx)),
    /**
     * The panel a persisted session tab names. Tabs carry the panel id, sometimes with a suffix after ":" (a file or
     * a page); unknown ids return undefined so the host can drop the tab.
     */
    forTab: (tab: string) => map.get(tab.split(":")[0] ?? tab),
  }
}
