// Back and Forward by keyboard (⌘[ and ⌘]) go through the sidebar's history follower, so its buttons stay in step
// with the titlebar's own history (sidebar/top/history.ts). Kept out of the palette: the titlebar lists them there.
import { defineCommand } from "../registry/commands"
import { historyBack, historyForward } from "../sidebar/top/history"

export default [
  defineCommand({
    id: "vxs.history.back",
    title: "vxs.frame.back",
    group: "vxs.frame.group.navigation",
    keybind: "mod+[",
    override: true,
    replaces: "common.goBack",
    palette: false,
    run: (ctx) => historyBack(ctx.trigger),
  }),
  defineCommand({
    id: "vxs.history.forward",
    title: "vxs.frame.forward",
    group: "vxs.frame.group.navigation",
    keybind: "mod+]",
    override: true,
    replaces: "common.goForward",
    palette: false,
    run: (ctx) => historyForward(ctx.trigger),
  }),
]
