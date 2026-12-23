// "Take the tour" in ⌘K: replays the quick tour, as Help › Take the tour does.
import { defineCommand } from "../registry/commands"

export default defineCommand({
  id: "walkthrough.open",
  title: "vxs.walkthrough.command",
  group: "vxs.frame.group.general",
  run: (ctx) => ctx.overlays.open("walkthrough", { source: "replay" }),
})
