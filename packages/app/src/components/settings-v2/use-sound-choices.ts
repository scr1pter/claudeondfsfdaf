import { useLanguage } from "@/context/language"
import { useSettings } from "@/context/settings"
import { previewSound, SOUND_OPTIONS } from "@/utils/sound"

// The sound each alert plays, shared with the Signature page. "None" turns that alert's sound off and keeps the
// sound it had, as the stored preference always has.
// Apart from the page, so that the Signature page, which is loaded at start, does not bring today's settings-v2.css with
// it: loaded that early it came before the shared controls' styles, and today's Settings lost rules to them.
export function useSoundChoices() {
  const settings = useSettings()
  const language = useLanguage()
  const sounds = () => [
    { value: "none", label: language.t("sound.option.none") },
    ...SOUND_OPTIONS.map((sound) => ({ value: sound.id, label: language.t(sound.label) })),
  ]
  const categories = [
    {
      title: language.t("settings.notifications.advanced.sound.agent"),
      description: language.t("settings.general.sounds.agent.description"),
      enabled: settings.sounds.agentEnabled,
      setEnabled: settings.sounds.setAgentEnabled,
      sound: settings.sounds.agent,
      setSound: settings.sounds.setAgent,
    },
    {
      title: language.t("settings.notifications.advanced.sound.permissions"),
      description: language.t("settings.general.sounds.permissions.description"),
      enabled: settings.sounds.permissionsEnabled,
      setEnabled: settings.sounds.setPermissionsEnabled,
      sound: settings.sounds.permissions,
      setSound: settings.sounds.setPermissions,
    },
    {
      title: language.t("settings.notifications.advanced.sound.errors"),
      description: language.t("settings.general.sounds.errors.description"),
      enabled: settings.sounds.errorsEnabled,
      setEnabled: settings.sounds.setErrorsEnabled,
      sound: settings.sounds.errors,
      setSound: settings.sounds.setErrors,
    },
  ]
  const choose = (category: (typeof categories)[number], id: string) => {
    category.setEnabled(id !== "none")
    if (id !== "none") category.setSound(id)
    previewSound(id === "none" ? undefined : id)
  }
  return { sounds, categories, choose }
}
