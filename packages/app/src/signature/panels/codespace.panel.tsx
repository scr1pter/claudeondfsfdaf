// Code editor: today's Codespace, which takes the whole stage. It opens from the sidebar's Agent | Editor switch,
// `/codespace` and the "Watch" toast, so the Panels menu does not list it (the boards' menu has no editor row).
import { definePanel } from "../registry/panels"
import { PanelSlot } from "../session/panel-slots"

export default definePanel({
  id: "codespace",
  label: "vxs.panels.editor",
  glyph: "mode-editor",
  order: 100,
  canOpen: () => false,
  render: () => <PanelSlot id="codespace" />,
})
