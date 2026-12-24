// Artifacts: what Vector made that a person can look at (Artifacts board).
import { panelKey } from "../registry/panel-key"
import { definePanel } from "../registry/panels"
import { ArtifactsPane } from "../screens/artifacts/artifacts-pane"
import { heldArtifacts, holdArtifacts } from "../screens/artifacts/use-artifacts"

export default definePanel({
  id: "artifacts",
  label: "vxs.artifacts.title",
  glyph: "artifact",
  shortcut: panelKey(4),
  order: 40,
  hold: holdArtifacts,
  badge: (ctx) => {
    const count = heldArtifacts()?.count() ?? 0
    const part = heldArtifacts()?.access() === "owner" ? "badge" : "badge.session"
    if (count === 0) return undefined
    return {
      text: String(count),
      label: ctx.t(count === 1 ? `vxs.artifacts.${part}.one` : `vxs.artifacts.${part}.other`, { count }),
    }
  },
  canOpen: (ctx) => !!ctx.session,
  render: (ctx) => <ArtifactsPane ctx={ctx} />,
})
