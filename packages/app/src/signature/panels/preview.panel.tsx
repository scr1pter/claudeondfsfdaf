// Browser: the page beside the chat (U20, screens/browser). The id stays `preview`, today's id for the pane. The icon set's window is a 16 box drawing, so the
// glyph is the boards' own (FRAME 4.6; Simulator 316).
import { panelKey } from "../registry/panel-key"
import { definePanel } from "../registry/panels"
import { BrowserPane } from "../screens/browser/browser-pane"

export default definePanel({
  id: "preview",
  label: "vxs.panels.browser",
  glyph: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
      <path d="M3.5 9.5h17" />
    </svg>
  ),
  shortcut: panelKey(2),
  order: 20,
  // Both rows of controls whole, with a tab that can be read and closed.
  least: 320,
  canOpen: (ctx) => !!ctx.session,
  render: (ctx) => <BrowserPane ctx={ctx} />,
})
