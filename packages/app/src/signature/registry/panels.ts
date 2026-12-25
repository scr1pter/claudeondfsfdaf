// Panels: side-panel panes, one file per pane in signature/panels/<id>.panel.tsx. Today's ids keep their names, so
// persisted session tabs keep working; new ids are added and never renamed.
import type { JSX } from "solid-js"
import { collect, type Glyph, type VxsKey } from "./common"
import type { CommandSource } from "./commands"
import type { PanelContext } from "./context"

/**
 * A pane's glyph: an icon name, or the pane's own 14 px drawing where the icon set has none (FRAME 4.6). The one
 * source for the header's Panels menu, the strip's "+" menu and the strip's chips.
 */
export type PanelGlyph = Glyph | (() => JSX.Element)

/** The ids today's side panel already persists in `sessionTabs`. */
export const LEGACY_PANEL_IDS = ["context", "review", "codespace", "preview", "sources"] as const

/** What a pane's chip and menu row show beside its name. `label` says it in words for a screen reader. */
export type PanelBadge = { text?: string; dot?: boolean; orbit?: boolean; label?: string }

export type PanelDefinition = {
  id: string
  label: VxsKey
  glyph: PanelGlyph
  /** Keybind string in the command format (`mod+shift+r`), shown in the Panels menu. */
  shortcut?: string
  order: number
  /** How wide the side panel opens when this is the first pane in it (px, the board's). Default PANEL_WIDTH. */
  width?: number
  /** How much of a narrow window the chat keeps beside it when it opens (px, the board's). Default 360. */
  chat?: number
  /** The narrowest the pane is of use in (px). With less room beside the chat it lies over it. Default 240. */
  least?: number
  /** Asked for the pane's chip in the side panel and for its row in the Panels menu. */
  badge?(ctx: PanelContext, place: "chip" | "menu"): PanelBadge | undefined
  /** Runs once while the session's side panel is mounted, the pane open or not: keeps what `badge` reads. */
  hold?(ctx: PanelContext): void
  /** Runs after the pane opens from a key, the palette, "/" or code (no source). */
  onCommand?(ctx: PanelContext, source?: CommandSource): void
  canOpen(ctx: PanelContext): boolean
  render(ctx: PanelContext): JSX.Element
}

/** The width most boards draw the side panel at. */
export const PANEL_WIDTH = 656

/** The command that opens a pane, registered while the session view is on screen. */
export const panelCommand = (id: string) => `panels.open.${id}`

/** The command whose key opens a pane: Changes keeps today's. Its label is `command.keybind`, the person's own first. */
export const panelKeyCommand = (id: string) => (id === "review" ? "review.toggle" : panelCommand(id))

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
