// Open repository (⌘O, and File › Open Repository…) and New workspace (⇧⌘W). The layouts that register them today do not
// run behind the Signature shell, so without these the menu item and the keys do nothing.
import { defineCommand } from "../registry/commands"

const general = "vxs.frame.group.general" as const

export default [
  defineCommand({
    id: "project.open",
    title: "vxs.frame.command.repositoryOpen",
    group: general,
    keybind: "mod+o",
    override: true,
    run: (ctx) => ctx.bridge.open.folder(),
  }),
  defineCommand({
    id: "workspace.new",
    title: "vxs.frame.command.workspaceNew",
    group: general,
    keybind: "mod+shift+w",
    override: true,
    run: (ctx) => ctx.bridge.open.launcher(),
  }),
]
