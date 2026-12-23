// Settings > Agents (U42A): the Settings-General board's page=agents over today's Subagents page. The switches, limits
// and workflow settings are today's (subagent-switches, subagent-limits, workflow-settings-model). What the board does
// not draw follows what it draws. Connected tools is a link row to its own place.
import { GENERAL_SUBAGENT_ID } from "@vectordevai/session-ui/subagent-identity"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import type { Config } from "@vectordevai/sdk/v2/client"
import { createEffect, createResource, createSignal, For, lazy, on, onCleanup, Show, Suspense } from "solid-js"
import { createStore } from "solid-js/store"
import {
  howManyFact,
  guestSubagentLimits,
  parseSubagentLimits,
  readSubagentLimits,
  SUBAGENT_LIMIT_DEFAULTS,
  SUBAGENT_LIMIT_FIELDS,
  subagentLimitsChanged,
  subagentLimitsPatch,
  subagentLimitsResetPatch,
  type SubagentLimitKey,
} from "@/components/settings-v2/subagent-limits"
import { agentEnabled, createAgentSwitchSaver, SPECIALIST_IDS } from "@/components/settings-v2/subagent-switches"
import {
  CEILING_FIELDS,
  ceilingText,
  readWorkflowSettings,
  workflowCeilingsPatch,
  workflowCeilingsResetPatch,
  workflowModePatch,
  workflowSwitchPatch,
  type CeilingKey,
  type WorkflowMode,
} from "@/components/settings-v2/workflow-settings-model"
import { createConnectClient } from "@/features/connect/client"
import { SUBAGENT_IDENTITIES } from "@/features/agents/identities"
import { externalAgentsApi } from "@/features/agents/external-agent-desktop"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { formatServerError } from "@/utils/server-errors"
import { showToast } from "@/utils/toast"
import { useFrameContext } from "../../frame/frame-context"
import { defineSettingsPage } from "../../registry/settings-pages"
import { useSettingsRepository } from "../page-data"
import {
  SettingsCard,
  SettingsCardRow,
  SettingsPage,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "../parts"
import { settingsEntry } from "../search-index"
import { useReloadConfirm, useServerOwner } from "./agent-settings"
import "./subagents.page.css"

// Today's own cards, loaded with their sheet only when this page draws them.
const Playbooks = lazy(() =>
  Promise.all([import("@/components/settings-v2/playbooks"), import("@/components/settings-v2/settings-v2.css")]).then(
    ([module]) => ({ default: module.SettingsPlaybooks }),
  ),
)
const ConnectedTools = lazy(() =>
  Promise.all([import("@/features/connect/connected-tools"), import("@/components/settings-v2/settings-v2.css")]).then(
    ([module]) => ({ default: module.ConnectedTools }),
  ),
)

// The board's rows in the board's order, with its glyphs. The other specialists follow under "More specialists".
const DRAWN = [
  ["explore", "M10.5 4.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l5 5"],
  ["review", "M6.5 3.5h7.5l4 4v13h-11.5zM14 3.5v4h4M9.5 14l2 2 3.5-3.5"],
  ["test", "M9.5 3.5h5M10.5 3.5v5.5L5.5 18a1.8 1.8 0 0 0 1.6 2.5h9.8a1.8 1.8 0 0 0 1.6-2.5L13.5 9V3.5M7.6 14.5h8.8"],
  [
    "debug",
    "M8 10.5a4 4 0 0 1 8 0v4a4 4 0 0 1-8 0zM12 10.5v8M8 12.5H4.5M19.5 12.5H16M8.5 16.5l-3 2M15.5 16.5l3 2M8.5 8.5l-2.5-2M15.5 8.5l2.5-2M10 6.5a2 2 0 0 1 4 0",
  ],
  ["security", "M12 3.5l7 2.6v5.4c0 4.4-3 7.6-7 9-4-1.4-7-4.6-7-9V6.1z"],
  ["performance", "M3.5 17.5l5-5 3.5 3.5 8-8M15 8h5v5"],
] as const

const STATUSES = ["running", "waiting", "done", "failed", "pending"] as const

const Glyph = (props: { d: string; size: number }) => (
  <svg
    width={props.size}
    height={props.size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d={props.d} />
  </svg>
)

/** A labelled field of the exact limits, in a row. */
function Field(props: {
  label: string
  description?: string
  value: string
  placeholder: string
  integer: boolean
  disabled: boolean
  onInput: (value: string) => void
}) {
  return (
    <SettingsRow title={props.label} description={props.description}>
      <VxsTextField
        aria-label={props.label}
        inputmode={props.integer ? "numeric" : "decimal"}
        placeholder={props.placeholder}
        disabled={props.disabled}
        value={props.value}
        onInput={(event) => props.onInput(event.currentTarget.value)}
      />
    </SettingsRow>
  )
}

/** Settings → Agents → Limits: the board's two value buttons, and today's three fields under "Exact limits". */
function useLimits(config: () => Config | undefined, confirm: ReturnType<typeof useReloadConfirm>) {
  const ctx = useFrameContext()
  const saved = () => readSubagentLimits(config())
  const [draft, setDraft] = createStore<Record<SubagentLimitKey, string>>({ running: "", perRequest: "", usd: "" })
  const [error, setError] = createSignal<string>()
  const [saving, setSaving] = createSignal(false)
  createEffect(
    on(
      () => [saved().running, saved().perRequest, saved().usd] as const,
      ([running, perRequest, usd]) =>
        setDraft({ running: String(running), perRequest: String(perRequest), usd: String(usd) }),
    ),
  )
  const apply = async (patch: Config) => {
    setSaving(true)
    await confirm.save(patch).finally(() => setSaving(false))
  }
  const ask = (title: "limits" | "limits.reset", patch: Config) =>
    confirm.ask(
      ctx.t(`vxs.settings.subagents.ask.${title}`),
      ctx.t("vxs.settings.subagents.anyway.save"),
      () => void apply(patch),
    )
  return {
    saved,
    draft,
    setDraft,
    error,
    saving,
    pick(key: "running" | "perRequest", value: number) {
      const limits = { ...saved(), [key]: value }
      if (subagentLimitsChanged(config(), limits)) ask("limits", subagentLimitsPatch(limits))
    },
    save() {
      const parsed = parseSubagentLimits(draft)
      if (!parsed.ok) return setError(parsed.message)
      setError(undefined)
      if (subagentLimitsChanged(config(), parsed.limits)) ask("limits", subagentLimitsPatch(parsed.limits))
    },
    reset() {
      setError(undefined)
      if (subagentLimitsChanged(config(), { ...SUBAGENT_LIMIT_DEFAULTS }))
        ask("limits.reset", subagentLimitsResetPatch())
    },
  }
}

/** Settings → Agents → Workflows: on or off, ask or allow, and the ceilings of one run. */
function useWorkflows(config: () => Config | undefined, confirm: ReturnType<typeof useReloadConfirm>) {
  const ctx = useFrameContext()
  const settings = () => readWorkflowSettings(config())
  const [draft, setDraft] = createStore<Partial<Record<CeilingKey, string>>>({})
  const [error, setError] = createSignal<string>()
  const [saving, setSaving] = createSignal(false)
  createEffect(
    on(
      () => CEILING_FIELDS.map((field) => ceilingText(settings().ceilings, field.key)).join("\n"),
      () =>
        setDraft(
          Object.fromEntries(CEILING_FIELDS.map((field) => [field.key, ceilingText(settings().ceilings, field.key)])),
        ),
    ),
  )
  const apply = async (patch: Config) => {
    setSaving(true)
    await confirm.save(patch).finally(() => setSaving(false))
  }
  const ask = (title: string, patch: Config) =>
    confirm.ask(title, ctx.t("vxs.settings.subagents.anyway.save"), () => void apply(patch))
  return {
    settings,
    draft,
    setDraft,
    error,
    saving,
    toggle(next: boolean) {
      if (next === settings().enabled) return
      ask(
        ctx.t(`vxs.settings.subagents.ask.workflows.${next ? "on" : "off"}`),
        workflowSwitchPatch(config(), next, settings().mode),
      )
    },
    mode(mode: WorkflowMode) {
      if (mode === settings().mode) return
      ask(ctx.t("vxs.settings.subagents.ask.mode"), workflowModePatch(config(), mode))
    },
    save() {
      const result = workflowCeilingsPatch(settings().ceilings, draft)
      if (!result.ok) return setError(result.message)
      setError(undefined)
      if (result.patch) ask(ctx.t("vxs.settings.subagents.ask.run"), result.patch)
    },
    reset() {
      setError(undefined)
      ask(ctx.t("vxs.settings.subagents.ask.run.reset"), workflowCeilingsResetPatch())
    },
  }
}

function SubagentsPage() {
  const ctx = useFrameContext()
  const language = useLanguage()
  const platform = usePlatform()
  const serverSync = useServerSync()
  const serverSDK = useServerSDK()
  const repository = useSettingsRepository()
  const owner = useServerOwner()
  const confirm = useReloadConfirm()

  // Unlike serverSync().data.config, which is {} until the config arrives and so reads as "on", this says whether the
  // saved value is known.
  const config = () => serverSync().globalConfig()
  const loaded = () => config() !== undefined
  const names = (ids: readonly string[]) => {
    const list = ids.map((id) =>
      id === GENERAL_SUBAGENT_ID ? ctx.t("vxs.settings.subagents.general") : (SUBAGENT_IDENTITIES[id]?.name ?? id),
    )
    if (list.length <= 1) return list.join("")
    return ctx.t("vxs.settings.subagents.and", { list: list.slice(0, -1).join(", "), last: list.at(-1)! })
  }
  const saver = createAgentSwitchSaver({
    saved: (id) => agentEnabled(config() ?? {}, id),
    save: (patch) => serverSync().updateConfig(patch),
    onError: (error, ids) =>
      showToast({
        variant: "error",
        title: ctx.t("vxs.settings.subagents.saveFailed"),
        description: ctx.t(
          ids.length === 1 ? "vxs.settings.subagents.saveFailed.one" : "vxs.settings.subagents.saveFailed.other",
          { names: names(ids), error: formatServerError(error, language.t) },
        ),
      }),
  })
  // Closing Settings right after a flip still saves it.
  onCleanup(() => void saver.flush())

  const flip = (ids: readonly string[], enable: boolean, title: string) => {
    if (ids.every((id) => saver.enabled(id) === enable)) return
    const apply = () => saver.pick(Object.fromEntries(ids.map((id) => [id, enable])))
    // Flipping back before the save goes out saves nothing, so nothing stops.
    if (ids.every((id) => saver.committed(id) === enable)) return apply()
    confirm.ask(title, ctx.t(`vxs.settings.subagents.anyway.${enable ? "on" : "off"}`), apply)
  }
  const onOff = (value: boolean) => (value ? "on" : "off")

  const limits = useLimits(config, confirm)
  const workflows = useWorkflows(config, confirm)
  const ownerSettings = () => owner.capabilities().subagentLimits && owner.owner() === true && loaded()

  // The plan decides the spend row's words; a web build has no plan to read.
  const [codium] = createResource(
    () => platform.vectorAccount?.codium,
    (read) => read().catch(() => undefined),
  )
  const onPlan = () => codium.state === "ready" && !!codium.latest?.plan

  const directory = () => repository()
  const [tools] = createResource(
    () => (owner.capabilities().connections && directory() ? { directory: directory()!, sdk: serverSDK() } : undefined),
    async (input) => {
      const members = await createConnectClient(input.sdk.ensureDirSdkContext(input.directory).client)
        .list()
        .catch(() => undefined)
      if (!members) return
      const detected = await externalAgentsApi()
        ?.detect?.()
        .catch(() => [])
      // This computer's own agents are listed beside the engine's members, as today's list adds them.
      const extra = (detected ?? []).filter((agent) => !members.some((member) => member.id === `external:${agent.id}`))
      return {
        repository: input.directory.split(/[\\/]/).filter(Boolean).at(-1)!,
        count: members.length + extra.length,
        local: members.filter((member) => member.place === "local").length + extra.length,
      }
    },
  )
  const summary = () => (tools.state === "ready" || tools.state === "refreshing" ? tools.latest : undefined)
  const [here, setHere] = createSignal(false)

  const unknown = () => (
    <span data-part="unknown">
      {ctx.t(serverSync().globalConfigFailed() ? "vxs.settings.subagents.failed" : "vxs.settings.subagents.reading")}
    </span>
  )

  const specialist = (id: string, glyph: string | undefined) => {
    const identity = SUBAGENT_IDENTITIES[id]!
    const drawn = DRAWN.some((item) => item[0] === id)
    return (
      <SettingsCardRow
        glyph={glyph ? <Glyph d={glyph} size={14} /> : <VxsIcon name="settings-agents" size={14} />}
        title={
          <span data-part="name" title={identity.detail}>
            {identity.name}
            {/* The board marks Explore and Review; the note under "More specialists" names the others that cannot edit. */}
            <Show when={id === "explore" || id === "review" || (!drawn && identity.readOnly)}>
              <span data-part="pill">{ctx.t("vxs.settings.subagents.readOnly")}</span>
            </Show>
          </span>
        }
        description={drawn ? ctx.t(`vxs.settings.subagents.${id as (typeof DRAWN)[number][0]}`) : identity.detail}
      >
        <Show when={loaded()} fallback={unknown()}>
          <SettingsSwitch
            aria-label={identity.name}
            checked={saver.enabled(id)}
            onChange={(next) =>
              flip([id], next, ctx.t(`vxs.settings.subagents.ask.one.${onOff(next)}`, { name: identity.name }))
            }
          />
        </Show>
      </SettingsCardRow>
    )
  }

  const choices = (key: "running" | "perRequest") => {
    const picks = key === "running" ? [2, 4, 8, 12, 16] : [4, 8, 12, 24, 32]
    return [...new Set([...picks, limits.saved()[key]])]
      .sort((a, b) => a - b)
      .map((value) => ({
        value: String(value),
        label: String(value),
        ...(value === SUBAGENT_LIMIT_DEFAULTS[key] ? { note: ctx.t("vxs.settings.subagents.default") } : {}),
      }))
  }

  const facts = () => {
    const legacy = !owner.capabilities().workDelegation
    const read = readSubagentLimits(config())
    return [
      {
        title: ctx.t("vxs.settings.subagents.about.when"),
        text: ctx.t(`vxs.settings.subagents.about.when.${legacy ? "legacy" : "text"}`),
      },
      {
        title: ctx.t("vxs.settings.subagents.about.where"),
        text: ctx.t(`vxs.settings.subagents.about.where.${legacy ? "legacy" : "text"}`),
      },
      {
        title: ctx.t("vxs.settings.subagents.about.see"),
        text: ctx.t("vxs.settings.subagents.about.see.text"),
      },
      {
        title: ctx.t("vxs.settings.subagents.about.many"),
        // An invited guest's conversations run with the lower of these and the guest limits.
        text: legacy
          ? ctx.t("vxs.settings.subagents.about.many.legacy")
          : howManyFact(owner.owner() === false ? guestSubagentLimits(read) : read),
      },
      {
        title: ctx.t("vxs.settings.subagents.about.deep"),
        text: ctx.t(`vxs.settings.subagents.about.deep.${legacy ? "legacy" : "text"}`),
      },
    ]
  }

  return (
    <SettingsPage title={ctx.t("vxs.settings.subagents.title")} subtitle={ctx.t("vxs.settings.subagents.subtitle")}>
      <div data-vxs-subagents="page">
        <SettingsSection title="vxs.settings.subagents.kinds" description={ctx.t("vxs.settings.subagents.kinds.text")}>
          <SettingsRow
            title={ctx.t("vxs.settings.subagents.general")}
            description={ctx.t("vxs.settings.subagents.general.text")}
          >
            {(row) => (
              <Show when={loaded()} fallback={unknown()}>
                <SettingsSwitch
                  {...row}
                  checked={saver.enabled(GENERAL_SUBAGENT_ID)}
                  onChange={(next) =>
                    flip([GENERAL_SUBAGENT_ID], next, ctx.t(`vxs.settings.subagents.ask.general.${onOff(next)}`))
                  }
                />
              </Show>
            )}
          </SettingsRow>
          <SettingsRow
            title={ctx.t("vxs.settings.subagents.specialists")}
            description={ctx.t("vxs.settings.subagents.specialists.text")}
          >
            {(row) => (
              <Show when={loaded()} fallback={unknown()}>
                <SettingsSwitch
                  {...row}
                  checked={SPECIALIST_IDS.some((id) => saver.enabled(id))}
                  onChange={(next) =>
                    flip(SPECIALIST_IDS, next, ctx.t(`vxs.settings.subagents.ask.all.${onOff(next)}`))
                  }
                />
              </Show>
            )}
          </SettingsRow>
        </SettingsSection>

        <SettingsSection
          title="vxs.settings.subagents.specialists"
          description={ctx.t("vxs.settings.subagents.specialists.list.text")}
        >
          <div data-part="list">
            <SettingsCard label={ctx.t("vxs.settings.subagents.specialists")}>
              <For each={DRAWN.filter((item) => SPECIALIST_IDS.includes(item[0]))}>
                {(item) => specialist(item[0], item[1])}
              </For>
            </SettingsCard>
            <Show when={loaded() && !SPECIALIST_IDS.some((id) => saver.enabled(id))}>
              <p data-part="note">{ctx.t("vxs.settings.subagents.specialists.off")}</p>
            </Show>
          </div>
        </SettingsSection>

        <Show when={ownerSettings()}>
          <SettingsSection
            title="vxs.settings.subagents.limits"
            description={ctx.t("vxs.settings.subagents.limits.text")}
          >
            <For each={["running", "perRequest"] as const}>
              {(key) => (
                <SettingsRow
                  title={ctx.t(`vxs.settings.subagents.${key}`)}
                  description={ctx.t(`vxs.settings.subagents.${key}.text`)}
                >
                  {(row) => (
                    <SettingsSelect
                      {...row}
                      value={String(limits.saved()[key])}
                      options={choices(key)}
                      disabled={limits.saving()}
                      menuWidth={160}
                      onChange={(value) => limits.pick(key, Number(value))}
                    />
                  )}
                </SettingsRow>
              )}
            </For>
            <SettingsRow
              title={ctx.t("vxs.settings.subagents.spend")}
              description={
                onPlan()
                  ? ctx.t("vxs.settings.subagents.spend.codium")
                  : SUBAGENT_LIMIT_FIELDS.find((field) => field.key === "usd")!.description
              }
            >
              <span data-part="value">{onPlan() ? "Codium" : `$${limits.saved().usd.toFixed(2)}`}</span>
            </SettingsRow>
          </SettingsSection>

          <SettingsSection
            title="vxs.settings.subagents.workflows"
            description={ctx.t("vxs.settings.subagents.workflows.text")}
          >
            <div data-component="workflow-settings">
              <SettingsRow
                title={ctx.t("vxs.settings.subagents.workflows")}
                description={ctx.t("vxs.settings.subagents.workflows.switch")}
              >
                {(row) => (
                  <SettingsSwitch
                    {...row}
                    checked={workflows.settings().enabled}
                    disabled={workflows.saving()}
                    onChange={workflows.toggle}
                  />
                )}
              </SettingsRow>
              <SettingsRow
                title={ctx.t("vxs.settings.subagents.before")}
                description={ctx.t("vxs.settings.subagents.before.text")}
              >
                {(row) => (
                  <SettingsSelect
                    {...row}
                    value={workflows.settings().mode}
                    disabled={!workflows.settings().enabled || workflows.saving()}
                    options={(["ask", "allow"] as const).map((value) => ({
                      value,
                      label: ctx.t(`vxs.settings.subagents.before.${value}`),
                      ...(value === "ask" ? { note: ctx.t("vxs.settings.subagents.default") } : {}),
                    }))}
                    onChange={workflows.mode}
                  />
                )}
              </SettingsRow>
            </div>
          </SettingsSection>
        </Show>

        <Show when={owner.capabilities().connections}>
          <SettingsSection
            title="vxs.settings.subagents.tools"
            description={ctx.t("vxs.settings.subagents.tools.text")}
          >
            <SettingsRow
              title={
                <span data-part="tools">
                  <span data-part="glyph" aria-hidden="true">
                    <Glyph
                      d="M6 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM18 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM18 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8.3 11l7.4-3.8M8.3 13l7.4 3.8"
                      size={16}
                    />
                  </span>
                  <span>
                    <span data-part="title">{ctx.t("vxs.settings.subagents.tools")}</span>
                    <Show when={summary()}>
                      {(value) => (
                        <span data-part="summary">{ctx.t("vxs.settings.subagents.tools.summary", value())}</span>
                      )}
                    </Show>
                  </span>
                </span>
              }
            >
              <VxsButton
                kind="ghost"
                size={24}
                aria-label={`${ctx.t("vxs.settings.subagents.tools.open")} ${ctx.t("vxs.settings.subagents.tools")}`}
                onClick={() => ctx.openPlace("connections")}
              >
                {ctx.t("vxs.settings.subagents.tools.open")}
                <VxsIcon name="chevron-right" size={12} />
              </VxsButton>
            </SettingsRow>
          </SettingsSection>
        </Show>

        {/* From here down the board draws nothing: today's other settings and facts. */}
        <SettingsSection title="vxs.settings.subagents.more" body="plain">
          <SettingsCard label={ctx.t("vxs.settings.subagents.more")}>
            <For each={SPECIALIST_IDS.filter((id) => !DRAWN.some((item) => item[0] === id))}>
              {(id) => specialist(id, undefined)}
            </For>
          </SettingsCard>
          <p data-part="note">{ctx.t("vxs.settings.subagents.more.note")}</p>
        </SettingsSection>

        <Show when={ownerSettings()}>
          <SettingsSection
            title="vxs.settings.subagents.exact"
            description={ctx.t("vxs.settings.subagents.exact.text")}
          >
            <div data-component="subagent-limits">
              <For each={SUBAGENT_LIMIT_FIELDS}>
                {(field) => (
                  <Field
                    label={field.label}
                    description={field.description}
                    placeholder={field.placeholder}
                    integer={field.key !== "usd"}
                    disabled={limits.saving()}
                    value={limits.draft[field.key]}
                    onInput={(value) => limits.setDraft(field.key, value)}
                  />
                )}
              </For>
              <Show when={limits.error()}>
                <p role="alert" data-part="error">
                  {limits.error()}
                </p>
              </Show>
              <div data-part="buttons">
                <VxsButton
                  kind="ghost"
                  aria-label={`${ctx.t("vxs.settings.subagents.reset")}, ${ctx.t("vxs.settings.subagents.exact")}`}
                  disabled={limits.saving()}
                  onClick={limits.reset}
                >
                  {ctx.t("vxs.settings.subagents.reset")}
                </VxsButton>
                <VxsButton disabled={limits.saving()} onClick={limits.save}>
                  {ctx.t("vxs.settings.subagents.exact.save")}
                </VxsButton>
              </div>
            </div>
          </SettingsSection>

          <SettingsSection
            title="vxs.settings.subagents.runLimits"
            description={ctx.t("vxs.settings.subagents.runLimits.text")}
          >
            <div data-component="workflow-limits">
              <For each={CEILING_FIELDS}>
                {(field) => (
                  <Field
                    label={field.label}
                    placeholder={field.placeholder}
                    integer={field.integer}
                    disabled={workflows.saving()}
                    value={workflows.draft[field.key] ?? ""}
                    onInput={(value) => workflows.setDraft(field.key, value)}
                  />
                )}
              </For>
              <Show when={workflows.error()}>
                <p role="alert" data-part="error">
                  {workflows.error()}
                </p>
              </Show>
              <div data-part="buttons">
                <VxsButton
                  kind="ghost"
                  aria-label={`${ctx.t("vxs.settings.subagents.reset")}, ${ctx.t("vxs.settings.subagents.runLimits")}`}
                  disabled={workflows.saving()}
                  onClick={workflows.reset}
                >
                  {ctx.t("vxs.settings.subagents.reset")}
                </VxsButton>
                <VxsButton disabled={workflows.saving()} onClick={workflows.save}>
                  {ctx.t("vxs.settings.subagents.runLimits.save")}
                </VxsButton>
              </div>
            </div>
          </SettingsSection>

          <SettingsSection title="vxs.settings.subagents.playbooks" body="plain">
            <Suspense>
              <Playbooks />
            </Suspense>
          </SettingsSection>
        </Show>

        <Show
          when={
            owner.scopeOwner() &&
            owner.capabilities().vectorscopeSettings &&
            config()?.experimental?.vectorscope === true
          }
        >
          <SettingsSection label={ctx.t("vxs.settings.subagents.vectorscope")}>
            <SettingsRow
              title={ctx.t("vxs.settings.subagents.vectorscope")}
              description={ctx.t("vxs.settings.subagents.vectorscope.text")}
            >
              <VxsButton
                kind="ghost"
                size={24}
                aria-label={`${ctx.t("vxs.settings.subagents.tools.open")} ${ctx.t("vxs.settings.subagents.vectorscope")}`}
                onClick={() => ctx.openPlace("settings", "review")}
              >
                {ctx.t("vxs.settings.subagents.tools.open")}
                <VxsIcon name="chevron-right" size={12} />
              </VxsButton>
            </SettingsRow>
          </SettingsSection>
        </Show>

        {/* Until the Connections place is built, today's list and its review settings can be opened here. */}
        <Show when={owner.capabilities().connections && loaded()}>
          <SettingsSection label={ctx.t("vxs.settings.subagents.tools.here")}>
            <SettingsRow
              title={ctx.t("vxs.settings.subagents.tools.here")}
              description={ctx.t("vxs.settings.subagents.tools.here.text")}
            >
              <VxsButton
                kind="ghost"
                size={24}
                aria-expanded={here()}
                aria-label={`${ctx.t(here() ? "vxs.settings.subagents.tools.hide" : "vxs.settings.subagents.tools.show")} ${ctx.t("vxs.settings.subagents.tools.here")}`}
                onClick={() => setHere((value) => !value)}
              >
                {ctx.t(here() ? "vxs.settings.subagents.tools.hide" : "vxs.settings.subagents.tools.show")}
              </VxsButton>
            </SettingsRow>
            <Show when={here()}>
              <Suspense>
                <ConnectedTools
                  directory={directory()}
                  config={config()}
                  confirm={(title, apply) => confirm.ask(title, ctx.t("vxs.settings.subagents.anyway.save"), apply)}
                  save={(patch) =>
                    serverSync()
                      .updateConfig(patch)
                      .then(() => undefined)
                  }
                />
              </Suspense>
            </Show>
          </SettingsSection>
        </Show>

        <SettingsSection title="vxs.settings.subagents.about">
          <SettingsRow
            title={ctx.t("vxs.settings.subagents.general")}
            description={ctx.t("vxs.settings.subagents.about.general")}
          />
          <SettingsRow
            title={ctx.t("vxs.settings.subagents.specialists")}
            description={ctx.t("vxs.settings.subagents.about.specialists")}
          />
          <For each={facts()}>{(fact) => <SettingsRow title={fact.title} description={fact.text} />}</For>
          <SettingsRow
            title={ctx.t("vxs.settings.subagents.about.terminal")}
            description={ctx.t("vxs.settings.subagents.about.terminal.text")}
          />
          <Show when={!owner.capabilities().workDelegation}>
            <div data-component="subagents-update">
              <SettingsRow
                title={ctx.t("vxs.settings.subagents.about.update")}
                description={ctx.t("vxs.settings.subagents.about.update.text")}
              />
            </div>
          </Show>
          <SettingsRow
            title={ctx.t("vxs.settings.subagents.about.marks")}
            description={
              <>
                {ctx.t("vxs.settings.subagents.about.marks.text")}
                <span data-part="legend" role="list" aria-label={ctx.t("vxs.settings.subagents.about.marks.label")}>
                  <For each={STATUSES}>
                    {(status) => (
                      <span role="listitem" data-status={status}>
                        <i aria-hidden="true" />
                        <i aria-hidden="true" data-specialist="" />
                        {ctx.t(`vxs.settings.subagents.status.${status}`)}
                      </span>
                    )}
                  </For>
                </span>
              </>
            }
          />
        </SettingsSection>
      </div>
      <confirm.Dialog />
    </SettingsPage>
  )
}

export default defineSettingsPage({
  ...settingsEntry("subagents"),
  component: SubagentsPage,
  search: [
    { section: "vxs.settings.subagents.kinds", keywords: ["general", "switch"] },
    { section: "vxs.settings.subagents.specialists", keywords: ["explore", "review", "test", "debug", "security"] },
    { section: "vxs.settings.subagents.limits", keywords: ["parallel", "spend", "ceiling"] },
    { section: "vxs.settings.subagents.workflows", keywords: ["workflow", "approval"] },
    { section: "vxs.settings.subagents.tools", keywords: ["connected", "mcp", "members"] },
    { section: "vxs.settings.subagents.playbooks", keywords: ["playbooks"] },
  ],
})
