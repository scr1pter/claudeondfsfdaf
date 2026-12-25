// "Take the tour" in ⌘K: replays the quick tour, as Help › Take the tour does. The Editor covers the places it shows.
import { defineCommand } from "../registry/commands"

export default defineCommand({
  id: "walkthrough.open",
  title: "vxs.walkthrough.command",
  group: "vxs.frame.group.general",
  when: (ctx) => ctx.bridge.workspaceMode() === "agent",
  run: (ctx) => ctx.bridge.open.tour(),
})
