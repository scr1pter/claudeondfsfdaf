import { Component, For, Show } from "solid-js"
import { spendLimitsApi, type SpendLimitsApi } from "@/features/economics/spend-limits-api"
import { LIMIT_FIELDS, SCOPE_NOTES, recentRunMeta, summaryLine } from "./spend-limits-model"
import { SPEND_COLUMNS, useSpendLimits, warnAtText } from "./use-spend-limits"
import { COST } from "@/features/local/local-model"
import "./settings-v2.css"

// Bound to the desktop spend ledger. The web build has no ledger, so the
// settings navigation hides this page there; the fallback covers a direct link.
export const SettingsSpendLimitsV2: Component = () => {
  const api = spendLimitsApi()
  return (
    <section class="settings-v2-page">
      <div class="settings-v2-page-hero">
        <div>
          <p class="settings-v2-page-kicker">Spend</p>
          <h2 class="settings-v2-page-title">Spend limits</h2>
          <p class="settings-v2-page-subtitle">
            Caps are checked after every model step. Vector stops a run within one step of its cap for each agent
            running at the time, and before a step it estimates would cross it.
          </p>
        </div>
      </div>
      <Show
        when={api}
        fallback={<p class="settings-v2-card-description">Spend limits are kept by the Vector desktop app.</p>}
      >
        {(ledger) => <SpendLimitsPanel api={ledger()} />}
      </Show>
    </section>
  )
}

function SpendLimitsPanel(props: { api: SpendLimitsApi }) {
  const { error, policy, summary, recent, pending, setLimit, setWarnAt } = useSpendLimits(props.api)

  return (
    <>
      <div class="settings-v2-card settings-v2-card--wide">
        <div class="settings-v2-card-head">
          <div class="settings-v2-card-copy">
            <h3 class="settings-v2-card-title">
              <Show when={summary()} fallback="Loading totals…">
                {(value) => summaryLine(value())}
              </Show>
            </h3>
            <Show when={(summary()?.all.month.unmeasuredRuns ?? 0) > 0}>
              <p class="settings-v2-card-description">
                Unmeasured runs reported no usage. They are not counted as free, and they cannot be held to a dollar
                cap.
              </p>
            </Show>
          </div>
        </div>
      </div>

      <div>
        <For each={SCOPE_NOTES}>{(note) => <p class="settings-v2-card-description">{note}</p>}</For>
      </div>

      <div class="settings-v2-card settings-v2-card--wide" data-section="local-cost">
        <div class="settings-v2-card-head">
          <div class="settings-v2-card-copy">
            <h3 class="settings-v2-card-title">Models on servers you host</h3>
            <p class="settings-v2-card-description">{COST}</p>
            <p class="settings-v2-card-description">
              Dollar caps skip a model on this computer, or on a private server on your Vector Local list, that has no
              price set, so a cap does not stop its run for being unpriced. A server with a price in your config is
              capped like any other.
            </p>
          </div>
        </div>
      </div>

      <div class="settings-v2-section-grid">
        <For each={SPEND_COLUMNS}>
          {(column) => (
            <div class="settings-v2-card">
              <div class="settings-v2-card-head">
                <div class="settings-v2-card-copy">
                  <h3 class="settings-v2-card-title">{column.title}</h3>
                </div>
              </div>
              <div class="settings-v2-card-body">
                <For each={LIMIT_FIELDS}>
                  {(field) => (
                    <label class="settings-v2-field">
                      <span class="settings-v2-field-label">{field.label}</span>
                      <input
                        class="settings-v2-textarea"
                        inputmode="decimal"
                        placeholder="No limit"
                        disabled={policy.loading}
                        value={policy()?.[column.key][field.key]?.usd ?? ""}
                        onChange={(event) => setLimit(column.key, field.key, event.currentTarget.value)}
                      />
                    </label>
                  )}
                </For>
                <label class="settings-v2-field">
                  <span class="settings-v2-field-label">Warn at</span>
                  <input
                    class="settings-v2-textarea"
                    inputmode="decimal"
                    placeholder="80%"
                    disabled={policy.loading}
                    value={warnAtText(policy()?.[column.key], pending()[column.key])}
                    onChange={(event) => setWarnAt(column.key, event.currentTarget.value)}
                  />
                </label>
              </div>
            </div>
          )}
        </For>
      </div>

      <Show when={error()}>
        <p class="settings-v2-error" role="alert">
          {error()}
        </p>
      </Show>

      <div class="settings-v2-card settings-v2-card--wide">
        <div class="settings-v2-card-head">
          <div class="settings-v2-card-copy">
            <h3 class="settings-v2-card-title">Recent runs</h3>
          </div>
        </div>
        <div class="settings-v2-card-body">
          <Show
            when={(recent() ?? []).length > 0}
            fallback={<p class="settings-v2-card-description">No runs recorded yet.</p>}
          >
            <div>
              <For each={recent()}>
                {(run) => (
                  <div class="settings-v2-list-item">
                    <p class="settings-v2-list-title">{run.model || "Unknown model"}</p>
                    <p class="settings-v2-list-meta">{recentRunMeta(run)}</p>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </div>
      </div>
    </>
  )
}
