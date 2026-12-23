// Settings › Appearance: the Settings-General board's page=appearance. Translucent sidebar is the frame's own setting
// (useShellAppearance); Frame is frame/window-store.ts. Reduced motion, contrast and UI scale are on Accessibility.
import { useShellAppearance } from "../../frame/stores"
import { useShellWindowFrame } from "../../frame/window-store"
import { useFrameContext } from "../../frame/frame-context"
import { defineSettingsPage } from "../../registry/settings-pages"
import { SettingsPage, SettingsRow, SettingsSection, SettingsSegmented, SettingsSwitch } from "../parts"
import { settingsEntry } from "../search-index"

function AppearancePage() {
  const ctx = useFrameContext()
  const appearance = useShellAppearance()
  const view = useShellWindowFrame()
  return (
    <SettingsPage title={ctx.t("vxs.settings.appearance.title")} subtitle={ctx.t("vxs.settings.appearance.subtitle")}>
      <SettingsSection title="vxs.settings.appearance.window" description={ctx.t("vxs.settings.appearance.window.text")}>
        <SettingsRow
          title={ctx.t("vxs.settings.appearance.frame")}
          description={ctx.t("vxs.settings.appearance.frame.text")}
        >
          <SettingsSegmented
            label={ctx.t("vxs.settings.appearance.frame")}
            value={view.frame()}
            options={[
              { value: "flush", label: ctx.t("vxs.settings.appearance.frame.flush") },
              { value: "inset", label: ctx.t("vxs.settings.appearance.frame.inset") },
            ]}
            onChange={view.setFrame}
          />
        </SettingsRow>
        <SettingsRow
          title={ctx.t("vxs.settings.appearance.translucent")}
          description={ctx.t("vxs.settings.appearance.translucent.text")}
        >
          {(row) => <SettingsSwitch {...row} checked={appearance.translucent()} onChange={appearance.setTranslucent} />}
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  )
}

export default defineSettingsPage({
  ...settingsEntry("appearance"),
  component: AppearancePage,
  search: [{ section: "vxs.settings.appearance.window", keywords: ["frame", "inset", "translucent", "glass"] }],
})
