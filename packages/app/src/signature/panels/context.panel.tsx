// Context: today's context tab, opened from the ring in row 2 and from the Panels menu (no shortcut on the boards).
// The icon set has no ring-with-arc glyph (the boards draw it on a 14 px view box), so the menu row takes the plain
// ring; the strip draws the boards' glyph itself.
import { definePanel } from "../registry/panels"
import { PanelSlot } from "../session/panel-slots"

export default definePanel({
  id: "context",
  label: "vxs.panels.context",
  glyph: "home-button",
  order: 80,
  canOpen: (ctx) => !!ctx.session,
  render: () => <PanelSlot id="context" />,
})
