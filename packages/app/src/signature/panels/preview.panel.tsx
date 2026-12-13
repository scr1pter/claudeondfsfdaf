// Browser: today's preview pane (B16: kept). The id stays `preview`.
import { definePanel } from "../registry/panels"
import { PanelSlot } from "../session/panel-slots"

export default definePanel({
  id: "preview",
  label: "vxs.panels.browser",
  glyph: "window",
  shortcut: "mod+alt+2",
  order: 20,
  canOpen: (ctx) => !!ctx.session,
  render: () => <PanelSlot id="preview" />,
})
