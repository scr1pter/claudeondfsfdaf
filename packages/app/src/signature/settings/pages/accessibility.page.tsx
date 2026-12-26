// Settings › Accessibility (Settings-More page=a11y). The values and what they change are today's
// (context/settings.tsx; today's page is the accessibility half of settings-v2/general.tsx).
import { createSignal, Show } from "solid-js"
import { createPinchZoom } from "@/components/settings-v2/use-pinch-zoom"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useSettings } from "@/context/settings"
import { useFrameContext } from "../../frame/frame-context"
import { defineSettingsPage } from "../../registry/settings-pages"
import { SettingsPage, SettingsRow, SettingsSection, SettingsSwitch } from "../parts"
import { settingsEntry } from "../search-index"
import { windowScale } from "../../ui-scale"
import "./accessibility.page.css"

const MIN = 0.85
const MAX = 1.35

// Its own component so the desktop is asked only where the row is offered.
function PinchZoom() {
  const language = useLanguage()
  const zoom = createPinchZoom()
  return (
    <SettingsRow
      title={language.t("settings.general.row.pinchZoom.title")}
      description={language.t("settings.general.row.pinchZoom.description")}
    >
      {(row) => <SettingsSwitch {...row} checked={zoom.enabled()} onChange={zoom.set} />}
    </SettingsRow>
  )
}

function AccessibilityPage() {
  const ctx = useFrameContext()
  const settings = useSettings()
  const platform = usePlatform()
  // The desktop's windows share one zoom, which another window may have changed: the slider shows what is on the screen.
  const window = windowScale(platform)
  const scale = () => Math.round((window?.scale() ?? settings.accessibility.uiScale()) * 100) / 100
  // While the thumb is dragged only the slider follows: the page would grow away from under the pointer.
  const [dragged, setDragged] = createSignal<number>()
  const shown = () => dragged() ?? scale()
  const percent = () => `${Math.round(shown() * 100)}%`
  const fraction = () => Math.min(1, Math.max(0, (shown() - MIN) / (MAX - MIN)))

  return (
    <SettingsPage
      eyebrow={ctx.t("vxs.settings.accessibility.eyebrow")}
      title={ctx.t("vxs.settings.accessibility.title")}
      subtitle={ctx.t("vxs.settings.accessibility.subtitle")}
    >
      <SettingsSection
        title="vxs.settings.accessibility.display"
        description={ctx.t("vxs.settings.accessibility.display.text")}
      >
        <SettingsRow title={ctx.t("vxs.settings.accessibility.scale")}>
          {(row) => (
            <div data-vxs-scale style={{ "--vxs-scale": fraction() }}>
              <div data-part="slider">
                <input
                  type="range"
                  min={MIN}
                  max={MAX}
                  step={0.05}
                  value={shown()}
                  aria-labelledby={row["aria-labelledby"]}
                  aria-valuetext={percent()}
                  onInput={(event) => setDragged(Number(event.currentTarget.value))}
                  onChange={(event) => {
                    const value = Number(event.currentTarget.value)
                    settings.accessibility.setUIScale(value)
                    window?.setZoom(value)
                    setDragged(undefined)
                  }}
                />
                <span data-part="track" aria-hidden="true" />
                <span data-part="fill" aria-hidden="true" />
                <span data-part="thumb" aria-hidden="true" />
              </div>
              <span data-part="value" aria-hidden="true">
                {percent()}
              </span>
            </div>
          )}
        </SettingsRow>
        <Show when={platform.platform === "desktop" && platform.getPinchZoomEnabled && platform.setPinchZoomEnabled}>
          <PinchZoom />
        </Show>
        <SettingsRow title={ctx.t("vxs.settings.accessibility.contrast")}>
          {(row) => (
            <SettingsSwitch
              {...row}
              checked={settings.accessibility.highContrast()}
              onChange={settings.accessibility.setHighContrast}
            />
          )}
        </SettingsRow>
        <SettingsRow title={ctx.t("vxs.settings.accessibility.motion")}>
          {(row) => (
            <SettingsSwitch
              {...row}
              checked={settings.appearance.reduceAnimations()}
              onChange={settings.appearance.setReduceAnimations}
            />
          )}
        </SettingsRow>
        <SettingsRow title={ctx.t("vxs.settings.accessibility.focus")}>
          {(row) => (
            <SettingsSwitch
              {...row}
              checked={settings.accessibility.focusIndicators()}
              onChange={settings.accessibility.setFocusIndicators}
            />
          )}
        </SettingsRow>
        <SettingsRow title={ctx.t("vxs.settings.accessibility.targets")}>
          {(row) => (
            <SettingsSwitch
              {...row}
              checked={settings.accessibility.largerClickTargets()}
              onChange={settings.accessibility.setLargerClickTargets}
            />
          )}
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  )
}

export default defineSettingsPage({
  ...settingsEntry("accessibility"),
  component: AccessibilityPage,
  search: [
    {
      section: "vxs.settings.accessibility.display",
      keywords: ["pinch to zoom", "trackpad"],
    },
    {
      section: "vxs.settings.accessibility.display",
      row: "vxs.settings.accessibility.motion",
      keywords: ["reduce", "animation"],
    },
    {
      section: "vxs.settings.accessibility.display",
      row: "vxs.settings.accessibility.scale",
      keywords: ["zoom", "text size", "font size", "bigger"],
    },
    {
      section: "vxs.settings.accessibility.display",
      row: "vxs.settings.accessibility.contrast",
      keywords: ["colors", "colours", "theme", "dark", "light"],
    },
    {
      section: "vxs.settings.accessibility.display",
      row: "vxs.settings.accessibility.focus",
      keywords: ["keyboard", "outline"],
    },
    {
      section: "vxs.settings.accessibility.display",
      row: "vxs.settings.accessibility.targets",
      keywords: ["bigger", "buttons"],
    },
  ],
})
