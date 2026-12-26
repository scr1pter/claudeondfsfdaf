// Workflow insights: the learned defaults, one card per task size, and what each setting's runs did.
import type { MemoryWorkflowArm } from "@vectordevai/sdk/v2/client"
import { createMemo, createSignal, For, Show } from "solid-js"
import {
  card,
  controls,
  cost,
  MODES,
  passRate,
  sized,
  tierLabel,
  WORKFLOW,
  type WorkflowTier,
} from "@/components/settings-v2/memory-workflow-model"
import { modelVariantLabel } from "@/context/model-variant"
import { clearOutcomes } from "@/features/economics/economics-repository"
import { useProviders } from "@/hooks/use-providers"
import { SettingsSegmented, SettingsSwitch } from "../../settings/parts"
import { useBrain } from "./brain"
import { typographic } from "./format"
import { Action, Caption, Confirm, Gate, OwnerRow, Tag, Unseen } from "./parts"

type Size = Exclude<WorkflowTier, "chat"> | "all"
const MODE_NOTE = {
  apply: "vxs.brain.insights.mode.apply",
  observe: "vxs.brain.insights.mode.observe",
  off: "vxs.brain.insights.mode.off",
} as const

// What a size runs with when nothing is learned (the old page's sizeDefault, in the words of the table below). The
// engine names no model for it: it is whichever one the session uses.
const SIZE_DEFAULT = {
  light: "vxs.brain.insights.size.light",
  standard: "vxs.brain.insights.size.standard",
  thorough: "vxs.brain.insights.size.thorough",
} as const

export default function InsightsTab() {
  const brain = useBrain()
  const t = brain.t
  const providers = useProviders(brain.directory)
  const [resetting, setResetting] = createSignal(false)
  const [size, setSize] = createSignal<Size>("all")
  const insights = brain.read((client) =>
    brain.directory() ? client.memory.workflow.get({}, { throwOnError: false }) : undefined,
  )
  const now = () => controls(brain.settings(), insights.value)
  const tiers = createMemo(() => sized(insights.value?.tiers ?? []))
  const tables = createMemo(() => {
    const filled = tiers().filter((tier) => tier.arms.length > 0)
    return filled.length > 0 ? filled : tiers().filter((tier) => tier.tier === "thorough")
  })
  const setting = (stats: MemoryWorkflowArm) =>
    t("vxs.brain.insights.setting", {
      effort: modelVariantLabel(stats.arm.effort),
      split: split(stats),
      model:
        providers.all().get(stats.arm.providerID)?.models[stats.arm.modelID]?.name ??
        stats.arm.modelID.split("/").at(-1) ??
        stats.arm.modelID,
    })
  const arm = (stats: MemoryWorkflowArm) => {
    const [first, ...rest] = setting(stats).split(" · ")
    return [t("vxs.brain.insights.effort", { effort: first ?? "" }), ...rest].join(" · ")
  }
  const split = (stats: MemoryWorkflowArm) =>
    stats.arm.split === "solo"
      ? t("vxs.brain.insights.solo")
      : t(stats.arm.subagentModel === "small" ? "vxs.brain.insights.small" : "vxs.brain.insights.subagents")
  const reset = async () => {
    const chosen = size()
    const directory = brain.directory()
    const done = await brain.act(
      async (client) => {
        const result = await client.memory.workflow.reset(chosen === "all" ? {} : { tier: chosen })
        // The app's model recommendations are kept apart; resetting every size clears both.
        if (chosen === "all" && !result.error && directory) await clearOutcomes(directory)
        return result
      },
      chosen === "all"
        ? t("vxs.brain.insights.reset.all")
        : t("vxs.brain.insights.reset.one", { size: tierLabel(chosen) }),
    )
    if (done) setResetting(false)
  }

  return (
    <>
      <OwnerRow
        known={!!insights.value}
        title={t("vxs.brain.insights.mode")}
        description={
          <span title={typographic(`${WORKFLOW.intro} ${WORKFLOW.privacy}`)}>
            {t(MODE_NOTE[now().mode])}
            <Unseen>{typographic(`${WORKFLOW.intro} ${WORKFLOW.privacy}`)}</Unseen>
          </span>
        }
      >
        <SettingsSegmented
          label={t("vxs.brain.insights.mode")}
          value={now().mode}
          options={MODES}
          disabled={brain.settingsState() !== "ready"}
          onChange={(workflow) => void brain.configure({ workflow }, t(MODE_NOTE[workflow]))}
        />
      </OwnerRow>
      <OwnerRow
        known={!!insights.value}
        title={t("vxs.brain.insights.explore")}
        description={
          <span title={typographic(WORKFLOW.explore)}>
            {t(
              now().mode === "off"
                ? "vxs.brain.insights.explore.needs"
                : now().explore
                  ? "vxs.brain.insights.explore.on"
                  : "vxs.brain.insights.explore.off",
            )}
            <Unseen>{typographic(WORKFLOW.explore)}</Unseen>
          </span>
        }
      >
        {(row) => (
          <SettingsSwitch
            {...row}
            checked={now().explore && now().mode !== "off"}
            disabled={now().mode === "off" || brain.settingsState() !== "ready"}
            onChange={(workflowExplore) =>
              void brain.configure(
                { workflowExplore },
                t(workflowExplore ? "vxs.brain.insights.explore.on" : "vxs.brain.insights.explore.off"),
              )
            }
          />
        )}
      </OwnerRow>

      <Show
        when={brain.directory()}
        fallback={
          <p data-brain="quiet" data-first="">
            {t("vxs.brain.insights.repository")}
          </p>
        }
      >
        <Caption title="vxs.brain.section.insights.sizes">
          <Action
            kind="ghost"
            title={typographic(WORKFLOW.reset)}
            aria-expanded={resetting()}
            onClick={() => setResetting(!resetting())}
          >
            {t("vxs.brain.insights.reset")}
          </Action>
        </Caption>
        <Show when={resetting()}>
          <div data-brain="ask">
            <SettingsSegmented<Size>
              label={t("vxs.brain.insights.reset.which")}
              value={size()}
              options={[
                { value: "all", label: t("vxs.brain.insights.reset.every") },
                { value: "light", label: tierLabel("light") },
                { value: "standard", label: tierLabel("standard") },
                { value: "thorough", label: tierLabel("thorough") },
              ]}
              onChange={setSize}
            />
            <Confirm
              label={t("vxs.brain.insights.reset.which")}
              confirm={t("vxs.brain.insights.reset")}
              onConfirm={reset}
              onCancel={() => setResetting(false)}
            >
              {typographic(WORKFLOW.reset)}
            </Confirm>
          </div>
        </Show>
        <Gate state={insights.state()} has={!!insights.value} retry={insights.retry}>
          <div data-brain="sizes">
            <For each={tiers()}>
              {(tier) => {
                const advice = () => tier.advice ?? tier.wouldAdvise
                const words = () => card(tier)
                return (
                  <article data-learned={advice() ? "" : undefined} aria-label={words().title}>
                    <div data-part="head">
                      <h3>{words().title}</h3>
                      <Show when={advice()}>
                        <Tag accent>
                          {t(
                            !tier.advice
                              ? "vxs.brain.insights.would"
                              : tier.advice.source === "explore"
                                ? "vxs.brain.insights.trying"
                                : "vxs.brain.insights.applied",
                          )}
                        </Tag>
                      </Show>
                    </div>
                    <p data-part="label">{t("vxs.brain.insights.default")}</p>
                    <p data-part="value">
                      <Show when={advice()} fallback={t(SIZE_DEFAULT[tier.tier])}>
                        {(found) => arm(found().basis.instead)}
                      </Show>
                    </p>
                    <p data-part="label" data-second="">
                      {t("vxs.brain.insights.learned")}
                    </p>
                    <Show
                      when={advice()}
                      fallback={
                        <p data-part="value" data-none="">
                          {tier.arms.length === 0 && tier.tier === "light" ? WORKFLOW.empty : words().learned}
                        </p>
                      }
                    >
                      {(found) => (
                        <>
                          <p data-part="value">{arm(found().basis.chosen)}</p>
                          <p data-part="reason">{typographic(found().reason)}</p>
                        </>
                      )}
                    </Show>
                    <Show when={words().excluded}>
                      <p data-part="reason">{words().excluded}</p>
                    </Show>
                  </article>
                )
              }}
            </For>
          </div>
          <For each={tables()}>
            {(tier) => {
              const runs = () => tier.arms.reduce((sum, item) => sum + item.rows, 0)
              const advice = () => tier.advice ?? tier.wouldAdvise
              const mark = (item: MemoryWorkflowArm) => {
                const found = advice()
                if (!found) return undefined
                if (same(item, found.basis.chosen)) return t("vxs.brain.insights.learned")
                return same(item, found.basis.instead) ? t("vxs.brain.insights.default") : undefined
              }
              return (
                <>
                  <h3 data-brain="caption">
                    {runs() > 0
                      ? t(runs() === 1 ? "vxs.brain.insights.runs.one" : "vxs.brain.insights.runs", {
                          size: tierLabel(tier.tier),
                          count: runs(),
                        })
                      : tierLabel(tier.tier)}
                  </h3>
                  <div
                    data-brain="arms"
                    role="table"
                    aria-label={t("vxs.brain.insights.table", { size: tierLabel(tier.tier) })}
                  >
                    <div role="row" data-head="">
                      <span role="columnheader">{t("vxs.brain.insights.column.setting")}</span>
                      <span role="columnheader">{t("vxs.brain.insights.column.runs")}</span>
                      <span role="columnheader">{t("vxs.brain.insights.column.pass")}</span>
                      <span role="columnheader">{t("vxs.brain.insights.column.checked")}</span>
                      <span role="columnheader">{t("vxs.brain.insights.column.cost")}</span>
                    </div>
                    <For
                      each={tier.arms}
                      fallback={
                        <div role="row" data-none="">
                          <span role="cell">{t("vxs.brain.insights.unchecked")}</span>
                        </div>
                      }
                    >
                      {(item) => (
                        <div role="row">
                          <span role="cell" data-part="setting">
                            <span title={setting(item)}>{setting(item)}</span>
                            <Show when={mark(item)}>{(label) => <Tag>{label()}</Tag>}</Show>
                          </span>
                          <span role="cell">{item.rows}</span>
                          <span role="cell" title={passRate(item)}>
                            {item.passRate === undefined || item.signal <= 0
                              ? t("vxs.brain.insights.none")
                              : `${Math.round(item.passRate * 100)}%`}
                            <Unseen>{passRate(item)}</Unseen>
                          </span>
                          <span role="cell">{Math.round(item.signal)}</span>
                          <span role="cell" data-codium={cost(item) === "Codium" ? "" : undefined}>
                            {cost(item)}
                          </span>
                        </div>
                      )}
                    </For>
                  </div>
                </>
              )
            }}
          </For>
          <p data-brain="note" data-lead="">
            {typographic(WORKFLOW.own)}
          </p>
        </Gate>
      </Show>
    </>
  )
}

function same(a: MemoryWorkflowArm, b: MemoryWorkflowArm) {
  return (
    a.arm.effort === b.arm.effort &&
    a.arm.split === b.arm.split &&
    a.arm.providerID === b.arm.providerID &&
    a.arm.modelID === b.arm.modelID &&
    a.arm.subagentModel === b.arm.subagentModel
  )
}
