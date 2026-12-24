import { Component, JSX, Show, createResource, createSignal, onCleanup } from "solid-js"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { useLanguage } from "@/context/language"
import { useSettings } from "@/context/settings"
import { useShellPicker } from "./shell-picker"
import "./settings-v2.css"

import { usePlatform } from "@/context/platform"
import { observeTelemetryPreference, setTelemetryEnabled, telemetryEnabled } from "@/features/privacy/telemetry"
import { onCodiumChange } from "@/vector-account"
import { SECOND_OPINION_DESCRIPTION, SECOND_OPINION_TITLE, secondOpinionOffered } from "./second-opinion-model"
import { CODE_REVIEW_DESCRIPTION, CODE_REVIEW_TITLE, codeReviewOffered } from "./code-review-model"
import { useServerSync } from "@/context/server-sync"
import { Card, Page, RangeRow, SelectRow, ToggleRow } from "./parts/page"
import { followupDescriptionKeys } from "@/features/followup/followup-model"
import { navigatorLocks } from "@/features/followup/followup-store"

export type SettingsSection = "general" | "notifications" | "accessibility"

// Its own component so only the General page asks the server for its shells, not Accessibility.
const TerminalCard: Component = () => {
  const language = useLanguage()
  const shell = useShellPicker()
  return (
    <Card
      icon="terminal"
      title="Terminal"
      description="The terminal and the composer's shell mode both use this shell."
    >
      <SelectRow
        title={language.t("settings.general.row.shell.title")}
        description={language.t("settings.general.row.shell.description")}
        options={shell.options().map((option) => ({ value: option.id, label: option.label }))}
        value={shell.selected().id}
        onChange={(id) => shell.select(shell.options().find((option) => option.id === id))}
      />
    </Card>
  )
}

// The desktop's pinch-to-zoom choice, shared with the Signature page. Off by default (windows.ts).
export function createPinchZoom() {
  const platform = usePlatform()
  const [enabled, { mutate }] = createResource(
    () => Promise.resolve(platform.getPinchZoomEnabled?.() ?? false).catch(() => false),
    { initialValue: false },
  )
  const set = (checked: boolean) => {
    mutate(checked)
    void Promise.resolve(platform.setPinchZoomEnabled?.(checked)).catch(() => mutate(!checked))
  }
  return { enabled: () => enabled.latest, set }
}

// Its own component so only the Accessibility page asks the desktop for this setting.
const PinchZoomRow: Component = () => {
  const language = useLanguage()
  const zoom = createPinchZoom()
  return (
    <ToggleRow
      title={language.t("settings.general.row.pinchZoom.title")}
      description={language.t("settings.general.row.pinchZoom.description")}
      checked={zoom.enabled()}
      onChange={zoom.set}
    />
  )
}

// Its own component so only the desktop's General page asks main for the stored choice (background-mode.ts). Main
// answers nothing when its tray could not start: every choice then describes a tray that is not there, and none of
// them changes what happens when the last window closes.
const BackgroundModeCard: Component<{ announce: (message: string) => void }> = (props) => {
  const language = useLanguage()
  const platform = usePlatform()
  const [mode, { mutate }] = createResource(() =>
    Promise.resolve(platform.getBackgroundMode?.()).catch(() => "auto" as const),
  )
  return (
    <Show when={mode.latest}>
      {(current) => (
        <Card
          icon="window-cursor"
          title={language.t("settings.general.background.title")}
          description={language.t("settings.general.background.description")}
        >
          <SelectRow
            title={language.t("settings.general.background.row.title")}
            description={language.t(`settings.general.background.${current()}.description`)}
            options={[
              { value: "auto", label: language.t("settings.general.background.option.auto") },
              { value: "always", label: language.t("settings.general.background.option.always") },
              { value: "never", label: language.t("settings.general.background.option.never") },
            ]}
            value={current()}
            onChange={(value) => {
              const previous = current()
              const next = value === "always" || value === "never" ? value : "auto"
              mutate(next)
              void Promise.resolve(platform.setBackgroundMode?.(next)).catch(() => {
                mutate(previous)
                props.announce(language.t("settings.general.background.saveFailed"))
              })
            }}
          />
        </Card>
      )}
    </Show>
  )
}

export const SettingsGeneralV2: Component<{
  sessionID?: string
  section?: SettingsSection
}> = (props) => {
  const settings = useSettings()
  const language = useLanguage()
  const platform = usePlatform()
  const serverSync = useServerSync()
  const [status, setStatus] = createSignal("")
  const [crashDiagnostics, setCrashDiagnostics] = createSignal(telemetryEnabled())
  onCleanup(observeTelemetryPreference(setCrashDiagnostics))
  const [usageSharing, { mutate: setUsageSharing }] = createResource(
    () => (platform.getUsageSharing ? true : false),
    () => platform.getUsageSharing?.().catch(() => true) ?? true,
    { initialValue: true },
  )
  // Second opinion (WP A35) is offered only while vectordev.ai says the signed-in account's plan includes it and lists
  // it; Codium plan changes read it again.
  const [codiumPlan, { refetch: refetchCodiumPlan }] = createResource(
    () => (platform.vectorAccount?.codium ? true : false),
    () => platform.vectorAccount?.codium?.().catch(() => undefined),
  )
  onCleanup(onCodiumChange(() => void refetchCodiumPlan()))
  let statusTimeout: ReturnType<typeof setTimeout> | undefined

  const section = () => props.section ?? "general"
  const announce = (message: string) => {
    if (statusTimeout !== undefined) clearTimeout(statusTimeout)
    setStatus(message)
    statusTimeout = setTimeout(() => setStatus(""), 2400)
  }

  const resetLocalPreferences = () => {
    settings.resetAll()
    // Kept outside the settings store, as the app reads it before that loads; off is its default.
    if (!setTelemetryEnabled(false)) {
      announce("Could not save the diagnostics preference on this device.")
      return
    }
    announce("Vector preferences restored.")
  }

  const renderGeneral = () => (
    <Page
      eyebrow="General"
      title="General"
      description="Manage what Vector does while it works, diagnostics, verification defaults, and the terminal shell. Memory has a page of its own."
    >
      <div class="settings-v2-section-grid">
        <Card
          icon="task"
          title={language.t("settings.general.section.whileWorking.title")}
          description={language.t("settings.general.section.whileWorking.description")}
        >
          <SelectRow
            title={language.t("settings.general.row.followup.title")}
            description={
              // The queue drains while a Vector window is open (R6); without Web Locks (plain-http `vector web`) only on
              // the page showing its session (5.I.1).
              followupDescriptionKeys(navigatorLocks() !== undefined)
                .map((key) => language.t(key))
                .join(" ")
            }
            options={[
              { value: "steer", label: language.t("settings.general.row.followup.option.steer") },
              { value: "queue", label: language.t("settings.general.row.followup.option.queue") },
            ]}
            value={settings.general.followup()}
            onChange={(value) => settings.general.setFollowup(value === "queue" ? "queue" : "steer")}
          />
          <SelectRow
            title={language.t("settings.general.row.stopScope.title")}
            description={language.t("settings.general.row.stopScope.description")}
            options={[
              { value: "turn", label: language.t("settings.general.row.stopScope.option.turn") },
              { value: "all", label: language.t("settings.general.row.stopScope.option.all") },
            ]}
            value={settings.general.stopScope()}
            onChange={(value) => settings.general.setStopScope(value === "all" ? "all" : "turn")}
          />
        </Card>
        <Card
          icon="status"
          title="Crash diagnostics"
          description="Optional technical error reports. Disabled until you explicitly enable them."
        >
          <ToggleRow
            title="Share crash diagnostics"
            description="Send Vector's version, operating system, and stack traces to Sentry when the interface crashes. Request, user, breadcrumb, and extra fields are removed; repository files, prompts, terminal output, and provider credentials are not intentionally attached."
            checked={crashDiagnostics()}
            onChange={(enabled) => {
              if (!setTelemetryEnabled(enabled)) {
                announce("Could not save the diagnostics preference on this device.")
                return
              }
              setCrashDiagnostics(enabled)
              announce(enabled ? "Crash diagnostics enabled." : "Crash diagnostics disabled.")
            }}
          />
        </Card>
        <Show when={platform.getUsageSharing && platform.setUsageSharing}>
          <Card
            icon="share"
            title="Usage counts"
            description="Counted under a random install ID, and your Vector account when you are signed in. On by default."
          >
            <ToggleRow
              title="Share usage counts"
              description="Sends daily session counts and your token use by model, with your app version and OS. Never your prompts, code or files."
              checked={usageSharing.latest}
              onChange={(enabled) => {
                setUsageSharing(enabled)
                void Promise.resolve(platform.setUsageSharing?.(enabled))
                  .then(() => announce(enabled ? "Usage counts enabled." : "Usage counts disabled."))
                  .catch(() => {
                    setUsageSharing(!enabled)
                    announce("Could not save the usage counts preference.")
                  })
              }}
            />
          </Card>
        </Show>
        {/* No "Clear application cache": the only cache Vector kept in this browser, a theme's styles, is dropped on
            every launch (public/vector-theme-preload.js). The dictation model's files are an install that Settings >
            Vector Local shows, not a cache. */}
        <Card
          icon="reset"
          title="Local data"
          description="Preferences stored on this device. Repository files are never touched."
        >
          <div class="settings-v2-action-grid">
            <ButtonV2 variant="danger" icon="reset" onClick={resetLocalPreferences}>
              Restore default settings
            </ButtonV2>
          </div>
        </Card>
        <Card
          icon="circle-check"
          title="Verified completion"
          description="Have Vector prove its work matches what you asked before it reports done."
        >
          <ToggleRow
            title="Automatic model routing"
            description="Let Vector switch to a stronger model when it judges a task complex. This spends your own provider key at that model's rate, which can be many times higher than the one you picked. Off by default; the composer always shows the model actually in use."
            checked={settings.general.autoModelRouting()}
            onChange={settings.general.setAutoModelRouting}
          />
          <ToggleRow
            title="LLM-as-a-judge"
            description="When Vector finishes a task that changed files, a separate judge compares the result against your request. On a failed verdict Vector repairs it and the judge looks again, up to three rounds. Choose below which tasks it checks; greetings, questions and parallel workspaces are not judged. Costs extra model calls."
            checked={settings.general.llmJudge()}
            onChange={settings.general.setLlmJudge}
          />
          <Show when={settings.general.llmJudge()}>
            <SelectRow
              title="Tasks the judge checks"
              description='Large tasks are the ones Vector runs as Thorough: when you ask it to be thorough, or when the agent raises an exceptionally hard request to Thorough. Ordinary work, even when Vector hands parts of it to subagents, is checked only with "Every task that changes files", which also covers small fixes.'
              options={[
                { value: "thorough", label: "Large tasks" },
                { value: "changes", label: "Every task that changes files" },
              ]}
              value={settings.general.judgeScope()}
              onChange={(value) => settings.general.setJudgeScope(value === "changes" ? "changes" : "thorough")}
            />
            <Show when={secondOpinionOffered(codiumPlan())}>
              <ToggleRow
                title={SECOND_OPINION_TITLE}
                description={SECOND_OPINION_DESCRIPTION}
                checked={settings.general.secondOpinion()}
                onChange={settings.general.setSecondOpinion}
              />
            </Show>
          </Show>
          <Show
            when={codeReviewOffered({
              capability: serverSync().capabilities().codeReviewAfterTask,
              vectorscope: serverSync().globalConfig()?.experimental?.vectorscope,
              disabled: serverSync().globalConfig()?.agent?.vectorscope?.disable,
            })}
          >
            <ToggleRow
              title={CODE_REVIEW_TITLE}
              description={CODE_REVIEW_DESCRIPTION}
              checked={settings.general.codeReview()}
              onChange={settings.general.setCodeReview}
            />
          </Show>
        </Card>
        <TerminalCard />
        <Card icon="server" title="Session header" description="What the bar above a session shows.">
          <div data-action="settings-show-status">
            <ToggleRow
              title={language.t("settings.general.row.showStatus.title")}
              description={language.t("settings.general.row.showStatus.description")}
              checked={settings.general.showStatus()}
              onChange={settings.general.setShowStatus}
            />
          </div>
        </Card>
        <Show when={platform.platform === "desktop" && platform.getBackgroundMode && platform.setBackgroundMode}>
          <BackgroundModeCard announce={announce} />
        </Show>
      </div>
    </Page>
  )

  const renderAccessibility = () => (
    <Page
      eyebrow="Accessibility"
      title="Readable by default"
      description="Make Vector easier to navigate, see, and click."
    >
      <div class="settings-v2-section-grid">
        <Card icon="settings-gear" title="Display and motion" description="Accessibility preferences apply instantly.">
          <RangeRow
            title="UI scaling"
            value={settings.accessibility.uiScale()}
            min={0.85}
            max={1.35}
            step={0.05}
            format={(value) => `${Math.round(value * 100)}%`}
            onInput={settings.accessibility.setUIScale}
          />
          <Show when={platform.platform === "desktop" && platform.getPinchZoomEnabled && platform.setPinchZoomEnabled}>
            <PinchZoomRow />
          </Show>
          <ToggleRow
            title="High contrast mode"
            checked={settings.accessibility.highContrast()}
            onChange={settings.accessibility.setHighContrast}
          />
          <ToggleRow
            title="Reduced motion"
            checked={settings.appearance.reduceAnimations()}
            onChange={settings.appearance.setReduceAnimations}
          />
          <ToggleRow
            title="Visible focus indicators"
            checked={settings.accessibility.focusIndicators()}
            onChange={settings.accessibility.setFocusIndicators}
          />
          <ToggleRow
            title="Larger click targets"
            checked={settings.accessibility.largerClickTargets()}
            onChange={settings.accessibility.setLargerClickTargets}
          />
        </Card>
      </div>
    </Page>
  )

  // Notifications has a component of its own (notifications.tsx, WP A38); Settings opens it directly.
  const pageFor = (value: SettingsSection) => (value === "notifications" ? "general" : value)
  const pages: Record<Exclude<SettingsSection, "notifications">, () => JSX.Element> = {
    general: renderGeneral,
    accessibility: renderAccessibility,
  }

  return (
    <div class="settings-v2-content-root">
      <Show when={status()}>
        <div class="settings-v2-toast" role="status" aria-live="polite">
          {status()}
        </div>
      </Show>
      {pages[pageFor(section())]()}
    </div>
  )
}
