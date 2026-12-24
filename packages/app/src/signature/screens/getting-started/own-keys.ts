// The keys that run a command now: the person's own, or its default. "" when it has none. Read from the settings and
// not from the command, because a session's commands are not there on Home.
import { commandKeymap, formatKeybind } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useSettings } from "@/context/settings"

export type OwnKeys = (command: string, standard: string) => string

export function useOwnKeys(): OwnKeys {
  const settings = useSettings()
  const language = useLanguage()
  return (command, standard) => {
    const own = settings.keybinds.get(command)
    if (own !== undefined) return formatKeybind(own, language.t)
    // A default key that the person gave to another command runs that one.
    const saved = Object.entries(settings.current.keybinds).map(([id, keybind]) => ({ id, title: id, keybind }))
    const runs = [...commandKeymap([...saved, { id: command, title: command, keybind: standard }]).values()]
    return runs.some((option) => option.id === command) ? formatKeybind(standard, language.t) : ""
  }
}
