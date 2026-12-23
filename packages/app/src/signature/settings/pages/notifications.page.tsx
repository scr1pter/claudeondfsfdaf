// Settings › Notifications (Settings-More page=notify). The switches, quiet hours and the plan rule for phone alerts
// are today's (context/settings.tsx, components/settings-v2/notifications-model.ts).
import { createResource, For, onCleanup, Show } from "solid-js"
import {
  DEFAULT_QUIET_HOURS,
  PHONE_ALERT_EVENTS,
  phoneAlertsOffered,
  QUIET_TIMES,
  timeLabel,
} from "@/components/settings-v2/notifications-model"
import { useSettings } from "@/context/settings"
import { onCodiumChange } from "@/vector-account"
import { signatureSample } from "../../data/sample"
import { usePlatform } from "@/context/platform"
import { useFrameContext } from "../../frame/frame-context"
import { defineSettingsPage } from "../../registry/settings-pages"
import { SettingsPage, SettingsRow, SettingsSection, SettingsSelect, SettingsSwitch } from "../parts"
import { settingsEntry } from "../search-index"
import "./notifications.page.css"

function NotificationsPage() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const settings = useSettings()
  const account = platform.vectorAccount
  const [plan, { refetch }] = createResource(
    () => (account?.codium ? true : false),
    () => account?.codium?.().catch(() => undefined),
  )
  onCleanup(onCodiumChange(() => void refetch()))
  const sample = () => signatureSample().settings?.pages?.phoneAlerts === true
  const offered = () => sample() || phoneAlertsOffered(plan())
  // Which events go to the phone is chosen only on a computer that can send them.
  const sends = () => sample() || !!platform.phoneAlerts
  const times = QUIET_TIMES.map((time) => ({ value: time, label: timeLabel(time) }))
  return (
    <SettingsPage
      eyebrow={ctx.t("vxs.settings.notifications.eyebrow")}
      title={ctx.t("vxs.settings.notifications.title")}
      subtitle={ctx.t("vxs.settings.notifications.subtitle")}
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
          description={ctx.t("vxs.settings.notifications.phone.text")}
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
                        options={times}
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
                        options={times}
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
    </SettingsPage>
  )
}

export default defineSettingsPage({
  ...settingsEntry("notifications"),
  component: NotificationsPage,
  search: [
    { section: "vxs.settings.notifications.here", keywords: ["sound", "desktop", "errors"] },
    { section: "vxs.settings.notifications.phone", keywords: ["phone", "push", "quiet hours", "alerts"] },
  ],
})
