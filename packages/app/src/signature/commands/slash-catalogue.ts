// The "/" menu's order, words and glyphs (Commands board; build/features/commands.md 2, "Every row"). Pure data: what a
// row does stays where its command is registered. A row shows only while its command is enabled or the engine lists it,
// so a row whose feature is not merged yet is simply absent and appears by itself later.
import type { VxsIconProps } from "@vectordevai/ui/signature/icon"
import type { VxsKey } from "../i18n"

export type IconName = VxsIconProps["name"]

export type SlashGroupID = "computer" | "plan" | "yours" | "session" | "more"

/**
 * What happens to words typed after the command: sent as the message (`prompt`), sent once a pane is open (`open`),
 * refused so nothing is lost (`stays`), or read by the engine or by today's submit (`engine`).
 */
export type SlashText = "prompt" | "open" | "stays" | "engine"

export type SlashEntry = {
  trigger: string
  /** Another name that does the same when typed. Never shown. */
  alias?: string
  /** A CommandOption id, or a command the engine lists by name. */
  source: { app: string } | { engine: string }
  group: SlashGroupID
  words?: VxsKey
  glyph?: IconName
  badge?: VxsKey
  /** The same command under its ⌘K id, so the list never offers it twice. */
  twin?: string
  /** The command whose shortcut stands at the right. */
  key?: string
  text: SlashText
}

export const slashGroupLabels: Record<SlashGroupID, VxsKey> = {
  computer: "vxs.commands.group.computer",
  plan: "vxs.commands.group.plan",
  yours: "vxs.commands.group.yours",
  session: "vxs.commands.group.session",
  more: "vxs.commands.group.more",
}

/** The descriptions packages/engine/src/command/index.ts gives its own commands. Any other text is the user's command. */
export const ENGINE_DESCRIPTIONS: Readonly<Record<string, string>> = {
  init: "guided AGENTS.md setup",
  review: "review changes [commit|branch|pr], defaults to uncommitted",
  vectorscope: "review changes with VectorScope [uncommitted|staged|branch <base>], defaults to uncommitted",
}

/** Commands today's app offers after "/" that the new shell leaves out. */
export const slashLeftOut: ReadonlySet<string> = new Set(["agent", "workspace"])

/** Commands only a shortcut has a use for: "/" is typed where "Focus input" goes. */
export const slashKeyboardOnly: ReadonlySet<string> = new Set(["input.focus"])

export const slashCatalogue: readonly SlashEntry[] = [
  {
    trigger: "computeragent",
    alias: "computer",
    source: { app: "vxs.computer" },
    group: "computer",
    words: "vxs.commands.computer.words",
    glyph: "hands",
    text: "prompt",
  },
  {
    trigger: "cloud",
    source: { app: "vxs.cloud" },
    group: "computer",
    words: "vxs.commands.cloud.words",
    glyph: "monitor",
    text: "prompt",
  },
  {
    trigger: "browser",
    source: { app: "vector.preview.open" },
    group: "computer",
    words: "vxs.commands.browser.words",
    glyph: "window",
    key: "panels.open.preview",
    text: "open",
  },
  {
    trigger: "plan",
    source: { app: "vxs.plan" },
    group: "plan",
    words: "vxs.commands.plan.words",
    glyph: "checklist",
    text: "prompt",
  },
  {
    trigger: "vectorscope",
    source: { engine: "vectorscope" },
    twin: "vxs.vectorscope",
    group: "plan",
    words: "vxs.commands.vectorscope.words",
    glyph: "vectorscope",
    badge: "vxs.composer.badge.custom",
    text: "engine",
  },
  {
    trigger: "review",
    source: { engine: "review" },
    group: "plan",
    words: "vxs.commands.review.words",
    glyph: "review",
    badge: "vxs.composer.badge.skill",
    text: "engine",
  },
  {
    trigger: "workflow",
    source: { app: "workflow.open" },
    group: "plan",
    words: "vxs.commands.workflow.words",
    glyph: "task",
    badge: "vxs.composer.badge.workflow",
    text: "engine",
  },
  session("compact", "session.compact", "vxs.commands.compact.words"),
  session("fork", "session.fork", "vxs.commands.fork.words"),
  session("share", "session.share", "vxs.commands.share.words"),
  session("undo", "session.undo", "vxs.commands.undo.words"),
  session("redo", "session.redo", "vxs.commands.redo.words"),
  session("new", "session.new"),
  session("context", "context.window.open", "vxs.commands.context.words"),
  session("terminal", "terminal.toggle"),
  session("mcp", "mcp.toggle", "vxs.commands.mcp.words"),
  session("plugins", "plugins.open", "vxs.commands.plugins.words"),
  session("codespace", "vector.codespace.open", "vxs.commands.codespace.words"),
  session("open", "file.open", "vxs.commands.open.words"),
  session("model", "model.choose", "vxs.commands.model.words"),
  {
    trigger: "init",
    source: { engine: "init" },
    group: "session",
    words: "vxs.commands.init.words",
    text: "engine",
  },
]

function session(trigger: string, app: string, words?: VxsKey): SlashEntry {
  return { trigger, source: { app }, group: "session", words, text: "stays" }
}

/** The glyph the palette draws beside a command, so ⌘K and "/" show the same mark. */
export function paletteGlyph(commandID: string): IconName | undefined {
  return slashCatalogue.find(
    (entry) => "app" in entry.source && (entry.source.app === commandID || entry.key === commandID),
  )?.glyph
}
