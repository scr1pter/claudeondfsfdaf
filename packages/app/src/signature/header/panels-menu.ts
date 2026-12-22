// The Panels menu's rows (FRAME 13): the panes the registry offers, today's Context and Sources tabs in their own
// group, then the row that hides or shows the side panel. Pure, so the order is tested without the frame.
import type { PanelDefinition } from "../registry/panels"

export type PanelsMenuEntry =
  | { type: "panel"; panel: PanelDefinition; checked: boolean }
  | { type: "separator"; id: string }
  | { type: "toggle"; open: boolean }

/** Today's ring tab and research tab: listed after the panes, under a separator. */
const TAIL = ["context", "sources"]

export function panelsMenu(
  defs: readonly PanelDefinition[],
  state: { open: boolean; active?: string },
): PanelsMenuEntry[] {
  const row = (panel: PanelDefinition): PanelsMenuEntry => ({
    type: "panel",
    panel,
    checked: state.open && state.active === panel.id,
  })
  const main = defs.filter((def) => !TAIL.includes(def.id)).map(row)
  const tail = defs.filter((def) => TAIL.includes(def.id)).map(row)
  return [
    ...main,
    ...(main.length > 0 && tail.length > 0 ? [{ type: "separator" as const, id: "tail" }] : []),
    ...tail,
    ...(defs.length > 0 ? [{ type: "separator" as const, id: "toggle" }] : []),
    { type: "toggle", open: state.open },
  ]
}

/**
 * The Panels button is lit while the side panel shows any pane but Changes (Plan 1039, Artifacts, Commands and
 * Walkthrough: `panelOpen && pane !== 'changes'`; Simulator and SessionTools light it for their one pane).
 */
export function panelsActive(state: { open: boolean; active?: string }) {
  return state.open && !!state.active && state.active !== "review"
}

/**
 * The Changes button is lit only while the side panel shows the Changes pane (Plan 1076, the Changes board), which
 * its file tabs belong to: with the panel open, one of the two buttons is lit and never both.
 */
export function changesActive(state: { open: boolean; active?: string }) {
  return state.open && !panelsActive(state)
}
