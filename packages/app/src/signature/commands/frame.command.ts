// Frame commands (U07): the sidebar toggle, new session, previous and next session and project, Agent | Editor and
// Live (⌘⇧E and ⌘⇧L go to the redesign, B12 and D14), and the dev toggle for the flag.
import { createSignal } from "solid-js"
import { handFocus, SIDEBAR_TOGGLE } from "../frame/hand-focus"
import { windowCovered } from "../frame/window-cover"
import { defineCommand } from "../registry/commands"

const general = "vxs.frame.group.general" as const
const navigation = "vxs.frame.group.navigation" as const

const FIELD =
  'textarea, input:not([type="checkbox"], [type="radio"], [type="range"]), [contenteditable]:not([contenteditable="false"]), [role="textbox"]'

/** ⌥↑ or ⌥↓, with ⇧ or without, pressed in a field that holds text or in the terminal, whose shell reads them. */
function paragraphKey(event: KeyboardEvent) {
  if (!event.altKey || event.ctrlKey || event.metaKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return false
  if (!(event.target instanceof Element)) return false
  if (event.target.closest('[data-component="terminal"]')) return true
  const field = event.target.closest(FIELD)
  if (!field) return false
  // The code editor moves lines with them, and its text is not in its field.
  if (field.closest(".monaco-editor")) return true
  // The empty message box holds a zero-width space.
  return ("value" in field ? String(field.value) : (field.textContent ?? "")).replace(/\u200B/g, "") !== ""
}

// In a text these keys move the caret and select by paragraph, and a shell has its own use for them, so there the four
// commands bound to them stand aside.
// The window hears a key first, and the command list is only read after that. They beat today's commands on the same
// keys: while a repository's address becomes a draft, today's layout is there for a moment and would answer.
const [paragraph, setParagraph] = createSignal(false)
if (typeof window !== "undefined") {
  window.addEventListener("keydown", (event) => setParagraph(paragraphKey(event)), true)
  window.addEventListener("keyup", () => setParagraph(false), true)
}
const when = () => !paragraph()

export default [
  defineCommand({
    id: "sidebar.toggle",
    title: "vxs.frame.command.sidebarToggle",
    group: navigation,
    keybind: "mod+b",
    override: true,
    when: () => !windowCovered(),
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
    override: true,
    when,
    run: (ctx) => ctx.cycle("session", -1),
  }),
  defineCommand({
    id: "session.next",
    title: "vxs.frame.command.sessionNext",
    group: navigation,
    keybind: "alt+arrowdown",
    override: true,
    when,
    run: (ctx) => ctx.cycle("session", 1),
  }),
  defineCommand({
    id: "project.previous",
    title: "vxs.frame.command.projectPrevious",
    group: navigation,
    keybind: "alt+shift+arrowup",
    override: true,
    when,
    run: (ctx) => ctx.cycle("project", -1),
  }),
  defineCommand({
    id: "project.next",
    title: "vxs.frame.command.projectNext",
    group: navigation,
    keybind: "alt+shift+arrowdown",
    override: true,
    when,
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
    run: (ctx) => {
      // The full sidebar, the rail and the header's pill answer. A hidden sidebar over a page without that header
      // has none of them. Settings, which takes the whole window, has the pill in its own first row.
      if (ctx.sidebar.mode() === "hidden" && !windowCovered() && !document.querySelector("[data-vxs-header]"))
        ctx.sidebar.setMode("expanded")
      // Nothing is live, so there is no pill: the hidden sidebar must not open its own.
      if (windowCovered() && !document.querySelector('[data-vxs-part="live-pill"]')) return
      ctx.requestLive()
    },
  }),
  defineCommand({
    id: "vector.signature.toggle",
    title: "vxs.frame.command.signatureToggle",
    group: "vxs.frame.group.developer",
    when: (ctx) => ctx.platform.channel !== "prod",
    run: (ctx) => ctx.signature.set(!ctx.signature.on()),
  }),
]
