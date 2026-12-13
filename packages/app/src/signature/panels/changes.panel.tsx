// Changes: today's review panel, kept (BLEND 5). The id stays `review`, the tab today's sessions persist.
import { definePanel } from "../registry/panels"
import { PanelSlot, panelFacts } from "../session/panel-slots"

export default definePanel({
  id: "review",
  label: "vxs.panels.changes",
  glyph: "review",
  shortcut: "mod+shift+r",
  order: 10,
  canOpen: (ctx) => !!ctx.session && panelFacts.review,
  render: () => <PanelSlot id="review" />,
})
