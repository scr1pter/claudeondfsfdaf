// The keys of the `override` commands. A shortcut the person recorded in Settings › Shortcuts wins over the default, and
// "none" means no shortcut, as in context/command.tsx.
import { commandKeymap, type CommandOption } from "@/context/command"

/** `replaces`: today's command that this one stands in for; what the person recorded for that one counts here too. */
export type OverrideOption = CommandOption & { replaces?: string }

/** `own`: the person's shortcuts by command id. */
export function overrideKeymap(defaults: readonly OverrideOption[], own: Readonly<Record<string, string>> = {}) {
  const taken = commandKeymap(Object.entries(own).map(([id, keybind]) => ({ id, title: id, keybind })))
  // Keys the person gave to any command, one of today's included, are no default's any more. Left out here, before
  // the map is made, because the map keeps the first command of each key.
  const free = (combo: string) =>
    [...commandKeymap([{ id: "default", title: "", keybind: combo }]).keys()].every((keys) => !taken.has(keys))
  return commandKeymap(
    defaults.map((option) => ({
      ...option,
      keybind:
        own[option.id] ??
        (option.replaces ? own[option.replaces] : undefined) ??
        option.keybind?.split(",").filter(free).join(","),
    })),
  )
}
