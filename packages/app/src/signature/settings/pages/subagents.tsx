// Settings › Agents (U42A, the Settings-General board): General subagents, the specialists and their limits. The saved
// values, the question before work stops and every save are today's (settings-v2/use-agent-switches.ts,
// use-subagent-limits.ts, use-workflow-form.ts, use-running-work.ts); this file draws them. A workflow's limits,
// Playbooks, Connected tools and Vectorscope have pages of their own and are one row each here.
import type { Config } from "@vectordevai/sdk/v2/client"
import { GENERAL_SUBAGENT_ID, SUBAGENT_IDENTITIES } from "@vectordevai/session-ui/subagent-identity"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import { createSignal, For, Show } from "solid-js"
import { LEGACY_FACTS, subagentFacts } from "@/components/settings-v2/subagent-facts"
import { SUBAGENT_LIMIT_DEFAULTS, type SubagentLimitKey } from "@/components/settings-v2/subagent-limits"
import { SPECIALIST_IDS } from "@/components/settings-v2/subagent-switches"
import { useAgentSwitches } from "@/components/settings-v2/use-agent-switches"
import { useRunningWork } from "@/components/settings-v2/use-running-work"
import { useSubagentLimits } from "@/components/settings-v2/use-subagent-limits"
import { useVectorScopeAccess } from "@/components/settings-v2/use-vectorscope"
import { useWorkflowForm } from "@/components/settings-v2/use-workflow-form"
import { useServerSync } from "@/context/server-sync"
import { useFrameContext } from "../../frame/frame-context"
import type { VxsKey } from "../../i18n"
import {
  SettingsCard,
  SettingsCardRow,
  SettingsNote,
  SettingsPage,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  type SettingsRowLabel,
} from "../parts"
import { keepFocusWhile } from "./give-focus-back"
import { ConnectedToolsLink, SettingsLinkRow } from "./link-row"
import { usePlanStatus } from "./plan-status"
import { useStopWorkQuestion } from "./stop-work"
import "./subagents.css"

/** The board's six in its order, then the two it does not draw. A specialist added later follows with its own words. */
const SPECIALISTS: Record<string, { text: VxsKey; glyph: string } | undefined> = {
  explore: { text: "vxs.settings.agents.explore", glyph: "M10.5 4.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l5 5" },
  review: {
    text: "vxs.settings.agents.review",
    glyph: "M6.5 3.5h7.5l4 4v13h-11.5zM14 3.5v4h4M9.5 14l2 2 3.5-3.5",
  },
  test: {
    text: "vxs.settings.agents.test",
    glyph: "M9.5 3.5h5M10.5 3.5v5.5L5.5 18a1.8 1.8 0 0 0 1.6 2.5h9.8a1.8 1.8 0 0 0 1.6-2.5L13.5 9V3.5M7.6 14.5h8.8",
  },
  debug: {
    text: "vxs.settings.agents.debug",
    glyph:
      "M8 10.5a4 4 0 0 1 8 0v4a4 4 0 0 1-8 0zM12 10.5v8M8 12.5H4.5M19.5 12.5H16M8.5 16.5l-3 2M15.5 16.5l3 2M8.5 8.5l-2.5-2M15.5 8.5l2.5-2M10 6.5a2 2 0 0 1 4 0",
  },
  security: {
    text: "vxs.settings.agents.security",
    glyph: "M12 3.5l7 2.6v5.4c0 4.4-3 7.6-7 9-4-1.4-7-4.6-7-9V6.1z",
  },
  performance: { text: "vxs.settings.agents.performance", glyph: "M3.5 17.5l5-5 3.5 3.5 8-8M15 8h5v5" },
  judge: {
    text: "vxs.settings.agents.judge",
    glyph: "M12 4v16M8 20h8M5 7h14M5 7l-2.5 6a2.8 2.8 0 0 0 5 0zM19 7l-2.5 6a2.8 2.8 0 0 0 5 0z",
  },
  migration: {
    text: "vxs.settings.agents.migration",
    glyph: "M4 8h13M13.5 4.5L17 8l-3.5 3.5M20 16H7M10.5 12.5L7 16l3.5 3.5",
  },
}
const ORDER = [...Object.keys(SPECIALISTS), ...SPECIALIST_IDS.filter((id) => !SPECIALISTS[id])].filter((id) =>
  SPECIALIST_IDS.includes(id),
)

const MARKS = [
  { status: "running", label: "vxs.settings.agents.marks.running" },
  { status: "waiting", label: "vxs.settings.agents.marks.waiting" },
  { status: "done", label: "vxs.settings.agents.marks.done" },
  { status: "failed", label: "vxs.settings.agents.marks.failed" },
  { status: "pending", label: "vxs.settings.agents.marks.pending" },
] as const satisfies readonly { status: string; label: VxsKey }[]

export default function SubagentsPage() {
  const ctx = useFrameContext()
  const serverSync = useServerSync()
  const work = useRunningWork({ settled: true })
  const scope = useVectorScopeAccess(work)
  const question = useStopWorkQuestion()
  const switches = useAgentSwitches({ currentWork: work.currentWork, ask: question.ask })
  const owned = () => work.capabilities().subagentLimits && work.owner() === true
  const unknown = () => (
    <span data-part="unknown">
      {ctx.t(serverSync().globalConfigFailed() ? "vxs.settings.agents.unreadable" : "vxs.settings.agents.loading")}
    </span>
  )
  return (
    <SettingsPage title={ctx.t("vxs.settings.agents.title")} subtitle={ctx.t("vxs.settings.agents.subtitle")}>
      <div data-vxs-agents="">
        <SettingsSection title="vxs.settings.agents.kinds" description={ctx.t("vxs.settings.agents.kinds.text")}>
          <SettingsRow
            title={ctx.t("vxs.settings.agents.general")}
            description={ctx.t("vxs.settings.agents.general.text")}
          >
            {(row) => (
              <Show when={switches.loaded()} fallback={unknown()}>
                <SettingsSwitch
                  {...row}
                  checked={switches.saver.enabled(GENERAL_SUBAGENT_ID)}
                  onChange={(next) =>
                    switches.flip(
                      [GENERAL_SUBAGENT_ID],
                      next,
                      ctx.t(next ? "vxs.settings.agents.general.on" : "vxs.settings.agents.general.off"),
                    )
                  }
                />
              </Show>
            )}
          </SettingsRow>
          <SettingsRow title={ctx.t("vxs.settings.agents.all")} description={ctx.t("vxs.settings.agents.all.text")}>
            {(row) => (
              <Show when={switches.loaded()} fallback={unknown()}>
                <SettingsSwitch
                  {...row}
                  checked={switches.anySpecialist()}
                  onChange={(next) =>
                    switches.flip(
                      SPECIALIST_IDS,
                      next,
                      ctx.t(next ? "vxs.settings.agents.all.on" : "vxs.settings.agents.all.off"),
                    )
                  }
                />
              </Show>
            )}
          </SettingsRow>
        </SettingsSection>

        <SettingsSection title="vxs.settings.agents.list" description={ctx.t("vxs.settings.agents.list.text")}>
          <div data-part="specialists">
            <SettingsCard label={ctx.t("vxs.settings.agents.list")}>
              <For each={ORDER.flatMap((id) => SUBAGENT_IDENTITIES[id] ?? [])}>
                {(agent) => (
                  <SettingsCardRow
                    glyph={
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
                        <path d={SPECIALISTS[agent.id]?.glyph ?? "M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14z"} />
                      </svg>
                    }
                    title={
                      <span data-part="agent">
                        <span>{agent.name}</span>
                        <Show when={agent.readOnly}>
                          <span data-part="pill">{ctx.t("vxs.settings.agents.readonly")}</span>
                        </Show>
                      </span>
                    }
                    description={
                      SPECIALISTS[agent.id] ? ctx.t(SPECIALISTS[agent.id]!.text) : `${agent.summary}. ${agent.detail}`
                    }
                  >
                    {(row) => (
                      <Show when={switches.loaded()}>
                        <SettingsSwitch
                          aria-label={ctx.t("vxs.settings.agents.one", { name: agent.name })}
                          aria-describedby={row["aria-describedby"]}
                          checked={switches.saver.enabled(agent.id)}
                          onChange={(next) =>
                            switches.flip(
                              [agent.id],
                              next,
                              ctx.t(next ? "vxs.settings.agents.one.on" : "vxs.settings.agents.one.off", {
                                name: agent.name,
                              }),
                            )
                          }
                        />
                      </Show>
                    )}
                  </SettingsCardRow>
                )}
              </For>
            </SettingsCard>
            <Show when={switches.loaded() && !switches.anySpecialist()}>
              <SettingsNote live>{ctx.t("vxs.settings.agents.list.off")}</SettingsNote>
            </Show>
          </div>
        </SettingsSection>

        <Show when={owned() && serverSync().globalConfig()}>
          {(config) => (
            <>
              <Limits config={config()} confirm={switches.confirmSave} save={work.saveConfig} />
              <Workflows config={config()} confirm={switches.confirmSave} save={work.saveConfig} />
            </>
          )}
        </Show>
        <Show when={work.capabilities().connections}>
          <ConnectedToolsLink />
        </Show>
        <Show when={scope.offered()}>
          <SettingsSection title="vxs.settings.page.review" description={ctx.t("vxs.settings.agents.scope.text")}>
            <SettingsLinkRow
              glyph={<VxsIcon name="vectorscope" size={16} />}
              title={ctx.t("vxs.settings.agents.scope.open")}
              onOpen={() => ctx.bridge.open.settings("review")}
            />
          </SettingsSection>
        </Show>

        <SettingsSection title="vxs.settings.agents.how">
          <For
            each={
              work.capabilities().workDelegation
                ? subagentFacts(serverSync().globalConfig(), work.owner() === false)
                : LEGACY_FACTS
            }
          >
            {(fact) => <SettingsRow title={fact.title} description={fact.description} />}
          </For>
          <Show when={!work.capabilities().workDelegation}>
            <SettingsRow
              title={ctx.t("vxs.settings.agents.how.update")}
              description={ctx.t("vxs.settings.agents.how.update.text")}
            />
          </Show>
          <Show when={owned()}>
            <SettingsRow
              title={ctx.t("vxs.settings.agents.how.repository")}
              description={ctx.t("vxs.settings.agents.how.repository.text")}
            />
          </Show>
          <SettingsRow
            title={ctx.t("vxs.settings.agents.how.edit")}
            description={ctx.t("vxs.settings.agents.how.edit.text")}
          />
          <SettingsRow
            title={ctx.t("vxs.settings.agents.how.stay")}
            description={ctx.t("vxs.settings.agents.how.stay.text")}
          />
          <SettingsRow
            title={ctx.t("vxs.settings.agents.how.change")}
            description={ctx.t("vxs.settings.agents.how.change.text")}
          />
          <SettingsRow
            title={ctx.t("vxs.settings.agents.how.terminal")}
            description={ctx.t("vxs.settings.agents.how.terminal.text")}
          />
          <SettingsRow
            title={ctx.t("vxs.settings.agents.marks")}
            description={
              <>
                {ctx.t("vxs.settings.agents.marks.text")}
                <span data-part="marks" role="list" aria-label={ctx.t("vxs.settings.agents.marks.list")}>
                  <For each={MARKS}>
                    {(mark) => (
                      <span role="listitem">
                        <i data-status={mark.status} aria-hidden="true" />
                        <i data-status={mark.status} data-kind="specialist" aria-hidden="true" />
                        {ctx.t(mark.label)}
                      </span>
                    )}
                  </For>
                </span>
              </>
            }
          />
        </SettingsSection>
        {question.dialog()}
      </div>
    </SettingsPage>
  )
}

const LIMITS = {
  running: { picks: [2, 4, 8, 12, 16], range: "vxs.settings.agents.running.range" },
  perRequest: { picks: [4, 8, 12, 24, 32], range: "vxs.settings.agents.request.range" },
  usd: { picks: [5, 10, 25, 50, 100], range: "vxs.settings.agents.own.range" },
} as const satisfies Record<SubagentLimitKey, { picks: readonly number[]; range: VxsKey }>

const dollars = (value: number) => (Number.isInteger(value) ? `$${value}` : `$${value.toFixed(2)}`)

/** The limits save as they are picked. A number the menu does not list goes in through Other. */
function Limits(props: {
  config: Config
  confirm: (title: string, apply: () => void) => void
  save: (patch: Config) => Promise<void>
}) {
  const ctx = useFrameContext()
  const plan = usePlanStatus()
  const limits = useSubagentLimits(props)
  keepFocusWhile(limits.saving)
  const [other, setOther] = createSignal<SubagentLimitKey>()
  const [typed, setTyped] = createSignal("")
  const close = () => {
    limits.setError(undefined)
    setOther(undefined)
  }
  const control = (key: SubagentLimitKey, title: string) => (row: SettingsRowLabel) => {
    /** Leaves the typed field and puts the focus on the menu that comes back in its place. */
    const back = (form: HTMLFormElement | null | undefined) => {
      const place = form?.parentElement
      close()
      queueMicrotask(() => place?.querySelector<HTMLElement>("button")?.focus())
    }
    const value = () => limits.saved()[key]
    const label = (amount: number) => (key === "usd" ? dollars(amount) : String(amount))
    const options = () => [
      ...[...new Set<number>([...LIMITS[key].picks, value()])]
        .toSorted((a, b) => a - b)
        .map((amount) => ({
          value: String(amount),
          label: label(amount),
          ...(amount === SUBAGENT_LIMIT_DEFAULTS[key] ? { note: ctx.t("vxs.settings.agents.limits.default") } : {}),
        })),
      { value: "other", label: ctx.t("vxs.settings.agents.limits.other") },
    ]
    return (
      <Show
        when={other() === key}
        fallback={
          <SettingsSelect
            {...row}
            value={String(value())}
            options={options()}
            menuWidth={160}
            busy={limits.saving()}
            onChange={(next) => {
              if (next !== "other") return void limits.pick(key, next)
              limits.setError(undefined)
              setTyped(String(value()))
              setOther(key)
            }}
          />
        }
      >
        <form
          data-part="other"
          onSubmit={(event) => {
            event.preventDefault()
            if (limits.pick(key, typed())) back(event.currentTarget)
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return
            // Escape also closes Settings; here it only leaves the field.
            event.preventDefault()
            event.stopPropagation()
            back(event.currentTarget)
          }}
        >
          <VxsTextField
            ref={(input) => queueMicrotask(() => (input.focus(), input.select()))}
            aria-label={title}
            inputmode={key === "usd" ? "decimal" : "numeric"}
            autocomplete="off"
            value={typed()}
            invalid={!!limits.error()}
            disabled={limits.saving()}
            onInput={(event) => setTyped(event.currentTarget.value)}
          />
          <VxsButton
            type="button"
            kind="ghost"
            size={24}
            onClick={(event: MouseEvent & { currentTarget: HTMLButtonElement }) => back(event.currentTarget.form)}
          >
            {ctx.t("vxs.settings.agents.limits.cancel")}
          </VxsButton>
          <VxsButton type="submit" size={24} disabled={limits.saving()}>
            {ctx.t("vxs.settings.agents.limits.save")}
          </VxsButton>
        </form>
      </Show>
    )
  }
  const text = (key: SubagentLimitKey, words: string) => (
    <Show when={other() === key} fallback={words}>
      <Show when={limits.error()} fallback={ctx.t(LIMITS[key].range)}>
        {(error) => (
          <span data-part="error" role="alert">
            {error()}
          </span>
        )}
      </Show>
    </Show>
  )
  return (
    <SettingsSection
      title="vxs.settings.agents.limits"
      description={ctx.t("vxs.settings.agents.limits.text")}
      actions={
        limits.changed() ? (
          <VxsButton
            kind="ghost"
            size={24}
            disabled={limits.saving()}
            onClick={() => {
              close()
              limits.reset()
            }}
          >
            {ctx.t("vxs.settings.agents.limits.reset")}
          </VxsButton>
        ) : undefined
      }
    >
      <SettingsRow
        title={ctx.t("vxs.settings.agents.running")}
        description={text("running", ctx.t("vxs.settings.agents.running.text"))}
      >
        {control("running", ctx.t("vxs.settings.agents.running"))}
      </SettingsRow>
      <SettingsRow
        title={ctx.t("vxs.settings.agents.request")}
        description={text("perRequest", ctx.t("vxs.settings.agents.request.text"))}
      >
        {control("perRequest", ctx.t("vxs.settings.agents.request"))}
      </SettingsRow>
      <Show when={plan()?.plan}>
        <SettingsRow title={ctx.t("vxs.settings.agents.spend")} description={ctx.t("vxs.settings.agents.spend.text")}>
          <span data-part="fixed">{ctx.t("vxs.settings.agents.spend.codium")}</span>
        </SettingsRow>
      </Show>
      <SettingsRow
        title={ctx.t("vxs.settings.agents.own")}
        description={text("usd", ctx.t("vxs.settings.agents.own.text"))}
      >
        {control("usd", ctx.t("vxs.settings.agents.own"))}
      </SettingsRow>
    </SettingsSection>
  )
}

/** The switch and the question before a run, as the Playbooks page has them too; its limits are only there. */
function Workflows(props: {
  config: Config & { locked?: readonly string[] }
  confirm: (title: string, apply: () => void) => void
  save: (patch: Config) => Promise<void>
}) {
  const ctx = useFrameContext()
  const form = useWorkflowForm(props)
  keepFocusWhile(form.saving)
  return (
    <SettingsSection title="vxs.settings.agents.workflows" description={ctx.t("vxs.settings.agents.workflows.text")}>
      <Show when={form.fixed()}>
        {(by) => <SettingsNote kind="text">{ctx.t(`vxs.settings.playbooks.fixed.${by()}`)}</SettingsNote>}
      </Show>
      <SettingsRow
        title={ctx.t("vxs.settings.playbooks.switch")}
        description={ctx.t("vxs.settings.playbooks.switch.text")}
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
      <SettingsRow
        title={
          <span data-part="before" data-off={form.settings().enabled ? undefined : ""}>
            {ctx.t("vxs.settings.playbooks.before")}
          </span>
        }
        description={ctx.t("vxs.settings.playbooks.before.text")}
      >
        {(row) => (
          <SettingsSelect
            {...row}
            value={form.settings().mode}
            options={[
              {
                value: "ask" as const,
                label: ctx.t("vxs.settings.agents.workflows.ask"),
                note: ctx.t("vxs.settings.agents.limits.default"),
              },
              { value: "allow" as const, label: ctx.t("vxs.settings.agents.workflows.allow") },
            ]}
            menuWidth={220}
            disabled={!form.settings().enabled || !!form.fixed()}
            busy={form.saving()}
            onChange={form.pickMode}
          />
        )}
      </SettingsRow>
      <SettingsLinkRow
        glyph={<VxsIcon name="settings-agents" size={16} />}
        title={ctx.t("vxs.settings.agents.workflows.open")}
        description={ctx.t("vxs.settings.agents.workflows.open.text")}
        onOpen={() => ctx.bridge.open.settings("playbooks")}
      />
    </SettingsSection>
  )
}
