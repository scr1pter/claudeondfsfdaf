// Settings › Appearance: the Settings-General board's page=appearance. Translucent sidebar is the frame's own setting
// (useShellAppearance); Frame is frame/window-store.ts; Density and the hidden sidebar are the sidebar's own. Reduced motion, contrast and UI scale are on Accessibility.
import { useShellAppearance, useShellDensity, useShellSidebar } from "../../frame/stores"
import { useShellSessionTabs } from "../../frame/tabs-store"
import { useShellWindowFrame } from "../../frame/window-store"
import { useCommand } from "@/context/command"
import { useSettings } from "@/context/settings"
import { overrideKeymap } from "../../frame/override-keys"
import { commands } from "../../registry/load.glob"
import { useFrameContext } from "../../frame/frame-context"
import { defineSettingsPage } from "../../registry/settings-pages"
import { SettingsPage, SettingsRow, SettingsSection, SettingsSegmented, SettingsSelect, SettingsSwitch } from "../parts"
import { settingsEntry } from "../search-index"

function AppearancePage() {
  const ctx = useFrameContext()
  const command = useCommand()
  const settings = useSettings()
  // The sidebar's key, unless the person gave it to another command (the frame then lets it go).
  const sidebarKeys = () =>
    [
      ...overrideKeymap(
        commands.overrides().map((def) => ({ id: def.id, title: def.id, keybind: def.keybind })),
        settings.current.keybinds,
      ).values(),
    ].some((option) => option.id === "sidebar.toggle")
      ? command.keybind("sidebar.toggle")
      : ""
  const appearance = useShellAppearance()
  const view = useShellWindowFrame()
  const rows = useShellDensity()
  const sidebar = useShellSidebar()
  const strip = useShellSessionTabs()
  return (
    <SettingsPage title={ctx.t("vxs.settings.appearance.title")} subtitle={ctx.t("vxs.settings.appearance.subtitle")}>
      <SettingsSection
        title="vxs.settings.appearance.window"
        description={ctx.t("vxs.settings.appearance.window.text")}
      >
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
          title={ctx.t("vxs.settings.appearance.density")}
          description={ctx.t("vxs.settings.appearance.density.text")}
        >
          <SettingsSegmented
            label={ctx.t("vxs.settings.appearance.density")}
            value={rows.density()}
            options={[
              { value: "compact", label: ctx.t("vxs.settings.appearance.density.compact") },
              { value: "default", label: ctx.t("vxs.settings.appearance.density.default") },
              { value: "comfortable", label: ctx.t("vxs.settings.appearance.density.comfortable") },
            ]}
            onChange={rows.setDensity}
          />
        </SettingsRow>
        <SettingsRow
          title={ctx.t("vxs.settings.appearance.translucent")}
          description={ctx.t("vxs.settings.appearance.translucent.text")}
        >
          {(row) => <SettingsSwitch {...row} checked={appearance.translucent()} onChange={appearance.setTranslucent} />}
        </SettingsRow>
      </SettingsSection>
      <SettingsSection
        title="vxs.settings.appearance.sidebar"
        description={
          sidebarKeys()
            ? ctx.t("vxs.settings.appearance.sidebar.text", { keys: sidebarKeys() })
            : ctx.t("vxs.settings.appearance.sidebar.noKey")
        }
      >
        <SettingsRow
          title={ctx.t("vxs.settings.appearance.hidden")}
          description={ctx.t("vxs.settings.appearance.hidden.text")}
        >
          {(row) => (
            <SettingsSelect
              {...row}
              value={sidebar.collapsed()}
              options={[
                { value: "hidden", label: ctx.t("vxs.settings.appearance.hidden.hidden") },
                { value: "rail", label: ctx.t("vxs.settings.appearance.hidden.rail") },
              ]}
              onChange={sidebar.setCollapsed}
            />
          )}
        </SettingsRow>
        <SettingsRow
          title={ctx.t("vxs.settings.appearance.tabs")}
          description={ctx.t("vxs.settings.appearance.tabs.text")}
        >
          {(row) => <SettingsSwitch {...row} checked={strip.shown()} onChange={strip.setShown} />}
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  )
}

export default defineSettingsPage({
  ...settingsEntry("appearance"),
  component: AppearancePage,
  search: [
    // The redesign has one look; who asks for a theme finds what can be changed about it here.
    {
      section: "vxs.settings.appearance.window",
      keywords: ["glass", "theme", "dark mode", "light mode", "color", "colour"],
    },
    {
      section: "vxs.settings.appearance.window",
      row: "vxs.settings.appearance.frame",
      keywords: ["inset", "flush", "edge"],
    },
    {
      section: "vxs.settings.appearance.window",
      row: "vxs.settings.appearance.density",
      keywords: ["compact", "comfortable", "spacing"],
    },
    {
      section: "vxs.settings.appearance.window",
      row: "vxs.settings.appearance.translucent",
      keywords: ["glass", "transparent"],
    },
    { section: "vxs.settings.appearance.sidebar", keywords: ["hide"] },
    {
      section: "vxs.settings.appearance.sidebar",
      row: "vxs.settings.appearance.hidden",
      keywords: ["hide", "rail", "collapse"],
    },
    { section: "vxs.settings.appearance.sidebar", row: "vxs.settings.appearance.tabs", keywords: ["tab bar"] },
  ],
})
