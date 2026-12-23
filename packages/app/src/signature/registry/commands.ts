// Commands, one file per area in signature/commands/<area>.command.ts. The frame registers them all at once with
// command.register("vector-signature", ...): they show in the palette, the grouped "/" menu, Settings › Shortcuts.
import type { CommandOption } from "@/context/command"
import { collect, type VxsKey } from "./common"
import type { FrameContext } from "./context"

export type CommandSource = "palette" | "keybind" | "slash"

export type CommandDefinition = {
  id: string
  title: VxsKey
  /** The palette group and the Settings › Shortcuts section. */
  group: VxsKey
  /** Command keybind format: `mod+shift+e`, alternates separated by ",". */
  keybind?: string
  /** Shown in the grouped "/" menu when set. `name` defaults to the last part of the id. */
  slash?: { name?: string; group: VxsKey; hint: VxsKey }
  /** Default true. False keeps it out of the palette (it still runs by keybind, menu or "/"). */
  palette?: boolean
  /** Enabled only while this is true. */
  when?(ctx: FrameContext): boolean
  /** The Signature keybind beats a legacy command bound to the same keys while the shell is on (B12, D14). */
  override?: boolean
  /** With `override`: the id of today's command it stands in for, when the ids differ. That one's recorded shortcut counts. */
  replaces?: string
  run(ctx: FrameContext, source?: CommandSource): void
}

export function defineCommand(def: CommandDefinition): CommandDefinition {
  return def
}

/** `mod+shift+e` and `shift+mod+E` are the same keys. Alternates are normalised one by one. */
export function normalizeKeybind(keybind: string) {
  return keybind
    .split(",")
    .map((combo) => {
      const parts = combo.trim().toLowerCase().split("+").filter(Boolean)
      const key = parts.pop() ?? ""
      return [...[...new Set(parts)].sort(), key].join("+")
    })
    .filter((combo) => combo.length > 0)
}

/** Keys bound by more than one definition: [keys, ids]. A registry with clashes is a bug; the test checks for none. */
export function keybindClashes(defs: readonly CommandDefinition[]): [string, string[]][] {
  const owners = new Map<string, string[]>()
  for (const def of defs) {
    for (const combo of def.keybind ? normalizeKeybind(def.keybind) : [])
      owners.set(combo, [...(owners.get(combo) ?? []), def.id])
  }
  return [...owners].filter(([, ids]) => ids.length > 1)
}

export const slashName = (def: CommandDefinition) => def.slash?.name ?? def.id.split(".").pop() ?? def.id

/** The CommandOption list handed to command.register. */
export function toCommandOptions(defs: readonly CommandDefinition[], ctx: FrameContext): CommandOption[] {
  return defs.map((def) => ({
    id: def.id,
    title: ctx.t(def.title),
    category: ctx.t(def.group),
    keybind: def.keybind,
    slash: def.slash ? slashName(def) : undefined,
    hidden: def.palette === false,
    shell: true,
    disabled: def.when ? !def.when(ctx) : false,
    onSelect: (source) => def.run(ctx, source),
  }))
}

export type SlashGroup = { group: VxsKey; rows: { id: string; name: string; hint: VxsKey; title: VxsKey }[] }

/** The "/" menu rows of enabled commands, grouped in first-seen order. */
export function slashGroups(defs: readonly CommandDefinition[], ctx: FrameContext): SlashGroup[] {
  const groups = new Map<VxsKey, SlashGroup>()
  for (const def of defs) {
    if (!def.slash || (def.when && !def.when(ctx))) continue
    const group = groups.get(def.slash.group) ?? { group: def.slash.group, rows: [] }
    group.rows.push({ id: def.id, name: slashName(def), hint: def.slash.hint, title: def.title })
    groups.set(def.slash.group, group)
  }
  return [...groups.values()]
}

export type CommandRegistry = ReturnType<typeof createCommandRegistry>

export function createCommandRegistry(defs: readonly CommandDefinition[]) {
  const list = collect("command", defs)
  const clashes = keybindClashes(list)
  if (clashes.length)
    throw new Error(
      `command: keys bound twice: ${clashes.map(([keys, ids]) => `${keys} (${ids.join(", ")})`).join("; ")}`,
    )
  return {
    list: () => list,
    get: (id: string) => list.find((def) => def.id === id),
    options: (ctx: FrameContext) => toCommandOptions(list, ctx),
    slash: (ctx: FrameContext) => slashGroups(list, ctx),
    /** Definitions whose keybind beats a legacy one (see `override`). */
    overrides: () => list.filter((def) => def.override && def.keybind),
  }
}
