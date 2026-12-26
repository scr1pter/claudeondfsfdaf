// Settings › Agents › Workflows with Vector Playbooks (U39B, the Settings-More board). The Workflows settings, the
// Playbooks list and the way into Connected tools. State and saves come from the same controllers as today's Agents
// page (components/settings-v2); this file only draws them. `WorkflowSections` is for the Agents page to reuse.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import type { Config } from "@vectordevai/sdk/v2/client"
import { createSignal, createUniqueId, For, Show, Suspense } from "solid-js"
import { nothingRunning } from "@/components/settings-v2/subagent-switches"
import { usePlaybooks } from "@/components/settings-v2/use-playbooks"
import { useRunningWork } from "@/components/settings-v2/use-running-work"
import { MODE_OPTIONS, useWorkflowForm } from "@/components/settings-v2/use-workflow-form"
import { CEILING_FIELDS } from "@/components/settings-v2/workflow-settings-model"
import { useLanguage } from "@/context/language"
import { useServerSync } from "@/context/server-sync"
import { oneClick, oneKey } from "@/utils/one-press"
import { useFrameContext } from "../../frame/frame-context"
import { SettingsNote, SettingsPage, SettingsRow, SettingsSection, SettingsSelect, SettingsSwitch } from "../parts"
import { keepFocusWhile } from "./give-focus-back"
import { ConnectedToolsLink } from "./link-row"
import { useStopWorkQuestion } from "./stop-work"
import "./playbooks.css"

export default function PlaybooksPage() {
  const ctx = useFrameContext()
  return (
    <SettingsPage title={ctx.t("vxs.settings.playbooks.title")} subtitle={ctx.t("vxs.settings.playbooks.subtitle")}>
      <p data-vxs-playbooks="above">{ctx.t("vxs.settings.playbooks.above")}</p>
      <WorkflowSections />
    </SettingsPage>
  )
}

export function WorkflowSections() {
  const language = useLanguage()
  const serverSync = useServerSync()
  const work = useRunningWork({ settled: true })
  const question = useStopWorkQuestion()
  // Saving reloads the engine, so it asks first while something is working, as today's page does.
  const confirm = (title: string, apply: () => void) => {
    void work.currentWork().then((current) => {
      if (nothingRunning(current)) return apply()
      question.ask({ title, work: current, confirm: language.t("vxs.settings.playbooks.confirm"), onConfirm: apply })
    })
  }
  const owned = () => work.capabilities().subagentLimits && work.owner() === true
  const unsupported = () => serverSync().capabilitiesRead() && !work.capabilities().subagentLimits
  return (
    <div data-vxs-playbooks="">
      {/* Reading the owner check suspends while it runs; without this the whole page would be blank. */}
      <Suspense fallback={<SettingsNote live>{language.t("vxs.settings.playbooks.loading")}</SettingsNote>}>
        <Show
          when={owned() && serverSync().globalConfig()}
          fallback={
            <SettingsNote live>
              {serverSync().globalConfigFailed()
                ? language.t("vxs.settings.playbooks.unreadable")
                : unsupported()
                  ? language.t("vxs.settings.playbooks.unsupported")
                  : work.owner() === false
                    ? language.t("vxs.settings.playbooks.owner")
                    : language.t("vxs.settings.playbooks.loading")}
            </SettingsNote>
          }
        >
          {(config) => <Workflows config={config()} confirm={confirm} save={work.saveConfig} />}
        </Show>
      </Suspense>
      <Show when={work.capabilities().connections}>
        <ConnectedToolsLink />
      </Show>
      {question.dialog()}
    </div>
  )
}

function Workflows(props: {
  config: Config & { locked?: readonly string[] }
  confirm: (title: string, apply: () => void) => void
  save: (patch: Config) => Promise<void>
}) {
  const language = useLanguage()
  const id = createUniqueId()
  const form = useWorkflowForm(props)
  keepFocusWhile(form.saving)
  // The message goes as soon as one writes again; the next Save reads the fields anew.
  const [written, setWritten] = createSignal(false)
  const error = () => (written() ? undefined : form.error())
  // They have no default to go back to, so a reset leaves them.
  const keeps = () => form.settings().ceilings.usd !== undefined || form.settings().ceilings.tokens !== undefined
  return (
    <SettingsSection
      title="vxs.settings.playbooks.workflows"
      description={language.t("vxs.settings.playbooks.workflows.text")}
    >
      <Show when={form.fixed()}>
        {(by) => <SettingsNote kind="text">{language.t(`vxs.settings.playbooks.fixed.${by()}`)}</SettingsNote>}
      </Show>
      <SettingsRow
        title={language.t("vxs.settings.playbooks.switch")}
        description={language.t("vxs.settings.playbooks.switch.text")}
      >
        {(row) => (
          <SettingsSwitch
            {...row}
            checked={form.settings().enabled}
            disabled={form.saving() || !!form.fixed()}
            onChange={form.toggle}
          />
        )}
      </SettingsRow>
      <Show when={form.settings().enabled}>
        <SettingsRow
          title={language.t("vxs.settings.playbooks.before")}
          description={language.t("vxs.settings.playbooks.before.text")}
        >
          {(row) => (
            <SettingsSelect
              {...row}
              value={form.settings().mode}
              options={MODE_OPTIONS}
              menuWidth={260}
              disabled={!!form.fixed()}
              busy={form.saving()}
              onChange={form.pickMode}
            />
          )}
        </SettingsRow>
      </Show>
      <div data-part="limits">
        <div data-part="fields" role="group" aria-label={language.t("vxs.settings.playbooks.limits")}>
          <For each={CEILING_FIELDS}>
            {(field) => (
              <label for={`${id}-${field.key}`}>
                <span>{field.label}</span>
                <input
                  id={`${id}-${field.key}`}
                  inputmode={field.integer ? "numeric" : "decimal"}
                  autocomplete="off"
                  placeholder={field.placeholder}
                  disabled={form.saving()}
                  // The message names its field first ("Agents at once: enter ...").
                  aria-invalid={error()?.startsWith(field.label) || undefined}
                  aria-describedby={error()?.startsWith(field.label) ? `${id}-error` : undefined}
                  value={form.draft[field.key] ?? ""}
                  onInput={(event) => {
                    form.setDraft(field.key, event.currentTarget.value)
                    setWritten(true)
                  }}
                />
              </label>
            )}
          </For>
        </div>
        <Show when={error()}>
          <p id={`${id}-error`} data-part="error" role="alert">
            {error()}
          </p>
        </Show>
        <Show when={keeps()}>
          <p id={`${id}-keeps`} data-part="line">
            {language.t("vxs.settings.playbooks.reset.keeps")}
          </p>
        </Show>
        <div data-part="buttons">
          <VxsButton
            kind="ghost"
            size={24}
            disabled={form.saving()}
            aria-describedby={keeps() ? `${id}-keeps` : undefined}
            onClick={form.reset}
          >
            {language.t("vxs.settings.playbooks.reset")}
          </VxsButton>
          <VxsButton
            size={24}
            disabled={form.saving()}
            onClick={() => {
              setWritten(false)
              form.save()
            }}
          >
            {language.t("vxs.settings.playbooks.save")}
          </VxsButton>
        </div>
      </div>
      <Playbooks />
    </SettingsSection>
  )
}

export function Playbooks() {
  const language = useLanguage()
  const id = createUniqueId()
  const list = usePlaybooks()
  const meta = (entry: { version: string; current: boolean; installed: boolean }) =>
    [
      language.t("vxs.settings.playbooks.version", { version: entry.version }),
      entry.current
        ? language.t("vxs.settings.playbooks.current")
        : entry.installed
          ? language.t("vxs.settings.playbooks.differs")
          : undefined,
    ]
      .filter(Boolean)
      .join(" · ")
  return (
    <div data-part="playbooks">
      <div data-part="head">
        <div data-part="words">
          <div id={id} data-part="title">
            {language.t("vxs.settings.playbooks.list")}
          </div>
          <div data-part="description">{language.t("vxs.settings.playbooks.list.text")}</div>
        </div>
        <VxsButton
          kind="ghost"
          size={24}
          disabled={list.entries.loading || Boolean(list.busy())}
          onClick={() => void list.refetch()}
        >
          {language.t("vxs.settings.playbooks.refresh")}
        </VxsButton>
      </div>
      <Show when={list.problem()}>
        {(text) => (
          <p data-part="error" role="alert">
            {text()}
          </p>
        )}
      </Show>
      <Show
        when={!list.entries.loading}
        fallback={<p data-part="line">{language.t("vxs.settings.playbooks.list.loading")}</p>}
      >
        <Show
          when={list.entries()?.length}
          fallback={
            <Show when={list.entries() && !list.problem()}>
              <p data-part="line">{language.t("vxs.settings.playbooks.list.none")}</p>
            </Show>
          }
        >
          <ul aria-labelledby={id}>
            <For each={list.entries()}>
              {(entry) => (
                <li>
                  <span data-part="glyph" aria-hidden="true">
                    <VxsIcon name="settings-agents" size={14} />
                  </span>
                  <div data-part="words">
                    <div data-part="name">{entry.name}</div>
                    <div data-part="meta">{meta(entry)}</div>
                    <Show when={list.asked() === entry.name}>
                      <div data-part="meta" role="status">
                        {language.t("vxs.settings.playbooks.replace.ask", { file: `${entry.name}.json` })}
                      </div>
                    </Show>
                  </div>
                  <Show
                    when={!entry.current}
                    fallback={<span data-part="installed">{language.t("vxs.settings.playbooks.current")}</span>}
                  >
                    <VxsButton
                      kind={entry.installed ? "ghost" : "secondary"}
                      size={24}
                      disabled={Boolean(list.busy())}
                      aria-label={language.t(
                        entry.installed
                          ? "vxs.settings.playbooks.replace.named"
                          : "vxs.settings.playbooks.install.named",
                        { name: entry.name },
                      )}
                      onKeyDown={oneKey}
                      onClick={oneClick(() => void list.install(entry))}
                    >
                      {language.t(
                        list.busy() === entry.name
                          ? "vxs.settings.playbooks.installing"
                          : list.asked() === entry.name
                            ? "vxs.settings.playbooks.replace.yes"
                            : entry.installed
                              ? "vxs.settings.playbooks.replace"
                              : "vxs.settings.playbooks.install",
                      )}
                    </VxsButton>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Show>
    </div>
  )
}
