// Settings › Hands (U39A), over the same hook as today's page (use-computer-settings.ts). The first-run question is
// never drawn here: turning Hands on opens features/computer/onboarding.tsx, which decides what the person sees.
import type { Computer } from "@vectordevai/schema/computer"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import { createUniqueId, For, onCleanup, Show } from "solid-js"
import { ComputerSettings } from "@/components/settings-v2/computer-model"
import { PERMISSION_STATUS, useComputerSettings } from "@/components/settings-v2/use-computer-settings"
import { usePlatform } from "@/context/platform"
import { ComputerInputSetup } from "@/features/computer/input-setup"
import { ComputerMainCopy } from "@/features/computer/main-copy"
import { oneClick, oneKey } from "@/utils/one-press"
import { useFrameContext } from "../../frame/frame-context"
import {
  SettingsCard,
  SettingsCardRow,
  SettingsNote,
  SettingsPage,
  SettingsRow,
  SettingsSection,
  SettingsSegmented,
  SettingsSelect,
  SettingsStatus,
  SettingsSwitch,
} from "../parts"
import "./hands.css"

const TONE = { ready: "ready", preview: "ready", setup: "needs", failed: "needs", off: "off" } as const
const PERMISSION_TEXT: Record<string, "vxs.settings.hands.screen" | "vxs.settings.hands.accessibility" | undefined> = {
  screen: "vxs.settings.hands.screen",
  accessibility: "vxs.settings.hands.accessibility",
}

export default function HandsPage() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  return (
    <SettingsPage title={ctx.t("vxs.settings.page.hands")} subtitle={ctx.t("vxs.settings.hands.subtitle")}>
      <Show
        when={platform.computer}
        fallback={<SettingsNote kind="box">{ctx.t("vxs.settings.hands.desktop")}</SettingsNote>}
      >
        {(computer) => <Hands computer={computer()} />}
      </Show>
    </SettingsPage>
  )
}

function Hands(props: { computer: Computer.ComputerPlatform }) {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const id = createUniqueId()
  const page = useComputerSettings(props.computer, { browse: true })
  const store = page.store
  // The board's apostrophes are curly; the words themselves are today's.
  const t = (...args: Parameters<typeof page.t>) => page.t(...args).replaceAll("'", "’")
  const permissions = () => page.rows().filter((row) => row.id === "screen" || row.id === "accessibility")
  // Standing advice from macOS, not a state: it is the tooltip of the Screen Recording row.
  const notices = () => page.rows().filter((row) => !permissions().includes(row) && row.id !== "recording-reminder")
  const pane = () => (permissions().find((row) => row.status !== "granted") ?? permissions()[0])?.open
  const about = (field: keyof Computer.ComputerPrefs, text?: string) => {
    if (!page.settings() || !page.locked(field)) return text
    return (
      <>
        {text} <span data-part="managed">{t("computer.settings.managed")}</span>
      </>
    )
  }
  const stop = () =>
    t("computer.settings.stop.description", { shortcut: "\n" })
      .split("\n")
      .map((text) => text.trimEnd())

  return (
    <div data-vxs-hands="">
      <SettingsSection label={t("computer.settings.use")}>
        <SettingsRow title={t("computer.settings.use")} description={t("computer.onboarding.description")}>
          {(row) => (
            <>
              <Show when={page.pill()}>
                {(pill) => <SettingsStatus tone={TONE[pill().kind]}>{t(pill().key)}</SettingsStatus>}
              </Show>
              <SettingsSwitch
                {...row}
                checked={page.settings()?.prefs.enabled === true && page.settings()?.policy.enabled === true}
                disabled={
                  !props.computer.supported || page.busy() || page.locked("enabled") || page.locked("consentedAt")
                }
                onChange={(next) => void page.use(next)}
              />
            </>
          )}
        </SettingsRow>
        <Show when={page.settings() && (page.locked("enabled") || page.locked("consentedAt"))}>
          <SettingsNote>{t("computer.settings.managed")}</SettingsNote>
        </Show>
        <Show when={page.pill()?.note}>{(note) => <SettingsNote live>{t(note())}</SettingsNote>}</Show>
        <Show when={store.state.error}>
          {(error) => (
            <p data-part="error" role="alert">
              {t(error())}
            </p>
          )}
        </Show>
        <Show when={store.state.failed}>
          <div data-part="below">
            <VxsButton
              kind="secondary"
              size={24}
              disabled={store.state.checking}
              onClick={() => void page.controller.check()}
            >
              {t("computer.action.checkAgain")}
            </VxsButton>
          </div>
        </Show>
      </SettingsSection>

      <Show when={props.computer.supported && page.settings()}>
        {(current) => (
          <>
            <SettingsSection
              title="vxs.settings.hands.permissions"
              description={t(
                page.os() === "macos"
                  ? "computer.onboarding.macos.instruction"
                  : "computer.onboarding.windows.description",
              )}
              actions={
                <>
                  <Show when={pane()}>
                    {(target) => (
                      <VxsButton
                        kind="ghost"
                        size={24}
                        disabled={page.busy()}
                        onClick={() => void page.controller.openPane(target())}
                      >
                        {t("computer.action.openSystemSettings")}
                      </VxsButton>
                    )}
                  </Show>
                  <VxsButton
                    kind="ghost"
                    size={24}
                    disabled={store.state.checking}
                    onClick={() => void page.controller.check()}
                  >
                    {t("computer.action.checkAgain")}
                  </VxsButton>
                </>
              }
            >
              <Show when={page.os() === "windows"}>
                <ComputerInputSetup
                  computer={props.computer}
                  value={store.state.permissions?.windows?.inputSetup}
                  disabled={page.busy() || !current().prefs.consentedAt}
                  onChange={page.controller.inputSetupChanged}
                  onResume={store.state.phase === "paused" ? () => props.computer.command("resume") : undefined}
                />
              </Show>
              <For each={permissions()}>
                {(row) => (
                  <SettingsRow
                    title={t(row.title)}
                    description={ctx.t(PERMISSION_TEXT[row.id] ?? "vxs.settings.hands.screen")}
                  >
                    <span
                      data-part="granted"
                      data-permission={row.id}
                      data-status={row.status}
                      title={row.id === "screen" ? t("computer.onboarding.macos.recordingReminder") : undefined}
                    >
                      <Show when={row.status === "granted"} fallback={<span data-part="diamond" aria-hidden="true" />}>
                        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                          <g fill="none" stroke="currentColor" stroke-width="1.5">
                            <circle cx="6" cy="6" r="4.75" />
                            <path d="M3.9 6.1l1.4 1.4 2.8-2.9" stroke-linecap="round" stroke-linejoin="round" />
                          </g>
                        </svg>
                      </Show>
                      {t(PERMISSION_STATUS[row.status ?? "unknown"])}
                    </span>
                  </SettingsRow>
                )}
              </For>
              <For each={notices()}>
                {(row) => (
                  <SettingsRow title={t(row.title)} description={row.description && t(row.description)}>
                    <Show when={row.open}>
                      {(target) => (
                        <VxsButton
                          kind="secondary"
                          size={24}
                          disabled={page.busy()}
                          onClick={() => void page.controller.openPane(target())}
                        >
                          {t(
                            target() === "windows-capture"
                              ? "computer.action.openPrivacy"
                              : "computer.action.openSystemSettings",
                          )}
                        </VxsButton>
                      )}
                    </Show>
                    <Show when={store.state.permissions?.canReset && row.reset}>
                      {(target) => (
                        <VxsButton
                          kind="secondary"
                          size={24}
                          disabled={page.busy()}
                          onClick={() => void page.controller.reset(target())}
                        >
                          {t("computer.action.reset")}
                        </VxsButton>
                      )}
                    </Show>
                  </SettingsRow>
                )}
              </For>
            </SettingsSection>

            <SettingsSection title="vxs.settings.hands.working">
              <Show when={page.os() === "macos"}>
                <SettingsRow
                  title={ctx.t("vxs.settings.hands.mode")}
                  description={about(
                    "mode",
                    t(
                      page.effective()?.mode === "background"
                        ? "computer.mode.background.description"
                        : "computer.mode.foreground.description",
                    ),
                  )}
                >
                  <SettingsSegmented
                    label={ctx.t("vxs.settings.hands.mode")}
                    value={page.effective()?.mode ?? "foreground"}
                    options={[
                      { value: "foreground", label: t("computer.mode.foreground") },
                      { value: "background", label: t("computer.mode.background") },
                    ]}
                    disabled={page.busy() || page.locked("mode")}
                    onChange={(mode) => void page.controller.setPrefs({ mode })}
                  />
                </SettingsRow>
                <SettingsRow title={t("computer.settings.mouse")} description={about("pointer")}>
                  <SettingsSegmented
                    label={t("computer.settings.mouse")}
                    value={current().prefs.pointer}
                    options={[
                      { value: "ask", label: t("computer.settings.mouse.ask") },
                      { value: "take", label: t("computer.settings.mouse.take") },
                    ]}
                    disabled={page.busy() || page.locked("pointer")}
                    onChange={(pointer) => void page.controller.setPrefs({ pointer })}
                  />
                </SettingsRow>
              </Show>
              <SettingsRow
                title={t("computer.settings.keepAwake")}
                description={about("keepAwake", t("computer.settings.keepAwake.description"))}
              >
                {(row) => (
                  <SettingsSwitch
                    {...row}
                    checked={page.effective()?.keepAwake === true}
                    disabled={page.busy() || page.locked("keepAwake")}
                    onChange={(keepAwake) => void page.controller.setPrefs({ keepAwake })}
                  />
                )}
              </SettingsRow>
              <SettingsRow title={t("computer.settings.notifications")} description={about("notify")}>
                {(row) => (
                  <SettingsSwitch
                    {...row}
                    checked={current().prefs.notify === true}
                    disabled={page.busy() || page.locked("notify")}
                    onChange={(notify) => void page.controller.setPrefs({ notify })}
                  />
                )}
              </SettingsRow>
              <SettingsRow
                title={t("computer.settings.training")}
                description={about("training", t("computer.settings.training.description"))}
              >
                {(row) => (
                  <SettingsSwitch
                    {...row}
                    checked={current().prefs.training !== true}
                    disabled={page.busy() || page.locked("training")}
                    onChange={(kept) => void page.controller.setPrefs({ training: !kept })}
                  />
                )}
              </SettingsRow>
              <SettingsRow
                title={t("computer.settings.stop")}
                description={
                  <>
                    {stop()[0]}{" "}
                    <kbd data-part="chord">{ComputerMainCopy.chord(current().prefs.stopChord, page.os())}</kbd>
                    {stop()[1]}
                    {about("stopChord")}
                    <Show when={store.recording}>
                      <input
                        type="text"
                        data-part="recorder"
                        data-dialog-keys="capture"
                        readOnly
                        aria-label={t("computer.settings.stop.record")}
                        aria-describedby={store.chord ? `${id}-chord` : undefined}
                        placeholder={t("computer.settings.stop.record")}
                        ref={(element) => {
                          // On the input itself, not Solid's delegation, so stopping the event keeps Esc from the frame.
                          element.addEventListener("keydown", page.record)
                          closeOnLeave(element, () => page.setStore({ recording: false, chord: undefined }))
                          queueMicrotask(() => element.focus())
                        }}
                      />
                      <Show when={store.chord}>
                        {(reason) => (
                          <span id={`${id}-chord`} data-part="error" role="alert">
                            {t(
                              reason() === "reserved"
                                ? "computer.settings.stop.reserved"
                                : "computer.settings.stop.invalid",
                            )}
                          </span>
                        )}
                      </Show>
                    </Show>
                  </>
                }
              >
                <VxsButton
                  kind="ghost"
                  size={24}
                  disabled={page.busy() || store.recording || page.locked("stopChord")}
                  onClick={() => page.setStore({ recording: true, chord: undefined })}
                >
                  {t("computer.action.change")}
                </VxsButton>
              </SettingsRow>
            </SettingsSection>

            <SettingsSection
              title="vxs.settings.hands.always"
              body={page.always().length > 0 ? "plain" : "rows"}
              actions={
                page.always().length > 0 ? (
                  <VxsButton
                    kind="ghost"
                    size={24}
                    disabled={page.busy()}
                    onClick={() => void page.controller.removeAllAlways()}
                  >
                    {t("computer.action.removeAll")}
                  </VxsButton>
                ) : undefined
              }
            >
              <Show
                when={page.always().length > 0}
                fallback={<p data-part="empty">{t("computer.settings.always.empty")}</p>}
              >
                <SettingsCard label={ctx.t("vxs.settings.hands.always")}>
                  <For each={page.always()}>
                    {(app) => (
                      <SettingsCardRow
                        glyph="window"
                        title={app.name}
                        description={
                          [
                            app.publisher
                              ? t("computer.ask.publisher", { publisher: app.publisher })
                              : app.teamId && t("computer.settings.always.team", { teamId: app.teamId }),
                            app.addedAt && t("computer.settings.always.added", { date: page.date(app.addedAt) }),
                          ]
                            .filter(Boolean)
                            .join(" · ") || undefined
                        }
                      >
                        <VxsButton
                          kind="ghost"
                          size={24}
                          aria-label={ctx.t("vxs.settings.hands.remove", { app: app.name })}
                          disabled={page.busy()}
                          onKeyDown={oneKey}
                          onClick={oneClick(() => void page.controller.removeAlways(app.key))}
                        >
                          {t("computer.action.remove")}
                        </VxsButton>
                      </SettingsCardRow>
                    )}
                  </For>
                </SettingsCard>
              </Show>
              <Show when={current().alwaysReset}>
                <SettingsNote>{t("computer.settings.always.reset")}</SettingsNote>
              </Show>
              <Show when={current().policy.allowAlways !== true}>
                <SettingsNote>{t("computer.ask.always.company")}</SettingsNote>
              </Show>
            </SettingsSection>

            <Show when={current().policy.managed === true && page.company()}>
              {(rules) => (
                <SettingsSection
                  title="vxs.settings.hands.company"
                  description={t("computer.settings.company.description")}
                  body="plain"
                >
                  <For
                    each={[
                      { title: t("computer.settings.company.allowed"), apps: rules().allowed },
                      { title: t("computer.settings.company.denied"), apps: rules().denied },
                    ].filter((group) => group.apps.length > 0)}
                  >
                    {(group) => (
                      <div data-part="group">
                        <h3>{group.title}</h3>
                        <SettingsCard label={group.title}>
                          <For each={group.apps}>
                            {(app) => <SettingsCardRow height={40} glyph="window" title={app.name} />}
                          </For>
                        </SettingsCard>
                      </div>
                    )}
                  </For>
                  <For each={rules().ignored}>
                    {(rule) => <SettingsNote>{t("computer.policy.ignoredMacRule", { id: rule })}</SettingsNote>}
                  </For>
                </SettingsSection>
              )}
            </Show>

            <Show when={page.blocked()}>
              {(lists) => (
                <SettingsSection
                  title="vxs.settings.hands.blocked"
                  description={t("vxs.settings.hands.blocked.text")}
                  body="plain"
                >
                  <div data-part="group" data-blocked="builtin">
                    <h3>{t("computer.settings.blocked.builtIn")}</h3>
                    <SettingsCard label={t("computer.settings.blocked.builtIn")}>
                      <For each={lists().never}>
                        {(group) => (
                          <SettingsCardRow height={40} glyph={<Mark />} title={t(group.title)}>
                            <Show when={"description" in group && group.description}>
                              {(description) => <span data-part="aside">{t(description())}</span>}
                            </Show>
                          </SettingsCardRow>
                        )}
                      </For>
                    </SettingsCard>
                  </div>
                  <Show when={lists().defaults.length > 0}>
                    <div data-part="group" data-blocked="default">
                      <h3>{t("computer.settings.blocked.default")}</h3>
                      <SettingsCard label={t("computer.settings.blocked.default")}>
                        <For each={lists().defaults}>
                          {(row) => {
                            const name = () => (row.title ? t(row.title) : (row.name ?? ""))
                            return (
                              <SettingsCardRow height={44} glyph={<Mark allowed={row.allowed} />} title={name()}>
                                <Show when={row.allowed}>
                                  <span data-part="aside">{ctx.t("vxs.settings.hands.allowed")}</span>
                                </Show>
                                <VxsButton
                                  kind="secondary"
                                  size={24}
                                  aria-label={ctx.t(
                                    row.allowed ? "vxs.settings.hands.block" : "vxs.settings.hands.allow",
                                    { app: name() },
                                  )}
                                  disabled={page.busy() || !row.editable}
                                  onClick={() =>
                                    void (row.allowed
                                      ? page.controller.blockDefault(row.keys)
                                      : page.controller.allowDefault(row.keys))
                                  }
                                >
                                  {t(row.allowed ? "computer.action.block" : "computer.action.allow")}
                                </VxsButton>
                              </SettingsCardRow>
                            )
                          }}
                        </For>
                      </SettingsCard>
                      <Show when={page.locked("unblocked")}>
                        <SettingsNote>{t("computer.settings.managed")}</SettingsNote>
                      </Show>
                    </div>
                  </Show>
                  <div data-part="group" data-blocked="yours">
                    <h3>{t("computer.settings.blocked.yours")}</h3>
                    <Show when={lists().yours.length > 0}>
                      <SettingsCard label={t("computer.settings.blocked.yours")}>
                        <For each={lists().yours}>
                          {(app) => (
                            <SettingsCardRow
                              glyph="window"
                              title={app.name}
                              description={
                                app.addedAt && t("computer.settings.always.added", { date: page.date(app.addedAt) })
                              }
                            >
                              <VxsButton
                                kind="secondary"
                                size={24}
                                aria-label={ctx.t("vxs.settings.hands.unblock", { app: app.name })}
                                disabled={page.busy() || !app.editable}
                                onClick={() => void page.controller.unblock(app.key)}
                              >
                                {t("computer.action.unblock")}
                              </VxsButton>
                            </SettingsCardRow>
                          )}
                        </For>
                      </SettingsCard>
                    </Show>
                    <Show when={page.locked("blocked")}>
                      <SettingsNote>{t("computer.settings.managed")}</SettingsNote>
                    </Show>
                    <Show
                      when={store.blocking && lists().search}
                      fallback={
                        <>
                          <div data-part="below">
                            <VxsButton
                              kind="secondary"
                              size={24}
                              disabled={page.busy() || page.locked("blocked") || !lists().search}
                              onClick={() => {
                                page.setStore("blocking", true)
                                page.search("")
                              }}
                            >
                              {t("computer.action.blockApp")}
                            </VxsButton>
                          </div>
                          <Show when={lists().searchOff}>{(note) => <SettingsNote>{t(note())}</SettingsNote>}</Show>
                        </>
                      }
                    >
                      <div data-part="search">
                        <VxsTextField
                          type="search"
                          icon="search"
                          class="vxs-hands-search"
                          aria-label={t("computer.settings.blocked.search")}
                          placeholder={t("computer.settings.blocked.search")}
                          autocomplete="off"
                          spellcheck={false}
                          value={store.query}
                          ref={(element: HTMLInputElement) => queueMicrotask(() => element.focus())}
                          onInput={(event) => page.search(event.currentTarget.value)}
                        />
                        <VxsButton kind="ghost" onClick={page.closeSearch}>
                          {t("computer.action.cancel")}
                        </VxsButton>
                      </div>
                      <Show when={store.results}>
                        {(results) => (
                          <Show
                            when={results().length > 0}
                            fallback={<SettingsNote live>{t("computer.settings.blocked.none")}</SettingsNote>}
                          >
                            <div data-part="results">
                              <SettingsCard label={t("computer.settings.blocked.search")}>
                                <For each={results()}>
                                  {(app) => (
                                    <SettingsCardRow height={40} title={app.name}>
                                      <VxsButton
                                        kind="secondary"
                                        size={24}
                                        aria-label={ctx.t("vxs.settings.hands.block", { app: app.name })}
                                        disabled={page.busy()}
                                        onClick={() =>
                                          void page.controller.block(app).then((done) => done && page.closeSearch())
                                        }
                                      >
                                        {t("computer.action.block")}
                                      </VxsButton>
                                    </SettingsCardRow>
                                  )}
                                </For>
                              </SettingsCard>
                            </div>
                          </Show>
                        )}
                      </Show>
                    </Show>
                  </div>
                </SettingsSection>
              )}
            </Show>

            <SettingsSection
              title="vxs.settings.hands.screenshots"
              description={t("computer.settings.screenshots.description")}
            >
              <SettingsRow title={t("computer.settings.screenshots.keep")} description={about("retention")}>
                {(row) => (
                  <SettingsSelect
                    {...row}
                    value={page.effective()?.retention ?? "task"}
                    options={page
                      .retention()
                      .map((value) => ({ value, label: t(ComputerSettings.RETENTION_LABEL[value]) }))}
                    menuWidth={260}
                    disabled={page.busy() || page.locked("retention")}
                    onChange={(retention) => void page.controller.setPrefs({ retention })}
                  />
                )}
              </SettingsRow>
              <Show
                when={store.state.deleted === undefined}
                fallback={
                  <p data-part="deleted" role="status">
                    {t("computer.settings.screenshots.deleted", { count: store.state.deleted ?? 0 })}
                  </p>
                }
              >
                <Show
                  when={store.confirming}
                  fallback={
                    <div data-part="delete">
                      <VxsButton
                        kind="danger"
                        disabled={store.state.deleting}
                        onClick={() => page.setStore("confirming", true)}
                      >
                        {t("computer.settings.screenshots.delete")}
                      </VxsButton>
                    </div>
                  }
                >
                  <div
                    data-part="confirm"
                    role="alertdialog"
                    aria-labelledby={`${id}-delete`}
                    aria-describedby={`${id}-delete-text`}
                  >
                    <div id={`${id}-delete`} data-part="question">
                      {t("computer.settings.screenshots.confirm.title")}
                    </div>
                    <div id={`${id}-delete-text`} data-part="answer">
                      {t("computer.settings.screenshots.confirm.description")}
                    </div>
                    <div data-part="buttons">
                      <VxsButton
                        kind="ghost"
                        ref={(element: HTMLButtonElement) => queueMicrotask(() => element.focus())}
                        onClick={() => page.setStore("confirming", false)}
                      >
                        {t("computer.action.cancel")}
                      </VxsButton>
                      <VxsButton kind="danger" disabled={store.state.deleting} onClick={page.remove}>
                        {t("common.delete")}
                      </VxsButton>
                    </div>
                  </div>
                </Show>
              </Show>
              <Show when={ComputerSettings.DOCS_URL}>
                {(url) => (
                  <div data-part="below">
                    <VxsButton kind="ghost" size={24} onClick={() => platform.openLink(url())}>
                      {t("computer.settings.docs")}
                    </VxsButton>
                  </div>
                )}
              </Show>
            </SettingsSection>
          </>
        )}
      </Show>
    </div>
  )
}

/** The board's two marks: they are smaller than the icon set's, and the bar runs the other way. */
function Mark(props: { allowed?: boolean }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <circle cx="12" cy="12" r="8.5" />
      <path d={props.allowed ? "M8.5 12.2l2.4 2.4 4.8-4.9" : "M6 6l12 12"} />
    </svg>
  )
}

// Closes the recorder when it loses focus. It takes a line of its own, so a press elsewhere closes it only after the
// release: closing at once would move the pressed button away before its click.
function closeOnLeave(element: HTMLElement, close: () => void) {
  const press = { down: false }
  const down = () => (press.down = true)
  const up = () => (press.down = false)
  document.addEventListener("pointerdown", down, true)
  document.addEventListener("pointerup", up, true)
  document.addEventListener("pointercancel", up, true)
  onCleanup(() => {
    document.removeEventListener("pointerdown", down, true)
    document.removeEventListener("pointerup", up, true)
    document.removeEventListener("pointercancel", up, true)
  })
  element.addEventListener("blur", () => {
    if (!press.down) return close()
    // A touch or pen taken over by scrolling ends in pointercancel, never pointerup.
    const done = () => {
      document.removeEventListener("pointerup", done)
      document.removeEventListener("pointercancel", done)
      setTimeout(close)
    }
    document.addEventListener("pointerup", done)
    document.addEventListener("pointercancel", done)
  })
}
