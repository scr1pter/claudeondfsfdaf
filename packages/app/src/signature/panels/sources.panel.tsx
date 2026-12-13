// Sources: deep research's sources, offered only once the session has a research run (B16).
import { definePanel } from "../registry/panels"
import { PanelSlot, panelFacts } from "../session/panel-slots"

export default definePanel({
  id: "sources",
  label: "vxs.panels.sources",
  glyph: "globe",
  order: 90,
  canOpen: (ctx) => !!ctx.session && panelFacts.research,
  render: () => <PanelSlot id="sources" />,
})
