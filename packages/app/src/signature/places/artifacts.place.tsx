// Artifacts, full screen: everything a project's sessions made, from the sidebar's fourth row (PLAN.md, "Decided").
import { definePlace } from "../registry/places"
import { ArtifactsPlace } from "../screens/artifacts/artifacts-place"

export default definePlace({
  id: "artifacts",
  title: "vxs.artifacts.title",
  glyph: "artifact",
  component: ArtifactsPlace,
  sidebarSelect: "verb",
  // The screen draws its own, with Close.
  header: "none",
})
