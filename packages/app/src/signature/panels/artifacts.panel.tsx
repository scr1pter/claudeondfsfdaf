// Artifacts: what Vector made that a person can look at (Artifacts board).
import { definePanel } from "../registry/panels"
import { ArtifactsPane } from "../screens/artifacts/artifacts-pane"

export default definePanel({
  id: "artifacts",
  label: "vxs.artifacts.title",
  glyph: "artifact",
  shortcut: "mod+alt+4",
  order: 40,
  canOpen: (ctx) => !!ctx.session,
  render: (ctx) => <ArtifactsPane ctx={ctx} />,
})
