// Frame commands (U07): the sidebar toggle, new session, previous and next session and project, Agent | Editor and
// Live (⌘⇧E and ⌘⇧L go to the redesign, B12 and D14), and the dev toggle for the flag.
import { handFocus, SIDEBAR_TOGGLE } from "../frame/hand-focus"
import { defineCommand } from "../registry/commands"

const general = "vxs.frame.group.general" as const
const navigation = "vxs.frame.group.navigation" as const

export default [
  defineCommand({
    id: "sidebar.toggle",
    title: "vxs.frame.command.sidebarToggle",
    group: navigation,
    keybind: "mod+b",
    override: true,
    run: (ctx) => handFocus(ctx.sidebar.toggle, SIDEBAR_TOGGLE),
  }),
  defineCommand({
    id: "session.new",
    title: "vxs.frame.command.sessionNew",
    group: general,
    keybind: "mod+n",
    override: true,
    run: (ctx) => ctx.bridge.open.newSession(),
  }),
  defineCommand({
    id: "session.previous",
    title: "vxs.frame.command.sessionPrevious",
    group: navigation,
    keybind: "alt+arrowup",
    run: (ctx) => ctx.cycle("session", -1),
  }),
  defineCommand({
    id: "session.next",
    title: "vxs.frame.command.sessionNext",
    group: navigation,
    keybind: "alt+arrowdown",
    run: (ctx) => ctx.cycle("session", 1),
  }),
  defineCommand({
    id: "project.previous",
    title: "vxs.frame.command.projectPrevious",
    group: navigation,
    keybind: "alt+shift+arrowup",
    run: (ctx) => ctx.cycle("project", -1),
  }),
  defineCommand({
    id: "project.next",
    title: "vxs.frame.command.projectNext",
    group: navigation,
    keybind: "alt+shift+arrowdown",
    run: (ctx) => ctx.cycle("project", 1),
  }),
  defineCommand({
    id: "workspace.mode.toggle",
    title: "vxs.frame.command.agentEditor",
    group: navigation,
    keybind: "mod+shift+e",
    override: true,
    run: (ctx) => (ctx.bridge.workspaceMode() === "agent" ? ctx.bridge.open.codeEditor() : ctx.bridge.open.agentMode()),
  }),
  defineCommand({
    id: "live.open",
    title: "vxs.frame.command.live",
    group: navigation,
    keybind: "mod+shift+l",
    override: true,
    run: (ctx) => ctx.requestLive(),
  }),
  defineCommand({
    id: "vector.signature.toggle",
    title: "vxs.frame.command.signatureToggle",
    group: "vxs.frame.group.developer",
    when: (ctx) => ctx.platform.channel !== "prod",
    run: (ctx) => ctx.signature.set(!ctx.signature.on()),
  }),
]
