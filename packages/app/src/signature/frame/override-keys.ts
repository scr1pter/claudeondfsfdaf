// The keys of the `override` commands. A shortcut the person recorded in Settings › Shortcuts wins over the default, and
// "none" means no shortcut, as in context/command.tsx.
import { commandKeymap, type CommandOption } from "@/context/command"

/** `replaces`: today's command that this one stands in for; what the person recorded for that one counts here too. */
export type OverrideOption = CommandOption & { replaces?: string }

/** What the person recorded for this command, or for the one it stands in for. */
export const recordedKeys = (option: { id: string; replaces?: string }, own: Readonly<Record<string, string>>) =>
  own[option.id] ?? (option.replaces ? own[option.replaces] : undefined)

/**
 * `own`: the person's shortcuts by command id. They go first by the same rule as every other command's (`first` in
 * commandKeymap). A key they gave to one of today's commands is in no default's hands any more: it is left out here, and
 * the keydown goes on to that command.
 */
export function overrideKeymap(defaults: readonly OverrideOption[], own: Readonly<Record<string, string>> = {}) {
  const recorded = (option: OverrideOption) => recordedKeys(option, own)
  const todays = new Set<CommandOption>(Object.entries(own).map(([id, keybind]) => ({ id, title: id, keybind })))
  const keymap = commandKeymap(
    [...defaults.map((option) => ({ ...option, keybind: recorded(option) ?? option.keybind })), ...todays],
    (option) => todays.has(option) || recorded(option) !== undefined,
  )
  return new Map([...keymap].filter(([, option]) => !todays.has(option)))
}

/**
 * Whether what has the focus uses this key itself, so that no default may take it: Ctrl with one key belongs to the shell
 * in a terminal, and the code editor has its own Edit with Vector, indent, move, copy and select. A finished terminal
 * and a file that is only watched use none of them.
 */
export function keyStays(event: KeyboardEvent) {
  if (!(event.target instanceof Element)) return false
  if (event.target.closest('[data-component="terminal"]:not([data-read-only])'))
    return event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey
  if (!event.target.closest(".monaco-editor") || event.target.closest("[data-read-only]")) return false
  if (event.ctrlKey || event.metaKey) {
    if (event.altKey) return false
    if (event.shiftKey) return event.key.toLowerCase() === "l"
    if (event.key.toLowerCase() === "k") return event.target.closest("[data-inline-edit]") !== null
    // By what is typed and by place: Dvorak has "[" at the minus key.
    return ["[", "]"].includes(event.key) || ["BracketLeft", "BracketRight"].includes(event.code)
  }
  return event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")
}

/** Whether a new shortcut is being recorded, such as the one that stops Hands: then every key is the recorder's. */
export function recordsKeys(event: KeyboardEvent) {
  return event.target instanceof Element && event.target.closest('[data-part="recorder"]') !== null
}
