// The keys of the `override` commands. A shortcut the person recorded in Settings › Shortcuts wins over the default, and
// "none" means no shortcut, as in context/command.tsx.
import { commandKeymap, type CommandOption } from "@/context/command"

/** `own`: the person's shortcuts by command id. */
export function overrideKeymap(defaults: readonly CommandOption[], own: Readonly<Record<string, string>> = {}) {
  const keymap = commandKeymap(defaults.map((option) => ({ ...option, keybind: own[option.id] ?? option.keybind })))
  // A default gives way to any command the person gave those keys to, one of today's included.
  const taken = commandKeymap(Object.entries(own).map(([id, keybind]) => ({ id, title: id, keybind })))
  return new Map([...keymap].filter(([keys, option]) => own[option.id] !== undefined || !taken.has(keys)))
}
