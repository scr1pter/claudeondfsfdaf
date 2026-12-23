// Settings › Agents › Workflows with Vector Playbooks (U39B, the Settings-More board). The Workflows settings, the
// Playbooks list and the way into Connected tools. State and saves come from the same controllers as today's Agents
// page (components/settings-v2); this file only draws them. `WorkflowSections` is for the Agents page to reuse.
import { Dialog } from "@kobalte/core/dialog"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogFooter } from "@vectordevai/ui/signature/recipes/dialog"
import type { Config } from "@vectordevai/sdk/v2/client"
import { createResource, createSignal, createUniqueId, For, Show } from "solid-js"
import { stopWorkDescription, nothingRunning, type RunningWork } from "@/components/settings-v2/subagent-switches"
import { usePlaybooks } from "@/components/settings-v2/use-playbooks"
import { useRunningWork } from "@/components/settings-v2/use-running-work"
import { MODE_OPTIONS, useWorkflowForm } from "@/components/settings-v2/use-workflow-form"
import { CEILING_FIELDS } from "@/components/settings-v2/workflow-settings-model"
import { useLanguage } from "@/context/language"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { createConnectClient } from "@/features/connect/client"
import { useFrameContext } from "../../frame/frame-context"
import { defineSettingsPage } from "../../registry/settings-pages"
import { SettingsNote, SettingsPage, SettingsRow, SettingsSection, SettingsSelect, SettingsSwitch } from "../parts"
import { settingsEntry } from "../search-index"
import { useSettingsRepository } from "../shell"
import "./playbooks.css"

function PlaybooksPage() {
  const ctx = useFrameContext()
  return (
    <SettingsPage
      title={ctx.t("vxs.settings.playbooks.title")}
      subtitle={ctx.t("vxs.settings.playbooks.subtitle")}
    >
      <p data-vxs-playbooks="above">{ctx.t("vxs.settings.playbooks.above")}</p>
      <WorkflowSections />
    </SettingsPage>
  )
}

export function WorkflowSections() {
  const language = useLanguage()
  const serverSync = useServerSync()
  const work = useRunningWork()
  const [ask, setAsk] = createSignal<{ title: string; work: RunningWork; apply: () => void }>()
  // Saving reloads the engine, so it asks first while something is working, as today's page does.
  const confirm = (title: string, apply: () => void) => {
    void work.currentWork().then((current) => {
      if (nothingRunning(current)) return apply()
      setAsk({ title, work: current, apply })
    })
  }
  const owned = () => work.capabilities().subagentLimits && work.owner() === true
  return (
    <div data-vxs-playbooks="">
      <Show
        when={owned() && serverSync().globalConfig()}
        fallback={
          <SettingsNote live>
            {serverSync().globalConfigFailed()
              ? language.t("vxs.settings.playbooks.unreadable")
              : work.owner() === false
                ? language.t("vxs.settings.playbooks.owner")
                : language.t("vxs.settings.playbooks.loading")}
          </SettingsNote>
        }
      >
        {(config) => <Workflows config={config()} confirm={confirm} save={work.saveConfig} />}
      </Show>
      <Show when={work.capabilities().connections}>
        <ConnectedToolsLink />
      </Show>
      <Show when={ask()}>
        {(question) => (
          <VxsDialog
            open
            width={440}
            class="vxs-stop-work"
            onOpenChange={(open: boolean) => {
              if (!open) setAsk(undefined)
            }}
          >
            <div data-vxs="dialog-header">
              <div data-part="titles">
                <Dialog.Title data-part="title">{question().title}</Dialog.Title>
                <Dialog.Description data-part="description">
                  {stopWorkDescription(question().work)}
                </Dialog.Description>
              </div>
            </div>
            <VxsDialogFooter>
              <VxsButton kind="ghost" onClick={() => setAsk(undefined)}>
                {language.t("vxs.settings.playbooks.cancel")}
              </VxsButton>
              <VxsButton
                kind="primary"
                onClick={() => {
                  const apply = question().apply
                  setAsk(undefined)
                  apply()
                }}
              >
                {language.t("vxs.settings.playbooks.confirm")}
              </VxsButton>
            </VxsDialogFooter>
          </VxsDialog>
        )}
      </Show>
    </div>
  )
}

function Workflows(props: {
  config: Config
  confirm: (title: string, apply: () => void) => void
  save: (patch: Config) => Promise<void>
}) {
  const language = useLanguage()
  const id = createUniqueId()
  const form = useWorkflowForm(props)
  return (
    <SettingsSection title="vxs.settings.playbooks.workflows" description={language.t("vxs.settings.playbooks.workflows.text")}>
      <SettingsRow
        title={language.t("vxs.settings.playbooks.switch")}
        description={language.t("vxs.settings.playbooks.switch.text")}
      >
        {(row) => (
          <SettingsSwitch
            {...row}
            checked={form.settings().enabled}
            disabled={form.saving()}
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
                  value={form.draft[field.key] ?? ""}
                  onInput={(event) => form.setDraft(field.key, event.currentTarget.value)}
                />
              </label>
            )}
          </For>
        </div>
        <Show when={form.error()}>
          <p data-part="error" role="alert">
            {form.error()}
          </p>
        </Show>
        <div data-part="buttons">
          <VxsButton kind="ghost" size={24} disabled={form.saving()} onClick={form.reset}>
            {language.t("vxs.settings.playbooks.reset")}
          </VxsButton>
          <VxsButton size={24} disabled={form.saving()} onClick={form.save}>
            {language.t("vxs.settings.playbooks.save")}
          </VxsButton>
        </div>
      </div>
      <Playbooks />
    </SettingsSection>
  )
}

function Playbooks() {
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
                      onClick={() => void list.install(entry)}
                    >
                      {language.t(
                        list.busy() === entry.name
                          ? "vxs.settings.playbooks.installing"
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

/** Connected tools has its own place; the page keeps one row that says how many there are and opens it. */
function ConnectedToolsLink() {
  const ctx = useFrameContext()
  const sdk = useServerSDK()
  const repository = useSettingsRepository()
  const [members] = createResource(repository, (directory) =>
    createConnectClient(sdk().ensureDirSdkContext(directory).client)
      .list(undefined, AbortSignal.timeout(30_000))
      .catch(() => undefined),
  )
  const counts = () => {
    const list = members.state === "ready" ? members() : undefined
    if (!list) return undefined
    return ctx.t("vxs.settings.playbooks.tools.counts", {
      project: repository()?.split(/[\\/]/).filter(Boolean).at(-1) ?? "",
      count: list.length,
      local: list.filter((member) => member.place === "local").length,
    })
  }
  return (
    <SettingsSection
      title="vxs.settings.playbooks.tools"
      description={ctx.t("vxs.settings.playbooks.tools.text")}
    >
      <div data-part="tools">
        <span data-part="glyph" aria-hidden="true">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <circle cx="6" cy="12" r="2.5" />
            <circle cx="18" cy="6" r="2.5" />
            <circle cx="18" cy="18" r="2.5" />
            <path d="M8.3 11l7.4-3.8M8.3 13l7.4 3.8" />
          </svg>
        </span>
        <div data-part="words">
          <div data-part="name">{ctx.t("vxs.settings.playbooks.tools")}</div>
          <Show when={counts()}>
            <div data-part="meta">{counts()}</div>
          </Show>
        </div>
        <VxsButton kind="ghost" onClick={() => ctx.openPlace("connections")}>
          {ctx.t("vxs.settings.playbooks.tools.open")}
          <VxsIcon name="chevron-right" size={12} />
        </VxsButton>
      </div>
    </SettingsSection>
  )
}

export default defineSettingsPage({
  ...settingsEntry("playbooks"),
  component: PlaybooksPage,
  search: [
    { section: "vxs.settings.playbooks.workflows", keywords: ["limits", "playbooks", "install", "approval"] },
    { section: "vxs.settings.playbooks.tools", keywords: ["mcp", "connections"] },
  ],
})
