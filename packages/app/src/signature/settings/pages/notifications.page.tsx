// Settings › Notifications (Settings-More page=notify). The switches, quiet hours and the plan rule for phone alerts
// are today's (context/settings.tsx, components/settings-v2/notifications-model.ts and use-sound-choices.ts).
import { createResource, For, onCleanup, Show } from "solid-js"
import {
  DEFAULT_QUIET_HOURS,
  PHONE_ALERT_EVENTS,
  PHONE_ALERT_WHEN,
  QUIET_TIMES,
  timeLabel,
} from "@/components/settings-v2/notifications-model"
import { useSoundChoices } from "@/components/settings-v2/use-sound-choices"
import { useLanguage } from "@/context/language"
import { useSettings } from "@/context/settings"
import { signatureSample } from "../../data/sample"
import { usePlatform } from "@/context/platform"
import { useFrameContext } from "../../frame/frame-context"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsShown } from "../facts"
import { SettingsPage, SettingsRow, SettingsSection, SettingsSelect, SettingsSwitch } from "../parts"
import { settingsEntry } from "../search-index"
import "./notifications.page.css"

// Today's choices the board does not draw: they come last, so what the board draws stays where it is.
function Advanced() {
  const language = useLanguage()
  const settings = useSettings()
  const { sounds, categories, choose } = useSoundChoices()
  return (
    <SettingsSection
      title="vxs.settings.notifications.advanced"
      description={language.t("settings.notifications.advanced.description")}
    >
      <SettingsRow
        title={language.t("settings.notifications.advanced.permissions.title")}
        description={language.t("settings.general.notifications.permissions.description")}
      >
        {(row) => (
          <SettingsSwitch
            {...row}
            checked={settings.notifications.permissions()}
            onChange={settings.notifications.setPermissions}
          />
        )}
      </SettingsRow>
      {/* Sound effects gates every sound below (context/settings.tsx), so with it off they would all read None. */}
      <Show
        when={settings.notifications.soundEffects()}
        fallback={<p data-vxs-sounds-off>{language.t("settings.notifications.advanced.soundsOff")}</p>}
      >
        <For each={categories}>
          {(category) => (
            <SettingsRow title={category.title} description={category.description}>
              {(row) => (
                <SettingsSelect
                  {...row}
                  options={sounds()}
                  menuWidth={200}
                  value={category.enabled() ? category.sound() : "none"}
                  onChange={(id) => choose(category, id)}
                />
              )}
            </SettingsRow>
          )}
        </For>
      </Show>
    </SettingsSection>
  )
}

function NotificationsPage() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const settings = useSettings()
  const sample = () => signatureSample().settings?.pages?.phoneAlerts === true
  const offered = () => settingsShown("phoneAlerts")
  // Which events go to the phone is chosen only on a computer that can send them.
  const sends = () => sample() || !!platform.phoneAlerts
  // This computer sends alerts once a phone is paired with it, whether or not Vector Remote is on
  // (desktop main/remote-link.ts alertKey); only then does the sentence about open windows matter.
  // With a first value `latest` is read at once instead of holding the page back until the answer comes.
  const [remote, { mutate }] = createResource(() => platform.remote?.status().catch(() => undefined), {
    initialValue: undefined,
  })
  onCleanup(platform.remote?.onChange((status) => mutate(status)) ?? (() => {}))
  const paired = () => (remote.latest?.phones.length ?? 0) > 0
  const times = QUIET_TIMES.map((time) => ({ value: time, label: timeLabel(time) }))
  // Without the other end's time: from and until the same time is no range.
  const timesBut = (other: string) => times.filter((time) => time.value !== other)
  return (
    <SettingsPage
      eyebrow={ctx.t("vxs.settings.notifications.eyebrow")}
      title={ctx.t("vxs.settings.notifications.title")}
      subtitle={ctx.t(offered() ? "vxs.settings.notifications.subtitle.phone" : "vxs.settings.notifications.subtitle")}
    >
      <SettingsSection
        title="vxs.settings.notifications.here"
        description={ctx.t("vxs.settings.notifications.here.text")}
      >
        <SettingsRow
          title={ctx.t("vxs.settings.notifications.agent")}
          description={ctx.t("vxs.settings.notifications.agent.text")}
        >
          {(row) => (
            <SettingsSwitch
              {...row}
              checked={settings.notifications.agent()}
              onChange={settings.notifications.setAgent}
            />
          )}
        </SettingsRow>
        <SettingsRow title={ctx.t("vxs.settings.notifications.errors")}>
          {(row) => (
            <SettingsSwitch
              {...row}
              checked={settings.notifications.errors()}
              onChange={settings.notifications.setErrors}
            />
          )}
        </SettingsRow>
        <SettingsRow
          title={ctx.t("vxs.settings.notifications.sound")}
          description={ctx.t("vxs.settings.notifications.sound.text")}
        >
          {(row) => (
            <SettingsSwitch
              {...row}
              checked={settings.notifications.soundEffects()}
              onChange={settings.notifications.setSoundEffects}
            />
          )}
        </SettingsRow>
      </SettingsSection>
      <Show when={offered()}>
        <SettingsSection
          title="vxs.settings.notifications.phone"
          description={
            <>
              {ctx.t("vxs.settings.notifications.phone.text")}
              <Show when={paired()}> {PHONE_ALERT_WHEN}</Show>
            </>
          }
        >
          <Show when={sends()}>
            <For each={PHONE_ALERT_EVENTS}>
              {(item) => (
                <SettingsRow
                  title={ctx.t(`vxs.settings.notifications.event.${item.event}`)}
                  description={ctx.t(`vxs.settings.notifications.event.${item.event}.text`)}
                >
                  {(row) => (
                    <SettingsSwitch
                      {...row}
                      checked={settings.notifications.event(item.event)}
                      onChange={(value) => settings.notifications.setEvent(item.event, value)}
                    />
                  )}
                </SettingsRow>
              )}
            </For>
            <SettingsRow
              title={ctx.t("vxs.settings.notifications.quiet")}
              description={ctx.t("vxs.settings.notifications.quiet.text")}
            >
              {(row) => (
                <SettingsSwitch
                  {...row}
                  checked={settings.notifications.quietHours() !== null}
                  onChange={(value) => settings.notifications.setQuietHours(value ? DEFAULT_QUIET_HOURS : null)}
                />
              )}
            </SettingsRow>
            <Show when={settings.notifications.quietHours()}>
              {(hours) => (
                <div data-vxs-quiet>
                  <SettingsRow title={ctx.t("vxs.settings.notifications.from")}>
                    {(row) => (
                      <SettingsSelect
                        {...row}
                        options={timesBut(hours().end)}
                        menuWidth={160}
                        value={hours().start}
                        onChange={(start) => settings.notifications.setQuietHours({ ...hours(), start })}
                      />
                    )}
                  </SettingsRow>
                  <SettingsRow title={ctx.t("vxs.settings.notifications.until")}>
                    {(row) => (
                      <SettingsSelect
                        {...row}
                        options={timesBut(hours().start)}
                        menuWidth={160}
                        value={hours().end}
                        onChange={(end) => settings.notifications.setQuietHours({ ...hours(), end })}
                      />
                    )}
                  </SettingsRow>
                </div>
              )}
            </Show>
          </Show>
        </SettingsSection>
      </Show>
      <Advanced />
    </SettingsPage>
  )
}

const phone = () => settingsShown("phoneAlerts")

export default defineSettingsPage({
  ...settingsEntry("notifications"),
  component: NotificationsPage,
  search: [
    { section: "vxs.settings.notifications.here", keywords: ["desktop"] },
    {
      section: "vxs.settings.notifications.here",
      row: "vxs.settings.notifications.agent",
      keywords: ["turn on", "alerts"],
    },
    { section: "vxs.settings.notifications.here", row: "vxs.settings.notifications.errors", keywords: ["failed"] },
    {
      section: "vxs.settings.notifications.here",
      row: "vxs.settings.notifications.sound",
      keywords: ["mute", "sounds"],
    },
    { section: "vxs.settings.notifications.phone", keywords: ["push"], visible: phone },
    {
      section: "vxs.settings.notifications.phone",
      row: "vxs.settings.notifications.event.finished",
      keywords: ["done"],
      visible: phone,
    },
    {
      section: "vxs.settings.notifications.phone",
      row: "vxs.settings.notifications.event.needsYou",
      keywords: ["permission", "question", "waiting"],
      visible: phone,
    },
    {
      section: "vxs.settings.notifications.phone",
      row: "vxs.settings.notifications.event.runGuard",
      keywords: ["limit"],
      visible: phone,
    },
    {
      section: "vxs.settings.notifications.phone",
      row: "vxs.settings.notifications.event.usage",
      keywords: ["80%"],
      visible: phone,
    },
    {
      section: "vxs.settings.notifications.phone",
      row: "vxs.settings.notifications.quiet",
      keywords: ["do not disturb", "from", "until", "night"],
      visible: phone,
    },
    {
      section: "vxs.settings.notifications.advanced",
      keywords: ["permission notifications", "agent sound", "permission sound", "error sound"],
    },
  ],
})
