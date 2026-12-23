// The keys of the `override` commands. A shortcut the person recorded in Settings › Shortcuts wins over the default, and
// "none" means no shortcut, as in context/command.tsx.
import { commandKeymap, type CommandOption } from "@/context/command"

/** `replaces`: today's command that this one stands in for; what the person recorded for that one counts here too. */
export type OverrideOption = CommandOption & { replaces?: string }

/**
 * `own`: the person's shortcuts by command id. They go first by the same rule as every other command's (`first` in
 * commandKeymap). A key they gave to one of today's commands is in no default's hands any more: it is left out here, and
 * the keydown goes on to that command.
 */
export function overrideKeymap(defaults: readonly OverrideOption[], own: Readonly<Record<string, string>> = {}) {
  const recorded = (option: OverrideOption) => own[option.id] ?? (option.replaces ? own[option.replaces] : undefined)
  const todays = new Set<CommandOption>(Object.entries(own).map(([id, keybind]) => ({ id, title: id, keybind })))
  const keymap = commandKeymap(
    [...defaults.map((option) => ({ ...option, keybind: recorded(option) ?? option.keybind })), ...todays],
    (option) => todays.has(option) || recorded(option) !== undefined,
  )
  return new Map([...keymap].filter(([, option]) => !todays.has(option)))
}
