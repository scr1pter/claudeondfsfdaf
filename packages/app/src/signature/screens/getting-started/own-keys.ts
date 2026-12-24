// The keys that run a command now: the person's own, or its default. "" when they freed it. Read from the settings and
// not from the command, because a session's commands are not there on Home.
import { formatKeybind } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useSettings } from "@/context/settings"

export type OwnKeys = (command: string, standard: string) => string

export function useOwnKeys(): OwnKeys {
  const settings = useSettings()
  const language = useLanguage()
  return (command, standard) => formatKeybind(settings.keybinds.get(command) ?? standard, language.t)
}
