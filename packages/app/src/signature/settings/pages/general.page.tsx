// Settings › General: the Settings-General board's page=general. Every row reads and writes the same setting as
// today's dialog (components/settings-v2/general.tsx), which stays in use with shell.signature off. Verified
// completion also holds Second opinion and Code review, which no board draws: each shows only when it is offered.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { createResource, createSignal, onCleanup, Show } from "solid-js"
import {
  CODE_REVIEW_DESCRIPTION,
  CODE_REVIEW_TITLE,
  codeReviewOffered,
} from "@/components/settings-v2/code-review-model"
import {
  SECOND_OPINION_DESCRIPTION,
  SECOND_OPINION_TITLE,
  secondOpinionOffered,
} from "@/components/settings-v2/second-opinion-model"
import { useShellPicker } from "@/components/settings-v2/shell-picker"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useServerSync } from "@/context/server-sync"
import { useSettings } from "@/context/settings"
import { followupDescriptionKeys } from "@/features/followup/followup-model"
import { navigatorLocks } from "@/features/followup/followup-store"
import { observeTelemetryPreference, setTelemetryEnabled, telemetryEnabled } from "@/features/privacy/telemetry"
import { onCodiumChange } from "@/vector-account"
import { signatureSample } from "../../data/sample"
import { useFrameContext } from "../../frame/frame-context"
import { useShellLinks } from "../../frame/link-store"
import { useShellAppearance, useShellDensity, useShellSidebar } from "../../frame/stores"
import { useShellSessionTabs } from "../../frame/tabs-store"
import { useShellWindowFrame } from "../../frame/window-store"
import { defineSettingsPage } from "../../registry/settings-pages"
import { SettingsNote, SettingsPage, SettingsRow, SettingsSection, SettingsSelect, SettingsSwitch } from "../parts"
import { settingsEntry } from "../search-index"

const announce = (title: string) => showVxsToast({ title, variant: "pill", duration: 2400 })

function GeneralPage() {
  const ctx = useFrameContext()
  return (
    <SettingsPage title={ctx.t("vxs.settings.general.title")} subtitle={ctx.t("vxs.settings.general.subtitle")}>
      <WhileWorking />
      <Diagnostics />
      <LocalData />
      <Verified />
      <Terminal />
      <Background />
    </SettingsPage>
  )
}

function WhileWorking() {
  const ctx = useFrameContext()
  const language = useLanguage()
  const settings = useSettings()
  return (
    <SettingsSection title="vxs.settings.general.working" description={ctx.t("vxs.settings.general.working.text")}>
      <SettingsRow
        title={language.t("settings.general.row.followup.title")}
        // When queued messages send matters once Queue is chosen, and the board's page (Steer) does not say it. Without
        // Web Locks (plain-http `vector web`) they send only on the page showing their session: that shows always.
        description={followupDescriptionKeys(navigatorLocks() !== undefined)
          .filter(
            (key) => key !== "settings.general.row.followup.windowOpen" || settings.general.followup() === "queue",
          )
          .map((key) => language.t(key))
          .join(" ")}
      >
        {(row) => (
          <SettingsSelect
            {...row}
            value={settings.general.followup()}
            options={[
              {
                value: "steer",
                label: language.t("settings.general.row.followup.option.steer"),
                note: ctx.t("vxs.settings.general.default"),
              },
              { value: "queue", label: language.t("settings.general.row.followup.option.queue") },
            ]}
            onChange={settings.general.setFollowup}
          />
        )}
      </SettingsRow>
      <SettingsRow
        title={language.t("settings.general.row.stopScope.title")}
        description={language.t("settings.general.row.stopScope.description")}
      >
        {(row) => (
          <SettingsSelect
            {...row}
            value={settings.general.stopScope()}
            options={[
              { value: "turn", label: language.t("settings.general.row.stopScope.option.turn") },
              { value: "all", label: language.t("settings.general.row.stopScope.option.all") },
            ]}
            onChange={settings.general.setStopScope}
            menuWidth={260}
          />
        )}
      </SettingsRow>
    </SettingsSection>
  )
}

function Diagnostics() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const [crash, setCrash] = createSignal(telemetryEnabled())
  onCleanup(observeTelemetryPreference(setCrash))
  // Usage counts are the desktop's. A browser build shows the row only for the board's sample (development).
  const desktop = !!(platform.getUsageSharing && platform.setUsageSharing)
  const sample = signatureSample().settings?.usageSharing
  const [sharing, { mutate }] = createResource(
    () => desktop,
    () => platform.getUsageSharing?.().catch(() => true) ?? true,
    { initialValue: sample ?? true },
  )

  const setCrashSharing = (enabled: boolean) => {
    if (!setTelemetryEnabled(enabled)) return void announce(ctx.t("vxs.settings.general.crash.failed"))
    setCrash(enabled)
    announce(ctx.t(enabled ? "vxs.settings.general.crash.on" : "vxs.settings.general.crash.off"))
  }
  const setUsageSharing = (enabled: boolean) => {
    mutate(enabled)
    void Promise.resolve(platform.setUsageSharing?.(enabled))
      .then(() => announce(ctx.t(enabled ? "vxs.settings.general.usage.on" : "vxs.settings.general.usage.off")))
      .catch(() => {
        mutate(!enabled)
        announce(ctx.t("vxs.settings.general.usage.failed"))
      })
  }

  return (
    <>
      <SettingsSection title="vxs.settings.general.crash" description={ctx.t("vxs.settings.general.crash.text")}>
        <SettingsRow
          title={ctx.t("vxs.settings.general.crash.share")}
          description={ctx.t("vxs.settings.general.crash.share.text")}
        >
          {(row) => <SettingsSwitch {...row} checked={crash()} onChange={setCrashSharing} />}
        </SettingsRow>
      </SettingsSection>
      <Show when={desktop || sample !== undefined}>
        <SettingsSection title="vxs.settings.general.usage" description={ctx.t("vxs.settings.general.usage.text")}>
          <SettingsRow
            title={ctx.t("vxs.settings.general.usage.share")}
            description={ctx.t("vxs.settings.general.usage.share.text")}
          >
            {(row) => <SettingsSwitch {...row} checked={sharing.latest} onChange={setUsageSharing} />}
          </SettingsRow>
        </SettingsSection>
      </Show>
    </>
  )
}

function LocalData() {
  const ctx = useFrameContext()
  const settings = useSettings()
  const [asking, setAsking] = createSignal(false)
  const view = useShellWindowFrame()
  const appearance = useShellAppearance()
  const rows = useShellDensity()
  const sidebar = useShellSidebar()
  const strip = useShellSessionTabs()
  const links = useShellLinks()
  // The window's own preferences (Appearance, Links) are kept apart from today's settings, so they are reset here.
  const resetShell = () => {
    view.setFrame("flush")
    appearance.setTranslucent(true)
    rows.setDensity("default")
    sidebar.setCollapsed("hidden")
    strip.setShown(false)
    links.setTarget("system")
  }
  return (
    <SettingsSection title="vxs.settings.general.data" description={ctx.t("vxs.settings.general.data.text")}>
      <div data-u37="actions">
        <VxsButton kind="danger" aria-expanded={asking()} onClick={() => setAsking(!asking())}>
          <VxsIcon name="settings-restore" size={12} />
          {ctx.t("vxs.settings.general.data.restore")}
        </VxsButton>
      </div>
      <Show when={asking()}>
        <SettingsNote
          kind="danger"
          label={ctx.t("vxs.settings.general.data.confirm")}
          actions={
            <>
              <VxsButton
                kind="danger"
                size={24}
                onClick={() => {
                  setAsking(false)
                  settings.resetAll()
                  resetShell()
                  // Kept outside the settings store, as the app reads it before that loads; off is its default.
                  if (!setTelemetryEnabled(false)) return void announce(ctx.t("vxs.settings.general.crash.failed"))
                  announce(ctx.t("vxs.settings.general.data.restored"))
                }}
              >
                {ctx.t("vxs.settings.general.data.confirm.yes")}
              </VxsButton>
              <VxsButton kind="ghost" size={24} onClick={() => setAsking(false)}>
                {ctx.t("vxs.settings.general.data.confirm.no")}
              </VxsButton>
            </>
          }
        >
          {ctx.t("vxs.settings.general.data.confirm.text")}
        </SettingsNote>
      </Show>
    </SettingsSection>
  )
}

function Verified() {
  const ctx = useFrameContext()
  const settings = useSettings()
  const serverSync = useServerSync()
  const platform = usePlatform()
  // Second opinion is offered only while the signed-in account's Codium plan includes it and lists it; plan changes
  // read it again.
  const [plan, { refetch }] = createResource(
    () => (platform.vectorAccount?.codium ? true : false),
    () => platform.vectorAccount?.codium?.().catch(() => undefined),
    // Read as `latest` with a first value: an unresolved read would blank the whole page while the network answers.
    { initialValue: undefined },
  )
  onCleanup(onCodiumChange(() => void refetch()))
  return (
    <SettingsSection title="vxs.settings.general.verified" description={ctx.t("vxs.settings.general.verified.text")}>
      <SettingsRow
        title={ctx.t("vxs.settings.general.routing")}
        description={ctx.t("vxs.settings.general.routing.text")}
      >
        {(row) => (
          <SettingsSwitch
            {...row}
            checked={settings.general.autoModelRouting()}
            onChange={settings.general.setAutoModelRouting}
          />
        )}
      </SettingsRow>
      <SettingsRow title={ctx.t("vxs.settings.general.judge")} description={ctx.t("vxs.settings.general.judge.text")}>
        {(row) => (
          <SettingsSwitch {...row} checked={settings.general.llmJudge()} onChange={settings.general.setLlmJudge} />
        )}
      </SettingsRow>
      <Show when={settings.general.llmJudge()}>
        <SettingsRow title={ctx.t("vxs.settings.general.scope")} description={ctx.t("vxs.settings.general.scope.text")}>
          {(row) => (
            <SettingsSelect
              {...row}
              value={settings.general.judgeScope()}
              options={[
                { value: "thorough", label: ctx.t("vxs.settings.general.scope.thorough") },
                { value: "changes", label: ctx.t("vxs.settings.general.scope.changes") },
              ]}
              onChange={settings.general.setJudgeScope}
              menuWidth={250}
            />
          )}
        </SettingsRow>
        <Show when={secondOpinionOffered(plan.latest)}>
          <SettingsRow title={SECOND_OPINION_TITLE} description={SECOND_OPINION_DESCRIPTION}>
            {(row) => (
              <SettingsSwitch
                {...row}
                checked={settings.general.secondOpinion()}
                onChange={settings.general.setSecondOpinion}
              />
            )}
          </SettingsRow>
        </Show>
      </Show>
      <Show
        when={codeReviewOffered({
          capability: serverSync().capabilities().codeReviewAfterTask,
          vectorscope: serverSync().globalConfig()?.experimental?.vectorscope,
          disabled: serverSync().globalConfig()?.agent?.vectorscope?.disable,
        })}
      >
        <SettingsRow title={CODE_REVIEW_TITLE} description={CODE_REVIEW_DESCRIPTION}>
          {(row) => (
            <SettingsSwitch
              {...row}
              checked={settings.general.codeReview()}
              onChange={settings.general.setCodeReview}
            />
          )}
        </SettingsRow>
      </Show>
    </SettingsSection>
  )
}

function Terminal() {
  const ctx = useFrameContext()
  const language = useLanguage()
  const shell = useShellPicker()
  return (
    <SettingsSection title="vxs.settings.general.terminal" description={ctx.t("vxs.settings.general.terminal.text")}>
      <SettingsRow
        title={language.t("settings.general.row.shell.title")}
        description={language.t("settings.general.row.shell.description")}
      >
        {(row) => (
          <SettingsSelect
            {...row}
            value={shell.selected().id}
            // A shell's id is its path. Auto has none, and one that is named by its path says it already.
            options={shell.options().map((option) => ({
              value: option.id,
              label: option.label,
              note: option.value && option.id !== option.value ? option.id : undefined,
              mono: true,
            }))}
            onChange={(id) => shell.select(shell.options().find((option) => option.id === id))}
          />
        )}
      </SettingsRow>
    </SettingsSection>
  )
}

// What happens when the last window closes: the desktop's, and hidden where it answers nothing (no tray).
function Background() {
  const ctx = useFrameContext()
  const language = useLanguage()
  const platform = usePlatform()
  const desktop = platform.platform === "desktop" && !!platform.getBackgroundMode && !!platform.setBackgroundMode
  const [mode, { mutate }] = createResource(
    () => desktop,
    () => Promise.resolve(platform.getBackgroundMode?.()).catch(() => "auto" as const),
    { initialValue: undefined },
  )
  return (
    <Show when={mode.latest}>
      {(current) => (
        <SettingsSection
          title="vxs.settings.general.background"
          description={language.t("settings.general.background.description")}
        >
          <SettingsRow
            title={language.t("settings.general.background.row.title")}
            description={language.t(`settings.general.background.${current()}.description`)}
          >
            {(row) => (
              <SettingsSelect
                {...row}
                value={current()}
                options={[
                  { value: "auto", label: language.t("settings.general.background.option.auto") },
                  { value: "always", label: language.t("settings.general.background.option.always") },
                  { value: "never", label: language.t("settings.general.background.option.never") },
                ]}
                onChange={(next) => {
                  const previous = current()
                  mutate(next)
                  void Promise.resolve(platform.setBackgroundMode?.(next)).catch(() => {
                    mutate(previous)
                    announce(language.t("settings.general.background.saveFailed"))
                  })
                }}
              />
            )}
          </SettingsRow>
        </SettingsSection>
      )}
    </Show>
  )
}

export default defineSettingsPage({
  ...settingsEntry("general"),
  component: GeneralPage,
  search: [
    { section: "vxs.settings.general.working", keywords: ["follow-up behavior", "stop button", "steer", "queue"] },
    { section: "vxs.settings.general.crash", keywords: ["privacy", "reports"] },
    { section: "vxs.settings.general.crash", row: "vxs.settings.general.crash.share", keywords: ["privacy"] },
    { section: "vxs.settings.general.usage", keywords: ["privacy", "analytics", "telemetry"] },
    {
      section: "vxs.settings.general.usage",
      row: "vxs.settings.general.usage.share",
      keywords: ["privacy", "analytics", "telemetry"],
    },
    { section: "vxs.settings.general.data", keywords: ["restore", "defaults", "reset"] },
    { section: "vxs.settings.general.verified", keywords: ["second opinion", "code review after each task", "judge"] },
    {
      section: "vxs.settings.general.verified",
      row: "vxs.settings.general.routing",
      keywords: ["routing", "judge", "model"],
    },
    { section: "vxs.settings.general.verified", row: "vxs.settings.general.judge", keywords: ["check", "verify"] },
    { section: "vxs.settings.general.verified", row: "vxs.settings.general.scope", keywords: ["thorough"] },
    { section: "vxs.settings.general.terminal", keywords: ["terminal shell", "bash", "zsh", "powershell"] },
    {
      section: "vxs.settings.general.background",
      keywords: ["keep running in the background", "tray", "window", "close"],
    },
  ],
})
