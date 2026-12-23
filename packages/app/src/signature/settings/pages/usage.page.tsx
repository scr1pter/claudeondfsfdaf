// Settings > Usage & streak (U42A): the Settings-General board's page=usage over today's Usage page. What is left of
// the Codium plan, the 80% alert, the activity on this computer and, under what the board draws, everything else
// today's page shows. Reads and rules are today's: utils/usage-summary, codium-usage-model, codium-usage-alert and
// today's billing window (codium-purchase). Codium shows as a share or the word "Codium", never tokens or prices.
import { CodiumUsage } from "@vectordevai/core/codium-usage"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { CodiumPlan } from "@vectordevai/schema/codium-plan"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { CodiumBillingStatus, createCodiumBilling, useCodiumPurchase } from "@/components/codium-purchase"
import { sendUsageAlert, usageAlertsSent } from "@/components/codium-usage-alert"
import {
  codiumUsageRows,
  createUsageRefresh,
  renewalCard,
  usageForecast,
  usageFreshness,
  usageHistoryStrip,
  usageShare,
} from "@/components/settings-v2/codium-usage-model"
import { useLanguage } from "@/context/language"
import { sendPhoneAlert } from "@/context/phone-alerts"
import { usePlatform } from "@/context/platform"
import { useModels } from "@/context/models"
import { useServerSDK } from "@/context/server-sdk"
import { useSettings } from "@/context/settings"
import { formatServerError } from "@/utils/server-errors"
import { formatSessionCost } from "@/utils/session-cost"
import {
  helperUsage,
  modelLabel,
  normalizeUsageSummary,
  usageStreakCalendar,
  usageTokens,
  type DisplayUsageSummary,
} from "@/utils/usage-summary"
import { codiumChanged, newestRead, onCodiumChange, onCodiumTurnEnd } from "@/vector-account"
import { useFrameContext } from "../../frame/frame-context"
import { defineSettingsPage } from "../../registry/settings-pages"
import { SettingsCard, SettingsCardRow, SettingsPage, SettingsRow, SettingsSection, SettingsSegmented } from "../parts"
import { settingsEntry } from "../search-index"
import "./usage.page.css"

type View = "daily" | "weekly" | "cumulative"
const WEEKS = 40

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 })
const money = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 2 })
// Helpers such as autocomplete often cost less than a cent, which two decimals would show as free.
const smallMoney = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 4 })

/** "3m 10s", "1h 5m": the board's run times. */
function duration(milliseconds: number) {
  const seconds = Math.round(milliseconds / 1000)
  if (!seconds) return "0m"
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
  return `${Math.floor(seconds / 3600)}h ${Math.round((seconds % 3600) / 60)}m`
}

const dateKey = (date: Date) =>
  `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, "0")}-${`${date.getDate()}`.padStart(2, "0")}`
const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12)

/** The board's heatmap: the last 40 weeks as columns from Monday, shaded by the day's, week's or total chats. */
function heatmap(summary: DisplayUsageSummary, view: View) {
  const today = addDays(new Date(), 0)
  const todayKey = dateKey(today)
  const start = addDays(today, -((today.getDay() + 6) % 7) - (WEEKS - 1) * 7)
  const byDate = new Map(summary.days.map((day) => [day.date, day]))
  const sum = (dates: string[]) =>
    dates.reduce(
      (total, date) => {
        const day = byDate.get(date)
        return {
          chats: total.chats + (day?.tasks ?? 0),
          tokens: total.tokens + (day?.tokens ?? 0),
          codium: total.codium + (day?.codium ?? 0),
          unknown: total.unknown || (!!summary.legacyCodium && !!day),
        }
      },
      { chats: 0, tokens: 0, codium: 0, unknown: false },
    )
  const known = [...byDate.keys()].sort()
  const values = Array.from({ length: WEEKS }, (_, week) => {
    const monday = addDays(start, week * 7)
    const dates = Array.from({ length: 7 }, (_, index) => dateKey(addDays(monday, index)))
    return {
      monday,
      cells: dates.map((date, index) => ({
        date,
        day: addDays(monday, index),
        future: date > todayKey,
        ...sum(view === "daily" ? [date] : view === "weekly" ? dates : known.filter((item) => item <= date)),
      })),
    }
  })
  const peak = Math.max(0, ...values.flatMap((week) => week.cells.map((cell) => (cell.future ? 0 : cell.chats))))
  // The board's daily steps: 1 to 2, 3 to 5, 6 to 9 and 10 or more chats. Totals are shaded against their peak.
  const level = (cell: { chats: number; codium: number; tokens: number }) => {
    if (!cell.chats) return cell.codium || cell.tokens ? 1 : 0
    if (view === "daily") return cell.chats <= 2 ? 1 : cell.chats <= 5 ? 2 : cell.chats <= 9 ? 3 : 4
    return Math.max(1, Math.ceil((cell.chats / peak) * 4))
  }
  return values.map((week, index) => ({
    month:
      index > 0 && index < WEEKS - 1 && week.monday.getMonth() !== values[index - 1]!.monday.getMonth()
        ? week.monday.toLocaleDateString("en-US", { month: "short" })
        : "",
    cells: week.cells.map((cell) => ({ ...cell, level: cell.future ? 0 : level(cell) })),
  }))
}

/** A share of an allowance: a label, its words and a meter. */
function Tile(props: { label: string; value: string; meter?: { label: string; now: number; tone?: "low" | "empty" } }) {
  return (
    <div data-part="tile">
      <div data-part="label">{props.label}</div>
      <div data-part="value">{props.value}</div>
      <Show when={props.meter}>
        {(meter) => (
          <div
            data-part="meter"
            role="meter"
            aria-label={meter().label}
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={meter().now}
            data-tone={meter().tone}
          >
            <span style={{ width: `${meter().now}%` }} />
          </div>
        )}
      </Show>
    </div>
  )
}

function Bar(props: { share: number }) {
  return (
    <span data-part="bar" aria-hidden="true">
      <i style={{ width: `${Math.max(props.share, 2)}%` }} />
    </span>
  )
}

function UsagePage() {
  const ctx = useFrameContext()
  const language = useLanguage()
  const platform = usePlatform()
  const settings = useSettings()
  const sdk = useServerSDK()
  const models = useModels()
  const billing = createCodiumBilling()
  const purchase = useCodiumPurchase()

  // The plan's shares, read from the desktop as today's card reads them.
  const [codium, setCodium] = createStore<{
    status?: ModelPlanStatus.Status
    busy: boolean
    updatedAt?: number
    now: number
    identity?: string
  }>({ busy: false, now: Date.now() })
  const statusRead = newestRead()
  const read = async () => {
    const account = platform.vectorAccount
    if (!account?.codium) return
    const newest = statusRead()
    updates.read()
    setCodium("busy", true)
    const next = await account.codium().catch(() => ({
      signedIn: true,
      enabled: false,
      access: false,
      purchased: { bought: false },
      empty: false,
      low: false,
      error: ctx.t("vxs.settings.usage.codium.error"),
    }))
    if (!newest()) return
    setCodium("status", reconcile(next))
    setCodium("busy", false)
    if (!next.error) setCodium({ updatedAt: Date.now(), now: Date.now() })
  }
  const updates = createUsageRefresh(codiumChanged)
  onMount(() => {
    const account = platform.vectorAccount
    if (!account?.codium) return
    const identityRead = newestRead()
    const identity = identityRead()
    void account
      .status()
      .then((next) => {
        if (identity()) setCodium("identity", next.authenticated ? next.email : undefined)
      })
      .catch(() => undefined)
    onCleanup(
      account.onChange((next) => {
        identityRead()
        setCodium({ status: undefined, updatedAt: undefined, identity: next.authenticated ? next.email : undefined })
        void read()
      }),
    )
    onCleanup(onCodiumChange(() => void read()))
    onCleanup(onCodiumTurnEnd(updates.turn))
    window.addEventListener("focus", updates.focus)
    const freshness = setInterval(() => setCodium("now", Date.now()), 60_000)
    onCleanup(() => {
      statusRead()
      identityRead()
      updates.dispose()
      clearInterval(freshness)
      window.removeEventListener("focus", updates.focus)
    })
    void read()
  })
  createEffect(() => {
    void sendUsageAlert({
      status: codium.status,
      identity: codium.identity,
      desktop: settings.codium.alert80(),
      // The paired phones' own switch (Settings → Notifications), apart from this computer's.
      phone: settings.notifications.event("usage"),
      sent: usageAlertsSent,
      platform,
      sendPhone: (value) => sendPhoneAlert(platform, settings.notifications, value),
    })
  })

  const status = () => codium.status
  const plan = () => status()?.plan
  const notice = createMemo(() => {
    const current = status()
    return current && ModelPlanStatus.notice(current)
  })
  const month = () => usageShare(plan()?.left)
  const today = () => {
    const current = plan()?.today
    const share = current && usageShare(1 - current.used)
    if (!current || !share) return
    return {
      share,
      time: new Date(current.resetsAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }),
    }
  }
  // "This month" and "Today" are the tiles; what else the plan lists gets a plain row under the activity.
  const meters = () => codiumUsageRows(status()).filter((row) => row.label !== "This month" && row.label !== "Today")
  const ready = () => !!status()?.signedIn && !status()?.error
  const monthTone = () => {
    const kind = notice()?.kind
    if (kind === "empty" || month()?.left === 0) return "empty" as const
    return kind === "low" ? ("low" as const) : undefined
  }

  // Reading a failed or unread resource would reach the window's boundaries, so it is read only once it has a value.
  const [summary, { refetch }] = createResource(async () => {
    const response = await sdk().client.experimental.session.usage()
    if (response.data) return normalizeUsageSummary(response.data)
    throw new Error(formatServerError(response.error, undefined, ctx.t("vxs.settings.usage.error.load")))
  })
  const usage = () => (summary.state === "ready" || summary.state === "refreshing" ? summary.latest : undefined)

  const [view, setView] = createSignal<View>("daily")
  const weeks = createMemo(() => heatmap(normalizeUsageSummary(usage()), view()))
  const days = (count: number) =>
    ctx.t(count === 1 ? "vxs.settings.usage.days.one" : "vxs.settings.usage.days.other", { count })
  const own = (current: DisplayUsageSummary, value: number) =>
    CodiumUsage.withCodium(
      current.lifetimeTokens > 0 || !current.codiumResponses ? compact.format(value) : undefined,
      current.codiumResponses,
    )
  const breakdown = (current: DisplayUsageSummary, value: number) =>
    current.lifetimeTokens > 0 || !current.codiumResponses ? compact.format(value) : "—"
  const favorite = () => {
    const model = usage()?.favoriteModels[0]
    if (!model) return
    return (
      models.list().find((item) => item.id === model.modelID && item.provider.id === model.providerID)?.name ??
      modelLabel(model.modelID)
    )
  }
  const caption = () => [ctx.t(`vxs.settings.usage.heat.${view()}`), favorite()].filter((item) => !!item).join(" · ")
  const week = createMemo(() => {
    const current = usage()
    return current ? usageStreakCalendar(current) : []
  })

  return (
    <SettingsPage title={ctx.t("vxs.settings.page.usage")} subtitle={ctx.t("vxs.settings.usage.subtitle")}>
      <div data-vxs-usage="page">
        <Show when={platform.vectorAccount?.codium}>
          <SettingsSection
            title="vxs.settings.usage.codium"
            description={
              plan()
                ? ctx.t("vxs.settings.usage.codium.plan", {
                    plan: ctx.t("vxs.sidebar.account.plan", { plan: plan()!.name }),
                  })
                : ctx.t("vxs.settings.usage.codium.free")
            }
          >
            <div data-part="codium" data-component="vector-codium" aria-busy={codium.busy}>
              <Show
                when={status()}
                fallback={
                  <p role="status" data-part="quiet">
                    {ctx.t("vxs.settings.usage.codium.loading")}
                  </p>
                }
              >
                {(current) => (
                  <>
                    <Show when={current().error}>
                      <p role="alert" data-part="error">
                        {current().error}
                      </p>
                    </Show>
                    <Show when={!current().signedIn && !current().error}>
                      <p data-part="quiet">{ctx.t("vxs.settings.usage.codium.signIn")}</p>
                    </Show>
                    <Show when={ready()}>
                      <div data-part="tiles">
                        <Tile
                          label={ctx.t("vxs.settings.usage.tile.plan")}
                          value={plan() ? ctx.t("vxs.sidebar.account.plan", { plan: plan()!.name }) : CodiumPlan.FREE}
                        />
                        <Show when={plan()}>
                          {(active) => (
                            <>
                              <Tile
                                label={ctx.t(
                                  active().cancelAtPeriodEnd
                                    ? "vxs.settings.usage.tile.ends"
                                    : "vxs.settings.usage.tile.renews",
                                )}
                                value={new Date(active().renewsAt).toLocaleDateString("en-US", {
                                  month: "short",
                                  day: "numeric",
                                })}
                              />
                              <Tile
                                label={ctx.t("vxs.settings.usage.tile.month")}
                                value={month()?.text ?? ctx.t("vxs.settings.usage.tile.unavailable")}
                                meter={
                                  month() && {
                                    label: ctx.t("vxs.settings.usage.tile.month.meter"),
                                    now: month()!.left,
                                    tone: monthTone(),
                                  }
                                }
                              />
                              <Show when={today()}>
                                {(value) => (
                                  <Tile
                                    label={ctx.t("vxs.settings.usage.tile.today")}
                                    value={ctx.t("vxs.settings.usage.tile.today.value", {
                                      used: value().share.used,
                                      time: value().time,
                                    })}
                                    meter={{
                                      label: ctx.t("vxs.settings.usage.tile.today.meter"),
                                      now: value().share.used,
                                    }}
                                  />
                                )}
                              </Show>
                            </>
                          )}
                        </Show>
                      </div>
                      <Show when={notice()}>
                        {(value) => (
                          <p
                            role={value().kind === "empty" ? "alert" : "status"}
                            data-part="quiet"
                            data-slot={`codium-${value().kind}`}
                          >
                            {value().text}
                          </p>
                        )}
                      </Show>
                      <Show when={current().empty && plan()}>
                        <p data-part="quiet">{ctx.t("vxs.settings.usage.empty.keep")}</p>
                      </Show>
                      <Show when={plan()?.today?.reached}>
                        <p role="status" data-part="quiet">
                          {ctx.t("vxs.settings.usage.today.reached")}
                        </p>
                      </Show>
                      <Show when={plan()}>
                        <label data-part="notify">
                          <span data-part="box">
                            <input
                              type="checkbox"
                              checked={settings.codium.alert80()}
                              onChange={(event) => settings.codium.setAlert80(event.currentTarget.checked)}
                              aria-describedby="vxs-usage-notify-text"
                              aria-labelledby="vxs-usage-notify"
                            />
                          </span>
                          <span>
                            <span id="vxs-usage-notify" data-part="title">
                              {ctx.t("vxs.settings.usage.notify")}
                            </span>
                            <span id="vxs-usage-notify-text" data-part="hint">
                              {ctx.t("vxs.settings.usage.notify.text")}
                            </span>
                          </span>
                        </label>
                      </Show>
                    </Show>
                  </>
                )}
              </Show>
            </div>
          </SettingsSection>
        </Show>

        <SettingsSection title="vxs.settings.usage.activity" description={ctx.t("vxs.settings.usage.activity.text")}>
          <div data-part="activity">
            <Switch>
              <Match when={summary.state === "errored"}>
                <p role="alert" data-part="error">
                  <strong>{ctx.t("vxs.settings.usage.error")}</strong>{" "}
                  {formatServerError(summary.error, undefined, ctx.t("vxs.settings.usage.error.load"))}
                </p>
              </Match>
              <Match when={!usage()}>
                <p role="status" data-part="quiet">
                  {ctx.t("vxs.settings.usage.loading")}
                </p>
              </Match>
              <Match when={usage()}>
                {(current) => (
                  <>
                    <Show when={current().legacyCodium}>
                      <p data-part="quiet">{ctx.t("vxs.settings.usage.legacy")}</p>
                    </Show>
                    <dl data-part="metrics">
                      <For
                        each={
                          [
                            ["tokens", own(current(), current().lifetimeTokens)],
                            ["chats", compact.format(current().completedChats)],
                            ["conversations", compact.format(current().conversations)],
                            ["streak", days(current().currentStreak)],
                            ["longest", days(current().longestStreak)],
                            [
                              "cost",
                              formatSessionCost({
                                cost: current().lifetimeCost,
                                unpricedSteps: current().unpricedResponses,
                                codiumSteps: current().codiumResponses,
                                format: (value) => money.format(value),
                                t: language.t,
                              }),
                            ],
                            ["run", duration(current().averageTaskMs)],
                            ["perChat", own(current(), current().averageTokensPerChat)],
                          ] as const
                        }
                      >
                        {([name, value]) => (
                          <div>
                            <dd>{value}</dd>
                            <dt>{ctx.t(`vxs.settings.usage.metric.${name}`)}</dt>
                          </div>
                        )}
                      </For>
                    </dl>

                    <div data-part="streak">
                      <div data-part="text">
                        <div data-part="title">
                          {ctx.t("vxs.settings.usage.streak", { count: current().currentStreak })}
                        </div>
                        <div data-part="hint">
                          {current().currentStreak === 0
                            ? ctx.t("vxs.settings.usage.streak.none")
                            : ctx.t(
                                week().at(-1)?.active
                                  ? "vxs.settings.usage.streak.today"
                                  : "vxs.settings.usage.streak.open",
                                { days: days(current().longestStreak) },
                              )}
                        </div>
                      </div>
                      <div
                        data-part="week"
                        role="img"
                        aria-label={ctx.t("vxs.settings.usage.streak.week", {
                          count: week().filter((day) => day.active).length,
                        })}
                      >
                        <For each={week()}>
                          {(day) => (
                            <span
                              data-active={day.active ? "" : undefined}
                              data-today={day.today ? "" : undefined}
                              title={`${day.date}: ${usageTokens(day.tokens, day.codium, undefined, day.tokensUnknown)}`}
                            >
                              <i aria-hidden="true" />
                              <span aria-hidden="true">{day.label.slice(0, 1)}</span>
                            </span>
                          )}
                        </For>
                      </div>
                    </div>

                    <div data-part="heat-head">
                      <h3>{ctx.t("vxs.settings.usage.heat")}</h3>
                      <span>{caption()}</span>
                    </div>
                    <Show
                      when={current().days.length > 0}
                      fallback={<p data-part="quiet">{ctx.t("vxs.settings.usage.heat.empty")}</p>}
                    >
                      <div data-part="heat-scroll" tabIndex={0} aria-label={ctx.t("vxs.settings.usage.heat")}>
                        <div data-part="heat" role="img" aria-label={ctx.t("vxs.settings.usage.heat.label")}>
                          <span />
                          <div data-part="months" aria-hidden="true">
                            <For each={weeks()}>{(column) => <span>{column.month}</span>}</For>
                          </div>
                          <div data-part="weekdays" aria-hidden="true">
                            <span>Mon</span>
                            <span />
                            <span>Wed</span>
                            <span />
                            <span>Fri</span>
                          </div>
                          <div data-part="columns">
                            <For each={weeks()}>
                              {(column) => (
                                <div>
                                  <For each={column.cells}>
                                    {(cell) => (
                                      <span
                                        data-part="cell"
                                        data-date={cell.date}
                                        data-level={cell.level}
                                        data-future={cell.future ? "" : undefined}
                                        title={[
                                          cell.day.toLocaleDateString("en-US", {
                                            weekday: "short",
                                            month: "short",
                                            day: "numeric",
                                          }),
                                          ...(cell.future
                                            ? []
                                            : [
                                                ctx.t(
                                                  cell.chats === 1
                                                    ? "vxs.settings.usage.heat.chats.one"
                                                    : "vxs.settings.usage.heat.chats.other",
                                                  { count: cell.chats },
                                                ),
                                                ...(cell.tokens || cell.codium
                                                  ? [usageTokens(cell.tokens, cell.codium, undefined, cell.unknown)]
                                                  : []),
                                              ]),
                                        ].join(" · ")}
                                      />
                                    )}
                                  </For>
                                </div>
                              )}
                            </For>
                          </div>
                        </div>
                      </div>
                      <div data-part="legend" aria-hidden="true">
                        <span>{ctx.t("vxs.settings.usage.heat.less")}</span>
                        <For each={[0, 1, 2, 3, 4]}>{(level) => <span data-part="cell" data-level={level} />}</For>
                        <span>{ctx.t("vxs.settings.usage.heat.more")}</span>
                      </div>
                    </Show>
                  </>
                )}
              </Match>
            </Switch>
          </div>
        </SettingsSection>

        {/* From here down the board draws nothing: today's other cards and settings. */}
        <SettingsSection
          title="vxs.settings.usage.detail"
          description={
            usage() ? ctx.t("vxs.settings.usage.detail.text", { days: days(usage()!.activeDays) }) : undefined
          }
          actions={
            <VxsButton kind="ghost" size={24} disabled={summary.loading} onClick={() => void refetch()}>
              {ctx.t("vxs.settings.usage.refresh")}
            </VxsButton>
          }
        >
          <SettingsRow title={ctx.t("vxs.settings.usage.view")} description={ctx.t("vxs.settings.usage.view.text")}>
            <SettingsSegmented
              label={ctx.t("vxs.settings.usage.view")}
              value={view()}
              onChange={setView}
              options={(["daily", "weekly", "cumulative"] as const).map((value) => ({
                value,
                label: ctx.t(`vxs.settings.usage.view.${value}`),
              }))}
            />
          </SettingsRow>
          <Show when={usage()}>
            {(current) => (
              <>
                <Show when={(current().codiumResponses ?? 0) > 0}>
                  <p data-part="quiet">{ctx.t("vxs.settings.usage.detail.codium")}</p>
                </Show>
                <dl data-part="metrics" data-gap="">
                  <For
                    each={
                      [
                        ["input", breakdown(current(), current().inputTokens)],
                        ["output", breakdown(current(), current().outputTokens)],
                        ["reasoning", breakdown(current(), current().reasoningTokens)],
                        ["cache", breakdown(current(), current().cachedTokens)],
                        ["peak", breakdown(current(), current().peakTokens)],
                        ["longestRun", duration(current().longestTaskMs)],
                      ] as const
                    }
                  >
                    {([name, value]) => (
                      <div>
                        <dd>{value}</dd>
                        <dt>{ctx.t(`vxs.settings.usage.${name}`)}</dt>
                      </div>
                    )}
                  </For>
                </dl>
              </>
            )}
          </Show>
        </SettingsSection>

        <Show when={usage()}>
          {(current) => (
            <>
              <SettingsSection
                title="vxs.settings.usage.models"
                description={`${ctx.t("vxs.settings.usage.models.text")} · ${ctx.t("vxs.settings.usage.models.count", { count: compact.format(current().modelResponses) })}`}
                body="plain"
              >
                <Show
                  when={current().favoriteModels.length > 0 || (current().codiumResponses ?? 0) > 0}
                  fallback={<p data-part="quiet">{ctx.t("vxs.settings.usage.models.empty")}</p>}
                >
                  <SettingsCard label={ctx.t("vxs.settings.usage.models")}>
                    <For each={current().favoriteModels}>
                      {(model) => (
                        <SettingsCardRow
                          title={modelLabel(model.modelID)}
                          description={
                            <>
                              {model.providerID}
                              <Show when={!current().legacyCodium}>
                                <Bar share={model.percentage} />
                              </Show>
                            </>
                          }
                        >
                          <span data-part="share">
                            <Show when={!current().legacyCodium}>
                              <span>{model.percentage.toFixed(1)}%</span>
                            </Show>
                            <span data-part="hint">{compact.format(model.tokens)}</span>
                          </span>
                        </SettingsCardRow>
                      )}
                    </For>
                    <Show when={(current().codiumResponses ?? 0) > 0}>
                      <SettingsCardRow
                        title={ctx.t("vxs.settings.usage.codium")}
                        description={ctx.t("vxs.settings.usage.models.codium")}
                      />
                    </Show>
                  </SettingsCard>
                </Show>
              </SettingsSection>

              <SettingsSection
                title="vxs.settings.usage.effort"
                description={ctx.t("vxs.settings.usage.effort.text", {
                  effort: current().effortLevels[0]?.label ?? ctx.t("vxs.settings.usage.effort.none"),
                })}
                body="plain"
              >
                <Show
                  when={current().effortLevels.length > 0}
                  fallback={<p data-part="quiet">{ctx.t("vxs.settings.usage.effort.empty")}</p>}
                >
                  <SettingsCard label={ctx.t("vxs.settings.usage.effort")}>
                    <For each={current().effortLevels}>
                      {(effort) => (
                        <SettingsCardRow
                          title={effort.label}
                          description={
                            <>
                              {ctx.t("vxs.settings.usage.models.count", { count: effort.responses })}
                              <Bar share={effort.percentage} />
                            </>
                          }
                        >
                          <span data-part="share">
                            <span>{effort.percentage.toFixed(1)}%</span>
                          </span>
                        </SettingsCardRow>
                      )}
                    </For>
                  </SettingsCard>
                </Show>
              </SettingsSection>

              <Show when={helperUsage(current().helpers).length > 0}>
                <SettingsSection
                  title="vxs.settings.usage.helpers"
                  description={ctx.t("vxs.settings.usage.helpers.text")}
                  body="plain"
                >
                  <div data-component="settings-usage-helpers">
                    <SettingsCard label={ctx.t("vxs.settings.usage.helpers")}>
                      <For each={helperUsage(current().helpers)}>
                        {(helper) => (
                          <SettingsCardRow
                            title={helper.label}
                            description={`${ctx.t(
                              helper.sessions === 1
                                ? "vxs.settings.usage.helpers.runs.one"
                                : "vxs.settings.usage.helpers.runs.other",
                              { count: helper.sessions },
                            )} · ${usageTokens(helper.tokens, helper.codiumSteps, (value) => compact.format(value), current().legacyCodium)}`}
                          >
                            <span data-part="share">
                              <span>
                                {CodiumUsage.withCodium(
                                  helper.cost > 0 || !helper.codiumSteps
                                    ? (helper.cost > 0 && helper.cost < 0.01 ? smallMoney : money).format(helper.cost)
                                    : undefined,
                                  helper.codiumSteps,
                                )}
                              </span>
                            </span>
                          </SettingsCardRow>
                        )}
                      </For>
                    </SettingsCard>
                  </div>
                </SettingsSection>
              </Show>
            </>
          )}
        </Show>

        <Show when={platform.vectorAccount?.codium && status()}>
          <SettingsSection title="vxs.settings.usage.plan">
            <For each={meters()}>
              {(row) => (
                <SettingsRow title={row.label} description={row.detail}>
                  <span data-part="share">
                    <span>{row.share?.text ?? ctx.t("vxs.settings.usage.tile.unavailable")}</span>
                  </span>
                </SettingsRow>
              )}
            </For>
            <Show when={status()!.velocity === "coming"}>
              <p data-part="quiet">{ctx.t("vxs.settings.usage.velocity")}</p>
            </Show>
            <Show when={usageHistoryStrip(status(), codium.now)}>
              {(strip) => (
                <figure data-part="history" data-slot="codium-history">
                  <ol aria-label={ctx.t("vxs.settings.usage.history")}>
                    <For each={strip().days}>
                      {(day) => (
                        <li
                          data-period={day.period ? "current" : "before"}
                          data-today={day.today ? "" : undefined}
                          aria-label={day.label}
                          title={day.label}
                        >
                          <span style={{ height: `${day.height}%` }} />
                        </li>
                      )}
                    </For>
                  </ol>
                  <figcaption data-part="quiet">{strip().caption}</figcaption>
                </figure>
              )}
            </Show>
            <Show when={usageForecast(status())}>
              {(forecast) => (
                <p data-part="quiet" data-slot="codium-forecast">
                  {forecast()}
                </p>
              )}
            </Show>
            <Show when={renewalCard(status(), usage())}>
              {(card) => (
                <div data-part="renewal" data-slot="codium-renewal">
                  <SettingsCard label={card().title}>
                    <SettingsCardRow title={card().title} description={card().note} />
                    <For each={card().rows}>
                      {(row) => (
                        <SettingsCardRow title={row.label} height={40}>
                          <span data-part="share">
                            <span>{row.value}</span>
                          </span>
                        </SettingsCardRow>
                      )}
                    </For>
                  </SettingsCard>
                </div>
              )}
            </Show>
            <div data-part="buttons">
              <Show when={status()!.signedIn && (platform.vectorAccount?.billing || status()!.enabled)}>
                <VxsButton
                  onClick={() =>
                    platform.vectorAccount?.billing ? purchase() : platform.openLink(ModelPlanStatus.PURCHASE_URL)
                  }
                >
                  {ctx.t(plan() ? "vxs.settings.usage.plan.change" : "vxs.settings.usage.plan.see")}
                </VxsButton>
              </Show>
              <Show when={plan()?.action === "update-card" || plan()?.action === "confirm-payment"}>
                <VxsButton
                  disabled={billing.busy()}
                  onClick={() =>
                    void billing.run(
                      {
                        kind: "portal",
                        ...(plan()?.action === "update-card" ? { flow: "payment_method_update" as const } : {}),
                      },
                      { paying: plan()?.action === "confirm-payment" },
                    )
                  }
                >
                  {ctx.t(
                    plan()?.action === "confirm-payment"
                      ? "vxs.settings.usage.plan.confirm"
                      : "vxs.settings.usage.plan.card",
                  )}
                </VxsButton>
              </Show>
              <Show when={plan() || status()!.customer}>
                <VxsButton disabled={billing.busy()} onClick={() => void billing.run({ kind: "portal" })}>
                  {ctx.t("vxs.settings.usage.plan.manage")}
                </VxsButton>
              </Show>
              <Show when={status()!.signedIn}>
                <VxsButton
                  kind="ghost"
                  aria-label={`${ctx.t("vxs.settings.usage.refresh")}, ${ctx.t("vxs.settings.usage.codium")}`}
                  disabled={codium.busy}
                  onClick={codiumChanged}
                >
                  {ctx.t("vxs.settings.usage.refresh")}
                </VxsButton>
              </Show>
            </div>
            <p data-part="quiet" data-slot="codium-freshness">
              {usageFreshness(codium.updatedAt, codium.now)}
            </p>
            <CodiumBillingStatus billing={billing} />
          </SettingsSection>
        </Show>
      </div>
    </SettingsPage>
  )
}

export default defineSettingsPage({
  ...settingsEntry("usage"),
  component: UsagePage,
  search: [
    { section: "vxs.settings.usage.codium", keywords: ["plan", "percent", "month", "notify", "alert"] },
    { section: "vxs.settings.usage.activity", keywords: ["streak", "heatmap", "chats"] },
    { section: "vxs.settings.usage.models", keywords: ["model", "tokens"] },
    { section: "vxs.settings.usage.plan", keywords: ["billing", "invoices"] },
  ],
})
