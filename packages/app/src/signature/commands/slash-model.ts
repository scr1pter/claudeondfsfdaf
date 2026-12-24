// The rows of the grouped "/" menu, their order while typing, and what a typed command does when it is sent
// (build/features/commands.md 4). Pure: the composer passes in the enabled commands and the engine's list.
import type { SlashCommand } from "@/components/prompt-input/slash-popover"
import type { CommandOption } from "@/context/command"
import type { Prompt } from "@/context/prompt"
import { Hands } from "@vectordevai/schema/hands"
import type { VxsKey } from "../i18n"
import {
  ENGINE_DESCRIPTIONS,
  slashKeyboardOnly,
  slashLeftOut,
  type IconName,
  type SlashEntry,
  type SlashGroupID,
  type SlashText,
} from "./slash-catalogue"

export type SlashNote = { text: string; blocked: boolean }

export type SlashRow = SlashCommand & {
  /** Another name that does the same when typed. */
  alias?: string
  /** Words that find a row of "More commands", beside its title. */
  keywords?: string
  group: SlashGroupID
  glyph?: IconName
  badge?: string
  /** A short state at the right: "Off — set it up". */
  note?: string
  /** Picking the row only says why it cannot run. */
  blocked?: boolean
  /** The command whose shortcut stands at the right. */
  key?: string
  text: SlashText
}

type EngineCommand = { name: string; description?: string; source?: "command" | "mcp" | "skill" }

const GROUPS: readonly SlashGroupID[] = ["computer", "plan", "yours", "session", "more"]

/** Vector's own `/init`, `/review` or `/vectorscope`, not a user's command that took the name. */
export const isVectors = (command: EngineCommand) => ENGINE_DESCRIPTIONS[command.name] === command.description

/** Words from a user's command, a skill or an MCP server: plain text, one line, 200 characters at most. */
const plain = (words: string | undefined) =>
  words
    ?.replace(/[\s\p{C}]+/gu, " ")
    .trim()
    .slice(0, 200) || undefined

export function slashRows(input: {
  entries: readonly SlashEntry[]
  /** Enabled commands only. */
  options: readonly CommandOption[]
  engine: readonly EngineCommand[]
  notes: Readonly<Record<string, SlashNote | undefined>>
  t(key: VxsKey): string
}): SlashRow[] {
  const listed = new Map(input.engine.map((command) => [command.name, command]))
  const options = new Map(input.options.map((option) => [option.id, option]))

  const own = input.entries.flatMap((entry): SlashRow[] => {
    // A user's command with the row's name leaves it the other name, if that one is free.
    const alias = entry.alias && listed.has(entry.trigger) && !listed.has(entry.alias) ? entry.alias : undefined
    const trigger = alias ?? entry.trigger
    const command = listed.get(trigger)
    const shared = {
      trigger,
      alias: alias ? undefined : entry.alias,
      description: entry.words && input.t(entry.words),
      group: entry.group,
      glyph: entry.glyph,
      badge: entry.badge && input.t(entry.badge),
      note: input.notes[entry.trigger]?.text,
      blocked: input.notes[entry.trigger]?.blocked,
      key: entry.key,
      text: entry.text,
    }
    if ("engine" in entry.source) {
      if (!command || !isVectors(command)) return []
      return [{ ...shared, id: `custom.${command.name}`, title: command.name, type: "custom", source: command.source }]
    }
    // The engine's name wins, as it does when the message is sent.
    const option = options.get(entry.source.app)
    if (!option || command) return []
    return [{ ...shared, id: option.id, title: option.title, type: "builtin" }]
  })

  const claimed = new Set(own.filter((row) => row.type === "custom").map((row) => row.trigger))
  const yours = input.engine
    .filter((command) => !claimed.has(command.name))
    .map(
      (command): SlashRow => ({
        id: `custom.${command.name}`,
        trigger: command.name,
        title: command.name,
        description: plain(command.description),
        type: "custom",
        source: command.source,
        group: "yours",
        badge: input.t(
          command.source === "skill"
            ? "vxs.composer.badge.skill"
            : command.source === "mcp"
              ? "vxs.composer.badge.mcp"
              : "vxs.composer.badge.custom",
        ),
        text: "engine",
      }),
    )

  // A command registered elsewhere with a "/" name still shows, after the ones the catalogue orders.
  const known = new Set(input.entries.flatMap((entry) => ("app" in entry.source ? [entry.source.app] : [])))
  const triggers = new Set([...input.entries.map((entry) => entry.trigger), ...listed.keys(), ...slashLeftOut])
  const others = input.options.flatMap((option): SlashRow[] => {
    if (!option.slash || known.has(option.id) || option.id.startsWith("suggested.") || triggers.has(option.slash))
      return []
    return [
      {
        id: option.id,
        trigger: option.slash,
        title: option.title,
        description: option.description,
        type: "builtin",
        group: "session",
        text: "stays",
      },
    ]
  })

  // Everything else ⌘K lists, by its title: found only by typing (rankSlash), and never a second time.
  const listedIDs = new Set([
    ...slashKeyboardOnly,
    ...[...own, ...others].map((row) => row.id),
    ...input.entries.flatMap((entry) => (entry.twin && claimed.has(entry.trigger) ? [entry.twin] : [])),
  ])
  const titles = new Set([...own, ...others].filter((row) => row.type === "builtin").map((row) => row.title))
  const more = input.options.flatMap((option): SlashRow[] => {
    if (option.hidden || option.id.startsWith("suggested.") || listedIDs.has(option.id) || titles.has(option.title))
      return []
    titles.add(option.title)
    return [
      {
        id: option.id,
        trigger: "",
        title: option.title,
        description: option.description,
        keywords: option.category,
        type: "builtin",
        group: "more",
        key: option.id,
        text: "stays",
      },
    ]
  })

  const rows = [...own, ...yours, ...others, ...more]
  return GROUPS.flatMap((group) => rows.filter((row) => row.group === group))
}

export const hasWord = (text: string | undefined, query: string) =>
  text
    ?.toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .some((word) => word.startsWith(query)) === true

/** How well a row matches: 0 its name, 1 the start of it, 2 inside it, 3 a word of its description. */
export function matchSlash(row: SlashRow, query: string) {
  if (row.group === "more") {
    if (row.title.toLowerCase().startsWith(query)) return 1
    if (hasWord(row.title, query)) return 2
    return hasWord(row.description, query) || hasWord(row.keywords, query) ? 3 : undefined
  }
  const trigger = row.trigger.toLowerCase()
  if (trigger === query) return 0
  if (trigger.startsWith(query)) return 1
  if (trigger.includes(query)) return 2
  if (row.id === "vxs.computer" && Hands.MENTION_KEYWORDS.some((word) => word.toLowerCase().startsWith(query))) return 3
  if (hasWord(row.description, query)) return 3
  return undefined
}

/**
 * The rows for what is typed after "/". Rows stay under their heading, the best match first. The headings keep their
 * order too, except that one with a closer match goes ahead: Enter takes the first row, so "/open" has to be `/open`
 * and not a row above it whose description says "Open". "More commands" always comes last, and only once something is
 * typed.
 */
export function rankSlash(rows: readonly SlashRow[], query: string): SlashRow[] {
  const typed = query.trim().toLowerCase()
  if (!typed) return rows.filter((row) => row.group !== "more")
  const matches = rows.flatMap((row) => {
    const rank = matchSlash(row, typed)
    return rank === undefined ? [] : [{ row, rank }]
  })
  return GROUPS.map((group) => matches.filter((item) => item.row.group === group).sort((a, b) => a.rank - b.rank))
    .filter((group) => group.length > 0)
    .sort((a, b) => Number(a[0].row.group === "more") - Number(b[0].row.group === "more") || a[0].rank - b[0].rank)
    .flatMap((group) => group.map((item) => item.row))
}

export type SlashSend =
  /** Send as today. */
  | { kind: "pass" }
  | { kind: "run"; row: SlashRow; text: string }
  /** Send nothing and keep the draft. */
  | { kind: "stays"; trigger: string; why: "text" | "absent" }

/** What sending `text` does. Only a command of Vector's own is taken; anything else is sent as it was typed. */
export function slashSend(input: {
  text: string
  mode: "normal" | "shell"
  rows: readonly SlashRow[]
  entries: readonly SlashEntry[]
}): SlashSend {
  const typed = input.mode === "normal" ? input.text.trim().match(/^\/(\S+)(?:\s+([\s\S]+))?$/) : null
  if (!typed) return { kind: "pass" }
  const trigger = typed[1]
  const text = typed[2] ?? ""
  // As it was typed first: a command of the person's own may differ from Vector's by a capital letter alone.
  const lower = trigger.toLowerCase()
  const row =
    input.rows.find((item) => item.trigger === trigger) ??
    input.rows.find((item) => item.alias === trigger) ??
    input.rows.find((item) => item.trigger === lower || item.alias === lower)
  if (row?.text === "engine") return { kind: "pass" }
  // The rows of "More commands" have titles of several words, which people type as they read them. A name, and words a
  // command takes, go first.
  const title = input.text.trim().slice(1).toLowerCase()
  const named = input.rows.find((item) => item.group === "more" && item.title.toLowerCase() === title)
  if (named && (!row || (row.text === "stays" && text))) return { kind: "run", row: named, text: "" }
  if (!row) {
    const entry = input.entries.find((item) => item.trigger === lower || item.alias === lower)
    return entry ? { kind: "stays", trigger: entry.trigger, why: "absent" } : { kind: "pass" }
  }
  if (row.text === "stays" && text)
    return { kind: "stays", trigger: row.alias === lower ? lower : row.trigger, why: "text" }
  return { kind: "run", row, text }
}

/**
 * The draft with a new start: the typed "/command" taken off (`strip`) and `lead` put before what is left. Mentions and
 * attachments stay, and every part's place is counted again.
 */
export function releadPrompt(prompt: Prompt, input: { strip?: boolean; lead?: "hands" | `/${string} ` }): Prompt {
  const rest = prompt.flatMap((part, index): Prompt => {
    if (part.type !== "text" || index > 0 || !input.strip) return [part]
    return [{ ...part, content: part.content.replace(/^\s*\/\S*\s*/, "") }]
  })
  // One pill is enough: a draft that already names Hands keeps its own.
  const hands = input.lead === "hands" && !rest.some((part) => part.type === "computer" && !part.app)
  const text = rest.map((part) => ("content" in part ? part.content : "")).join("")
  const lead: Prompt = hands
    ? [
        { type: "computer", content: `@${Hands.MENTION}`, start: 0, end: 0 },
        { type: "text", content: /^\s/.test(text) ? "" : " ", start: 0, end: 0 },
      ]
    : input.lead && input.lead !== "hands"
      ? [{ type: "text", content: input.lead, start: 0, end: 0 }]
      : []
  const images = rest.filter((part) => part.type === "image")
  const joined = [...lead, ...rest].reduce<Exclude<Prompt[number], { type: "image" }>[]>((parts, part) => {
    if (part.type === "image" || (part.type === "text" && !part.content)) return parts
    const last = parts.at(-1)
    const start = last?.end ?? 0
    if (last?.type === "text" && part.type === "text")
      return [
        ...parts.slice(0, -1),
        { ...last, content: last.content + part.content, end: start + part.content.length },
      ]
    return [...parts, { ...part, start, end: start + part.content.length }]
  }, [])
  return [...(joined.length ? joined : [{ type: "text" as const, content: "", start: 0, end: 0 }]), ...images]
}
