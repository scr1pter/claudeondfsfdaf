// The search palette's rows (Search board; Commands board, state=palette): what a query finds in the commands, the
// sessions, the artifacts and Settings, and in which order. Pure. The commands are the rows of the "/" menu
// (commands/slash-model.ts), so ⌘K finds every command "/" finds.
import type { CommandOption } from "@/context/command"
import { paletteGlyph, slashCatalogue, slashKeyboardOnly, type IconName } from "../../commands/slash-catalogue"
import { hasWord, matchSlash, type SlashRow } from "../../commands/slash-model"
import type { PaletteArtifact } from "../../data/artifacts"
import type { VxsKey } from "../../i18n"
import { searchable, searchWords, type SettingsPageDefinition } from "../../registry/settings-pages"
import { settingsCatalogue, settingsRest, settingsRow, type SettingsRow } from "../../settings/search-index"
import type { RowState } from "../../sidebar/tree/model"

/** What the empty palette offers, in the board's order. */
export const COMMON_COMMANDS = [
  "session.new",
  "workspace.new",
  "session.previous",
  "session.next",
  "terminal.toggle",
  "review.toggle",
] as const

export const RECENT_FILES = 5
/** More rows than anyone reads would only slow the list down. */
export const MOST_ROWS = 50

export type CommandRow = {
  kind: "command"
  id: string
  title: string
  detail?: string
  glyph?: IconName
  /** The command whose shortcut stands at the right. */
  key?: string
  /** A command the engine runs: picking it writes `/<trigger> ` in the message box. */
  trigger?: string
  slash?: SlashRow
  option?: CommandOption
}
export type FileRow = { kind: "file"; id: string; title: string; directory: string; path: string }
export type SessionRow = {
  kind: "session"
  id: string
  title: string
  project: string
  state: RowState
  updated: number
  cloud: boolean
  href?: string
  /** In place of an address, for an item of Live that has none. */
  open?: () => void
}
export type ArtifactRow = { kind: "artifact"; id: string; title: string; artifact: PaletteArtifact }
export type SettingRow = {
  kind: "setting"
  id: string
  title: string
  crumb: string
  glyph: SettingsRow["glyph"]
  /** What follows /place/settings/. */
  rest: string
}
export type PaletteRow = CommandRow | FileRow | SessionRow | ArtifactRow | SettingRow

/**
 * Every command of ⌘K, under its ⌘K title: the "/" rows and what "/" leaves out because it is typed there. Search
 * itself is not in its own list.
 */
export function commandRows(slash: readonly SlashRow[], options: readonly CommandOption[]): CommandRow[] {
  const byID = new Map(options.map((option) => [option.id, option]))
  const rows = slash.flatMap((row): CommandRow[] => {
    if (row.id === "file.open") return []
    const entry = slashCatalogue.find((item) => item.trigger === row.trigger && row.trigger !== "")
    // "/vectorscope" is a command of the engine, and has a ⌘K name of its own.
    const option = byID.get(row.type === "custom" ? (entry?.twin ?? "") : row.id)
    if (row.type === "custom" && !(row.group === "plan" && option))
      return [
        {
          kind: "command",
          id: row.id,
          title: `/${row.trigger}`,
          detail: row.description,
          glyph: row.glyph,
          trigger: row.trigger,
          slash: row,
        },
      ]
    if (!option) return []
    return [
      {
        kind: "command",
        id: option.id,
        title: option.title,
        // A catalogue row's title says it all, as on the board, unless something stands in its way.
        detail: row.note ?? (row.glyph ? undefined : option.description),
        glyph: row.glyph ?? paletteGlyph(option.id),
        key: row.key ?? option.id,
        slash: row,
        option,
      },
    ]
  })
  const typed = options
    .filter((option) => slashKeyboardOnly.has(option.id))
    .map((option): CommandRow => ({ kind: "command", id: option.id, title: option.title, key: option.id, option }))
  return [...rows, ...typed]
}

const starts = (text: string, query: string) => text.toLowerCase().startsWith(query)

/** 0 the title, 1 its start, 2 inside it, 3 a word about it. */
function rankCommand(row: CommandRow, query: string, computer: string) {
  const title = row.title.toLowerCase()
  if (title === query) return 0
  if (title.startsWith(query)) return 1
  const slash = row.slash && matchSlash(row.slash, query)
  if (slash === 0) return 0
  if (title.includes(query)) return 2
  if (slash !== undefined) return slash
  const words = [row.option?.description, row.option?.category, row.slash?.description]
  if (words.some((text) => hasWord(text, query))) return 3
  // "use" finds what "Use a computer" holds.
  return row.slash?.group === "computer" && hasWord(computer, query) ? 3 : undefined
}

const ranked = <T>(rows: readonly T[], rank: (row: T) => number | undefined) =>
  rows
    .flatMap((row) => {
      const value = rank(row)
      return value === undefined ? [] : [{ row, value }]
    })
    .sort((a, b) => a.value - b.value)
    .map((item) => item.row)

/** `computer` is the heading "Use a computer" of the "/" menu. */
export function findCommands(rows: readonly CommandRow[], query: string, computer: string): CommandRow[] {
  const text = query.trim().toLowerCase()
  if (text) return ranked(rows, (row) => rankCommand(row, text, computer))
  return COMMON_COMMANDS.flatMap((id) => rows.find((row) => row.id === id) ?? [])
}

export function fileRow(path: string): FileRow {
  const at = path.replace(/[\\/]+$/, "").search(/[^\\/]*$/)
  return { kind: "file", id: `file:${path}`, title: path.slice(at), directory: path.slice(0, at), path }
}

/** Sessions whose title or repository has the text: a title first, then the newest. */
export function findSessions(rows: readonly SessionRow[], query: string): SessionRow[] {
  const text = query.trim().toLowerCase()
  if (!text) return []
  return ranked(
    rows.toSorted((a, b) => b.updated - a.updated),
    (row) => (row.title.toLowerCase().includes(text) ? 0 : row.project.toLowerCase().includes(text) ? 1 : undefined),
  ).slice(0, MOST_ROWS)
}

export function findArtifacts(items: readonly PaletteArtifact[], query: string): ArtifactRow[] {
  const text = query.trim().toLowerCase()
  if (!text) return []
  return items
    .filter((item) => `${item.title}\n${item.session}`.toLowerCase().includes(text))
    .slice(0, MOST_ROWS)
    .map((item) => ({ kind: "artifact", id: `artifact:${item.id}`, title: item.title, artifact: item }))
}

/** Settings pages by name or subject, then the sections and rows inside them, each with the way to it. */
export function findSettings(
  rows: readonly SettingsRow[],
  pages: readonly SettingsPageDefinition[],
  query: string,
  t: (key: VxsKey) => string,
): SettingRow[] {
  const text = query.trim().toLowerCase()
  const words = searchWords(text)
  if (!words.length) return []
  const root = t("vxs.settings.title")
  const found = ranked(rows, (row) => {
    const label = t(row.label)
    if (starts(label, text)) return 0
    if (label.toLowerCase().includes(text)) return 1
    const about = `${label} ${settingsCatalogue.find((entry) => entry.id === row.id)?.keywords ?? ""}`
    return words.every((word) => hasWord(about, word)) ? 2 : undefined
  }).map(
    (row): SettingRow => ({
      kind: "setting",
      id: `setting:${row.id}`,
      title: t(row.label),
      crumb: `${root} › ${t(row.group)}`,
      glyph: row.glyph,
      rest: settingsRest(row.id),
    }),
  )
  const sections = pages.flatMap((page) => {
    // A page inside another one (Vectorscope, Playbooks) has no row of its own.
    if (!rows.some((item) => item.id === settingsRow(page.id, rows))) return []
    return (
      searchable(page)
        // A section named as its page is that page, which may be listed already.
        .filter(
          (entry) =>
            entry.row || t(entry.section) !== t(page.label) || !found.some((item) => item.id === `setting:${page.id}`),
        )
        .filter((entry) =>
          words.every((word) => [t(entry.row ?? entry.section), ...entry.keywords].some((item) => hasWord(item, word))),
        )
        .map(
          (entry): SettingRow => ({
            kind: "setting",
            id: `setting:${page.id}:${entry.row ?? entry.section}`,
            title: t(entry.row ?? entry.section),
            crumb: [root, t(page.label), ...(entry.row ? [t(entry.section)] : [])].join(" › "),
            glyph: page.glyph,
            rest: settingsRest(page.id, entry.section),
          }),
        )
    )
  })
  // What has the words in its name comes before what only a keyword found (Search board).
  return ranked([...found, ...sections], (row) => (row.title.toLowerCase().includes(text) ? 0 : 1))
}

/** The title cut where the query stands in it, for the heavier weight. */
export function titleParts(title: string, query: string): { text: string; match: boolean }[] {
  const text = query.trim().toLowerCase()
  const at = text ? title.toLowerCase().indexOf(text) : -1
  if (at < 0) return [{ text: title, match: false }]
  return [
    { text: title.slice(0, at), match: false },
    { text: title.slice(at, at + text.length), match: true },
    { text: title.slice(at + text.length), match: false },
  ].filter((part) => part.text)
}

/** The next rows, with each one that says the same as before kept as the same object. */
export function keepRows(before: readonly PaletteRow[], next: readonly PaletteRow[]): PaletteRow[] {
  const known = new Map(before.map((row) => [row.id, row]))
  return next.map((row) => {
    const old = known.get(row.id)
    const same = old && Object.entries(row).every(([key, value]) => Reflect.get(old, key) === value)
    return same ? old : row
  })
}
