// The pane strip's rules with no component in them, so they are tested without the frame (panel-host.tsx draws the
// strip, session-side-panel.tsx decides what is open).

/** The strip the Changes board draws (Changes alone) or the one every other pane board draws. */
export type PanelStripKind = "changes" | "panes"

export function panelStripKind(panes: readonly string[]): PanelStripKind {
  return panes.every((id) => id === "review") ? "changes" : "panes"
}

/**
 * Whether a chip's close button closes the whole panel. The last chip does, as the boards' single chip does. So does
 * Changes while no other pane is open: its chip stays in the strip beside file tabs, and its close button closes the
 * panel, as today's Changes tab and the Changes board do.
 */
export function chipClosesPanel(input: { tab: string; panes: readonly string[]; files: number }) {
  if (input.panes.length + input.files <= 1) return true
  return input.tab === "review" && panelStripKind(input.panes) === "changes"
}
