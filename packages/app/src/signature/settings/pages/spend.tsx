// Settings › Spend limits (U40B, the Settings-More board's page=spend). The desktop's ledger, what counts as an amount
// and what each field saves are today's page's (components/settings-v2/use-spend-limits.ts and spend-limits-model.ts);
// this file only draws them. Codium reads "Codium", never dollars or tokens.
import { CodiumUsage } from "@vectordevai/core/codium-usage"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import { createEffect, createUniqueId, For, on, Show, untrack, type Resource } from "solid-js"
import { recentRunMeta } from "@/components/settings-v2/spend-limits-model"
import { SPEND_COLUMNS, useSpendLimits, warnAtText, type SpendField } from "@/components/settings-v2/use-spend-limits"
import { useLanguage } from "@/context/language"
import { formatUsd } from "@/features/economics/format-spend"
import {
  spendLimitsApi,
  type SpendLimitsApi,
  type SpendPolicy,
  type SpendWindowTotal,
} from "@/features/economics/spend-limits-api"
import { SettingsCard, SettingsCardRow, SettingsNote, SettingsPage, SettingsSection } from "../parts"
import { refusedLimit } from "./spend-model"
import "./spend.css"

const FIELDS: readonly SpendField[] = ["perRun", "perDay", "perMonth", "warnAt"]

/** A cap as it was typed: two decimals, more when it has them, so what the field shows is what is saved. */
const cap = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 10,
})

/** Read early, a resource would hide the whole page until it is there, and one that failed would throw. */
const read = <T,>(resource: Resource<T>) =>
  resource.state === "ready" || resource.state === "refreshing" ? resource.latest : undefined

export default function SpendPage() {
  const language = useLanguage()
  const api = spendLimitsApi()
  return (
    <SettingsPage title={language.t("vxs.settings.spend.title")} subtitle={language.t("vxs.settings.spend.subtitle")}>
      <div data-vxs-spend="">
        <Show when={api} fallback={<SettingsNote kind="box">{language.t("vxs.settings.spend.web")}</SettingsNote>}>
          {(ledger) => <Ledger api={ledger()} />}
        </Show>
      </div>
    </SettingsPage>
  )
}

function Ledger(props: { api: SpendLimitsApi }) {
  const language = useLanguage()
  const id = createUniqueId()
  const spend = useSpendLimits(props.api, {
    refuse: (field, text) => {
      const reason = refusedLimit(field, text)
      return reason && language.t(reason)
    },
  })
  const total = (window: SpendWindowTotal) =>
    CodiumUsage.withCodium(formatUsd(window.costUsd), Number(window.billing === "codium"))
  const unmeasured = () => read(spend.summary)?.all.month.unmeasuredRuns ?? 0
  return (
    <>
      <SettingsSection title="vxs.settings.spend.totals">
        <div data-part="totals">
          <Show
            when={read(spend.summary)}
            fallback={
              <p data-part="line" role="status">
                {language.t(
                  spend.summary.error ? "vxs.settings.spend.totals.failed" : "vxs.settings.spend.totals.loading",
                )}
              </p>
            }
          >
            {(summary) => (
              <dl>
                <div>
                  <dt>{language.t("vxs.settings.spend.totals.today")}</dt>
                  <dd>{total(summary().all.day)}</dd>
                </div>
                <div>
                  <dt>{language.t("vxs.settings.spend.totals.month")}</dt>
                  <dd>{total(summary().all.month)}</dd>
                </div>
              </dl>
            )}
          </Show>
          <Show when={unmeasured() > 0}>
            <p data-part="unmeasured">
              <strong>
                {unmeasured() === 1
                  ? language.t("vxs.settings.spend.unmeasured.one")
                  : language.t("vxs.settings.spend.unmeasured", { count: unmeasured() })}
              </strong>{" "}
              <span>{language.t("vxs.settings.spend.unmeasured.text")}</span>
            </p>
          </Show>
          <p data-part="line">{language.t("vxs.settings.spend.totals.text")}</p>
        </div>
      </SettingsSection>
      <SettingsSection title="vxs.settings.spend.limits" description={language.t("vxs.settings.spend.limits.text")}>
        <div data-part="columns">
          <For each={SPEND_COLUMNS}>
            {(column) => (
              <SettingsCard pad label={language.t(`vxs.settings.spend.${column.key}`)}>
                <h3>{language.t(`vxs.settings.spend.${column.key}`)}</h3>
                <For each={FIELDS}>
                  {(field) => <Field spend={spend} column={column.key} field={field} error={`${id}-error`} />}
                </For>
              </SettingsCard>
            )}
          </For>
        </div>
        <Show when={spend.error() || spend.policy.error}>
          <p id={`${id}-error`} data-part="error" role="alert">
            {spend.error() || language.t("vxs.settings.spend.limits.failed")}
          </p>
        </Show>
      </SettingsSection>
      <SettingsSection
        title="vxs.settings.spend.hosted"
        body="plain"
        description={
          <>
            <span data-part="paragraph">{language.t("vxs.settings.spend.hosted.cost")}</span>
            <span data-part="paragraph">{language.t("vxs.settings.spend.hosted.caps")}</span>
          </>
        }
      />
      <SettingsSection title="vxs.settings.spend.recent" body="plain">
        <Show
          when={read(spend.recent)?.length}
          fallback={
            <p data-part="none" role="status">
              {language.t(
                spend.recent.error
                  ? "vxs.settings.spend.recent.failed"
                  : spend.recent.loading
                    ? "vxs.settings.spend.recent.loading"
                    : "vxs.settings.spend.recent.none",
              )}
            </p>
          }
        >
          <SettingsCard label={language.t("vxs.settings.spend.recent")}>
            <For each={read(spend.recent)}>
              {(run) => (
                <SettingsCardRow
                  title={run.model || language.t("vxs.settings.spend.recent.unknown")}
                  description={recentRunMeta(run)}
                />
              )}
            </For>
          </SettingsCard>
        </Show>
      </SettingsSection>
    </>
  )
}

/** One cap, or a column's Warn at. Saved on Enter and on leaving the field, with the rest of its column. */
function Field(props: {
  spend: ReturnType<typeof useSpendLimits>
  column: keyof SpendPolicy
  field: SpendField
  /** The id of the line that says what is wrong. */
  error: string
}) {
  const language = useLanguage()
  const id = createUniqueId()
  let input: HTMLInputElement | undefined
  let saving = 0
  // The text this page put in the field last, and the one last handed to the ledger. Anything else is still being typed.
  let shown = ""
  let sent: string | undefined
  const text = () => {
    const set = read(props.spend.policy)?.[props.column]
    if (props.field === "warnAt") return warnAtText(set, props.spend.pending()[props.column])
    const usd = set?.[props.field]?.usd
    return usd === undefined ? "" : cap.format(usd)
  }
  const wrong = () => {
    const problem = props.spend.problem()
    return problem?.column === props.column && problem.field === props.field
  }
  const write = () => {
    if (!input) return
    shown = untrack(text)
    input.value = shown
  }
  const save = async (typed: string) => {
    saving++
    sent = typed
    const done = await (props.field === "warnAt"
      ? props.spend.setWarnAt(props.column, typed)
      : props.spend.setLimit(props.column, props.field, typed))
    saving--
    // Not written over by an earlier save: only the answer to the text that is there replaces it.
    if (done && !saving && input?.value === typed) write()
  }
  createEffect(
    on(text, () => {
      if (saving || !input) return
      if (input !== document.activeElement || input.value === shown || input.value === sent) write()
    }),
  )
  // Saving another field takes the message away, so a refused number must not stay behind looking saved.
  createEffect(
    on(wrong, (now, before) => {
      if (before && !now && !saving && input !== document.activeElement) write()
    }),
  )
  return (
    <div data-part="field">
      <label for={id}>{language.t(`vxs.settings.spend.${props.field}`)}</label>
      <VxsTextField
        ref={input}
        id={id}
        aria-label={language.t(`vxs.settings.spend.${props.field}`)}
        aria-describedby={wrong() ? props.error : undefined}
        inputmode="decimal"
        autocomplete="off"
        placeholder={language.t(
          props.field === "warnAt" ? "vxs.settings.spend.warnAt.default" : "vxs.settings.spend.no-limit",
        )}
        disabled={props.spend.policy.loading || !!props.spend.policy.error}
        invalid={wrong()}
        onChange={(event) => void save(event.currentTarget.value)}
      />
    </div>
  )
}
