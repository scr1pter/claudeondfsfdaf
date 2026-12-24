import { Component, For, Show, createResource, onCleanup } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useSettings } from "@/context/settings"
import { previewSound, SOUND_OPTIONS } from "@/utils/sound"
import { onCodiumChange } from "@/vector-account"
import { Card, Page, SelectRow, ToggleRow } from "./parts/page"
import {
  DEFAULT_QUIET_HOURS,
  PHONE_ALERT_EVENTS,
  PHONE_ALERTS_DESCRIPTION,
  QUIET_TIMES,
  phoneAlertsOffered,
  timeLabel,
} from "./notifications-model"
import "./settings-v2.css"

// The sound each alert plays, shared with the Signature page. "None" turns that alert's sound off and keeps the
// sound it had, as the stored preference always has.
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

// Settings → Notifications (WP A38). Desktop notifications and sounds for everyone; phone alerts for an account
// whose Codium plan includes them while vectordev.ai lists them. The phone turns its alerts on in the phone app; which
// events this computer sends, and when it stays quiet, are chosen here once this computer can send them (A41).
export const SettingsNotificationsV2: Component = () => {
  const settings = useSettings()
  const platform = usePlatform()
  const language = useLanguage()
  const [codiumPlan, { refetch }] = createResource(
    () => (platform.vectorAccount?.codium ? true : false),
    () => platform.vectorAccount?.codium?.().catch(() => undefined),
  )
  onCleanup(onCodiumChange(() => void refetch()))
  const times = QUIET_TIMES.map((time) => ({ value: time, label: timeLabel(time) }))
  // Without the other end's time: from and until the same time is no range.
  const timesBut = (other: string) => times.filter((time) => time.value !== other)
  const quiet = () => settings.notifications.quietHours()
  const { sounds, categories, choose } = useSoundChoices()

  return (
    <div class="settings-v2-content-root">
      <Page
        eyebrow="Notifications"
        title="Alerts"
        description="Desktop notifications and sounds, and alerts on your phone when your plan includes them."
      >
        <div class="settings-v2-section-grid">
          <Card icon="status" title="On this computer" description="Notifications and sounds stay on this computer.">
            <ToggleRow
              title="Enable notifications"
              description="Desktop notification when the agent finishes or needs input."
              checked={settings.notifications.agent()}
              onChange={settings.notifications.setAgent}
            />
            <ToggleRow
              title="Error notifications"
              checked={settings.notifications.errors()}
              onChange={settings.notifications.setErrors}
            />
            <ToggleRow
              title="Sound effects"
              description="Master switch for agent, permission, and error sounds."
              checked={settings.notifications.soundEffects()}
              onChange={settings.notifications.setSoundEffects}
            />
          </Card>
          <Card
            icon="settings-gear"
            title={language.t("settings.notifications.advanced.title")}
            description={language.t("settings.notifications.advanced.description")}
          >
            <ToggleRow
              title={language.t("settings.notifications.advanced.permissions.title")}
              description={language.t("settings.general.notifications.permissions.description")}
              checked={settings.notifications.permissions()}
              onChange={settings.notifications.setPermissions}
            />
            {/* Sound effects gates every sound below (context/settings.tsx), so with it off they would all read None. */}
            <Show
              when={settings.notifications.soundEffects()}
              fallback={
                <p class="settings-v2-row-description">{language.t("settings.notifications.advanced.soundsOff")}</p>
              }
            >
              <For each={categories}>
                {(category) => (
                  <SelectRow
                    title={category.title}
                    description={category.description}
                    options={sounds()}
                    value={category.enabled() ? category.sound() : "none"}
                    onChange={(id) => choose(category, id)}
                  />
                )}
              </For>
            </Show>
          </Card>
          <Show when={phoneAlertsOffered(codiumPlan())}>
            <Card icon="share" title="Phone alerts" description={PHONE_ALERTS_DESCRIPTION}>
              <Show when={platform.phoneAlerts}>
                <For each={PHONE_ALERT_EVENTS}>
                  {(item) => (
                    <ToggleRow
                      title={item.title}
                      description={item.description}
                      checked={settings.notifications.event(item.event)}
                      onChange={(value) => settings.notifications.setEvent(item.event, value)}
                    />
                  )}
                </For>
                <ToggleRow
                  title="Quiet hours"
                  description="No phone alerts from this computer between these times."
                  checked={quiet() !== null}
                  onChange={(value) => settings.notifications.setQuietHours(value ? DEFAULT_QUIET_HOURS : null)}
                />
                <Show when={quiet()}>
                  {(hours) => (
                    <>
                      <SelectRow
                        title="From"
                        options={timesBut(hours().end)}
                        value={hours().start}
                        onChange={(start) => settings.notifications.setQuietHours({ ...hours(), start })}
                      />
                      <SelectRow
                        title="Until"
                        options={timesBut(hours().start)}
                        value={hours().end}
                        onChange={(end) => settings.notifications.setQuietHours({ ...hours(), end })}
                      />
                    </>
                  )}
                </Show>
              </Show>
            </Card>
          </Show>
        </div>
      </Page>
    </div>
  )
}
