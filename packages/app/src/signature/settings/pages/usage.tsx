// Settings › Usage & streak (U42A, the Settings-General board). What is left of this month's Codium, always as a share,
// and what this computer counted. Both reads and every rule are today's page's (components/use-codium-status.ts,
// settings-v2/use-local-usage.ts); this file draws them.
import { CodiumUsage } from "@vectordevai/core/codium-usage"
import { CodiumPlan } from "@vectordevai/schema/codium-plan"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { createMemo, createSignal, createUniqueId, For, Match, Show, Switch, type JSX } from "solid-js"
import {
  codiumUsageRows,
  renewalCard,
  usageForecast,
  usageFreshness,
  usageHistoryStrip,
} from "@/components/settings-v2/codium-usage-model"
import { modelLabel, money, number, smallMoney, useLocalUsage } from "@/components/settings-v2/use-local-usage"
import { useCodiumStatus } from "@/components/use-codium-status"
import { useLanguage } from "@/context/language"
import { ServerConnection, useServer } from "@/context/server"
import { usePlatform } from "@/context/platform"
import { useSettings } from "@/context/settings"
import { formatServerError } from "@/utils/server-errors"
import { formatSessionCost } from "@/utils/session-cost"
import { helperUsage, usageStreakCalendar, usageTokens, type DisplayUsageSummary } from "@/utils/usage-summary"
import { codiumChanged } from "@/vector-account"
import { useFrameContext } from "../../frame/frame-context"
import {
  SettingsCard,
  SettingsCardRow,
  SettingsNote,
  SettingsPage,
  SettingsRow,
  SettingsSection,
  SettingsSegmented,
} from "../parts"
import { activeInMap, activityWeeks, runLength, type ActivityDay, type ActivityView } from "./usage-model"
import "./usage.css"

/** "Dec 1": a renewal is at most a month away, so the board leaves the year out. */
const day = (time: number) => new Date(time).toLocaleDateString("en-US", { month: "short", day: "numeric" })

type Codium = ReturnType<typeof useCodiumStatus>

export default function UsagePage() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const codium = useCodiumStatus()
  const local = useLocalUsage()
  const countedText = useCountedText()
  // A refresh keeps the last counts on the page. Before the first answer `latest` would suspend it.
  const counted = () =>
    local.summary.state === "ready" || local.summary.state === "refreshing" ? local.summary.latest : undefined
  return (
    <SettingsPage title={ctx.t("vxs.settings.usage.title")} subtitle={ctx.t("vxs.settings.usage.subtitle")}>
      <div data-vxs-usage="">
        <Show when={platform.vectorAccount?.codium}>
          <CodiumSection codium={codium} summary={counted()} />
        </Show>
        <Show
          when={counted()}
          fallback={
            <SettingsSection title="vxs.settings.usage.activity" description={countedText()} body="plain">
              <Show
                when={local.summary.error}
                fallback={<SettingsNote live>{ctx.t("vxs.settings.usage.activity.loading")}</SettingsNote>}
              >
                {(error) => (
                  <div role="alert">
                    <SettingsNote
                      kind="box"
                      actions={
                        <VxsButton size={24} disabled={local.summary.loading} onClick={() => void local.refetch()}>
                          {ctx.t("vxs.settings.usage.codium.retry")}
                        </VxsButton>
                      }
                    >
                      {ctx.t("vxs.settings.usage.activity.failed")}.{" "}
                      {formatServerError(error(), undefined, "Vector could not load local usage data.")}
                    </SettingsNote>
                  </div>
                )}
              </Show>
            </SettingsSection>
          }
        >
          {(summary) => <Activity summary={summary()} />}
        </Show>
        <SettingsSection title="vxs.settings.usage.page">
          <Show when={codium.state.status?.signedIn}>
            <SettingsRow
              title={ctx.t("vxs.settings.usage.billing")}
              description={ctx.t("vxs.settings.usage.billing.text")}
            >
              <VxsButton size={24} onClick={() => ctx.bridge.open.settings("account")}>
                {ctx.t("vxs.settings.usage.codium.account")}
              </VxsButton>
            </SettingsRow>
          </Show>
          <SettingsRow
            title={ctx.t("vxs.settings.usage.fresh")}
            description={
              platform.vectorAccount?.codium ? usageFreshness(codium.state.updatedAt, codium.state.now) : undefined
            }
          >
            <VxsButton
              size={24}
              disabled={codium.state.busy || local.summary.loading}
              onClick={() => {
                codiumChanged()
                void local.refetch()
              }}
            >
              {ctx.t("vxs.settings.usage.refresh")}
            </VxsButton>
          </SettingsRow>
        </SettingsSection>
      </div>
    </SettingsPage>
  )
}

function Tile(props: {
  label: string
  value: JSX.Element
  detail?: string
  meter?: { name: string; share: number; tone: string }
}) {
  return (
    <div data-part="tile">
      <div data-part="label">{props.label}</div>
      <div data-part="value">{props.value}</div>
      <Show when={props.detail}>
        <div data-part="detail">{props.detail}</div>
      </Show>
      <Show when={props.meter}>
        {(meter) => (
          <div
            data-part="meter"
            data-tone={meter().tone}
            role="meter"
            aria-label={meter().name}
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={meter().share}
          >
            <span style={{ width: `${meter().share}%` }} />
          </div>
        )}
      </Show>
    </div>
  )
}

function CodiumSection(props: { codium: Codium; summary?: DisplayUsageSummary }) {
  const ctx = useFrameContext()
  const settings = useSettings()
  const id = createUniqueId()
  const state = props.codium.state
  const plan = props.codium.plan
  const notice = props.codium.notice
  const planName = () => {
    const name = plan()?.name
    return name ? ctx.t("vxs.settings.usage.codium.name", { plan: name }) : CodiumPlan.FREE
  }
  const tone = (label: string, left: number) => {
    const current = label === "This month" ? notice() : undefined
    if (current) return current.kind
    if (left === 0) return "empty"
    return left < 10 ? "low" : "ok"
  }
  const text = (value: string) => value.charAt(0).toLowerCase() + value.slice(1)
  return (
    <SettingsSection
      title="vxs.settings.usage.codium"
      description={
        plan() ? ctx.t("vxs.settings.usage.codium.text", { plan: planName() }) : ctx.t("vxs.settings.usage.codium.none")
      }
    >
      <div data-part="codium" aria-busy={state.busy}>
        <Switch>
          <Match when={!state.status}>
            <p data-part="line" role="status">
              {ctx.t("vxs.settings.usage.codium.loading")}
            </p>
          </Match>
          <Match when={state.status?.error}>
            {(error) => (
              <div role="alert">
                <SettingsNote
                  kind="box"
                  actions={
                    <VxsButton size={24} disabled={state.busy} onClick={codiumChanged}>
                      {ctx.t("vxs.settings.usage.codium.retry")}
                    </VxsButton>
                  }
                >
                  {error()}
                </SettingsNote>
              </div>
            )}
          </Match>
          <Match when={!state.status?.signedIn}>
            <SettingsNote
              kind="box"
              actions={
                <VxsButton size={24} onClick={() => ctx.bridge.open.settings("account")}>
                  {ctx.t("vxs.settings.usage.codium.account")}
                </VxsButton>
              }
            >
              {ctx.t("vxs.settings.usage.codium.signin")}
            </SettingsNote>
          </Match>
          <Match when={state.status}>
            {(status) => (
              <>
                <div data-part="tiles">
                  <Tile label={ctx.t("vxs.settings.usage.plan")} value={planName()} />
                  <Show when={plan()}>
                    {(active) => (
                      <Tile
                        label={ctx.t(
                          active().cancelAtPeriodEnd ? "vxs.settings.usage.ends" : "vxs.settings.usage.renews",
                        )}
                        value={day(active().renewsAt)}
                      />
                    )}
                  </Show>
                  <For each={codiumUsageRows(status())}>
                    {(row) => (
                      <Show
                        when={row.share}
                        fallback={
                          <Tile label={row.label} value={ctx.t("vxs.settings.usage.unavailable")} detail={row.detail} />
                        }
                      >
                        {(share) => (
                          // The board says today's share the other way round: what is used, and when it resets.
                          <Show
                            when={row.label === "Today" && row.detail}
                            fallback={
                              <Tile
                                label={row.label}
                                value={share().text}
                                detail={row.detail}
                                meter={{
                                  name: ctx.t("vxs.settings.usage.meter.left", { name: row.label }),
                                  share: share().left,
                                  tone: tone(row.label, share().left),
                                }}
                              />
                            }
                          >
                            {(detail) => (
                              <Tile
                                label={row.label}
                                value={`${share().used}% · ${text(detail())}`}
                                meter={{
                                  name: ctx.t("vxs.settings.usage.meter.used", { name: row.label }),
                                  share: share().used,
                                  tone: tone(row.label, share().left),
                                }}
                              />
                            )}
                          </Show>
                        )}
                      </Show>
                    )}
                  </For>
                </div>
                <Show when={notice()}>
                  {(current) => (
                    <p
                      data-part="line"
                      data-kind={current().kind}
                      role={current().kind === "empty" ? "alert" : "status"}
                    >
                      {current().text}
                    </p>
                  )}
                </Show>
                <Show when={status().empty && plan()}>
                  <p data-part="line">{ctx.t("vxs.settings.usage.spent")}</p>
                </Show>
                <Show when={plan()?.today?.reached}>
                  <p data-part="line" role="status">
                    {ctx.t("vxs.settings.usage.reached")}
                  </p>
                </Show>
                <Show when={usageHistoryStrip(status(), state.now)}>
                  {(strip) => (
                    <figure data-part="history">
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
                      <figcaption>{strip().caption}</figcaption>
                    </figure>
                  )}
                </Show>
                <Show when={usageForecast(status())}>{(forecast) => <p data-part="line">{forecast()}</p>}</Show>
                <Show when={status().velocity === "coming"}>
                  <p data-part="line">{ctx.t("vxs.settings.usage.velocity")}</p>
                </Show>
                <Show when={renewalCard(status(), props.summary)}>
                  {(card) => (
                    <div data-part="renewal" role="group" aria-label={card().title}>
                      <h3>{card().title}</h3>
                      <dl>
                        <For each={card().rows}>
                          {(row) => (
                            <div>
                              <dt>{row.label}</dt>
                              <dd>{row.value}</dd>
                            </div>
                          )}
                        </For>
                      </dl>
                      <p>{card().note}</p>
                    </div>
                  )}
                </Show>
                <Show when={plan()}>
                  <div data-part="notify">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={settings.codium.alert80()}
                      aria-labelledby={`${id}-notify`}
                      aria-describedby={`${id}-notify-text`}
                      onClick={() => {
                        const next = !settings.codium.alert80()
                        settings.codium.setAlert80(next)
                        showVxsToast({
                          variant: "pill",
                          title: ctx.t(next ? "vxs.settings.usage.notify.on" : "vxs.settings.usage.notify.off"),
                        })
                      }}
                    >
                      <span data-part="box" aria-hidden="true">
                        <Show when={settings.codium.alert80()}>
                          <svg
                            width="10"
                            height="10"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="3"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          >
                            <path d="M5.5 12.5l4 4 9-9" />
                          </svg>
                        </Show>
                      </span>
                    </button>
                    <div>
                      <div id={`${id}-notify`} data-part="name">
                        {ctx.t("vxs.settings.usage.notify")}
                      </div>
                      <div id={`${id}-notify-text`} data-part="text">
                        {ctx.t("vxs.settings.usage.notify.text")}
                      </div>
                    </div>
                  </div>
                </Show>
              </>
            )}
          </Match>
        </Switch>
      </div>
    </SettingsSection>
  )
}

/** Cells of the outlined grid: a number over its name. */
function Metrics(props: { items: { value: string; label: string }[] }) {
  return (
    <dl data-part="metrics">
      <For each={props.items}>
        {(item) => (
          <div>
            <dt>{item.label}</dt>
            <dd>{item.value}</dd>
          </div>
        )}
      </For>
    </dl>
  )
}

// The counts are the active server's: on another machine they are not this computer's.
function useCountedText() {
  const ctx = useFrameContext()
  const server = useServer()
  return () =>
    ctx.t(
      server.current && !ServerConnection.local(server.current)
        ? "vxs.settings.usage.activity.server"
        : "vxs.settings.usage.activity.text",
    )
}

function Activity(props: { summary: DisplayUsageSummary }) {
  const ctx = useFrameContext()
  const counted = useCountedText()
  const language = useLanguage()
  const [view, setView] = createSignal<ActivityView>("daily")
  const codium = () => props.summary.codiumResponses ?? 0
  /** Own tokens as a number, or nothing when all the work was on Codium. */
  const own = (tokens: number) => (props.summary.lifetimeTokens > 0 || !codium() ? number.format(tokens) : undefined)
  const days = (count: number) =>
    count === 1 ? ctx.t("vxs.settings.usage.day") : ctx.t("vxs.settings.usage.days", { count: number.format(count) })
  const week = createMemo(() => usageStreakCalendar(props.summary))
  const weeks = createMemo(() => activityWeeks(props.summary, view()))
  const streakText = () => {
    if (props.summary.currentStreak === 0) return ctx.t("vxs.settings.usage.streak.start")
    return ctx.t(week().at(-1)?.active ? "vxs.settings.usage.streak.counted" : "vxs.settings.usage.streak.open", {
      longest: days(props.summary.longestStreak),
    })
  }
  /** The model the work was on: Codium, which is never named model by model, or the top own one. Both: no name. */
  const model = () => {
    if (codium()) return props.summary.lifetimeTokens > 0 ? undefined : "Codium"
    const top = props.summary.favoriteModels[0]
    return top ? modelLabel(top.modelID) : undefined
  }
  // Made once: the map asks for the names of a whole year, and a formatter for each took 46 ms of the click.
  const dates = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" })
  const weekdays = new Intl.DateTimeFormat(undefined, { weekday: "short" })
  const tip = (day: ActivityDay) => {
    const date = dates.format(day.time)
    const name = `${weekdays.format(day.time)}, ${date}`
    if (day.future) return name
    const chats =
      day.chats === 1
        ? ctx.t("vxs.settings.usage.map.chat")
        : ctx.t("vxs.settings.usage.map.chats", { count: day.chats.toLocaleString() })
    const when =
      view() === "weekly"
        ? ctx.t("vxs.settings.usage.map.week", { date })
        : view() === "cumulative"
          ? ctx.t("vxs.settings.usage.map.through", { date })
          : name
    if (!day.chats) return `${when} · ${chats}`
    return `${when} · ${chats} · ${usageTokens(day.tokens, day.codium, undefined, day.tokensUnknown)}`
  }
  return (
    <>
      <SettingsSection title="vxs.settings.usage.activity" description={counted()}>
        <div data-part="activity">
          <Metrics
            items={[
              {
                label: ctx.t("vxs.settings.usage.tokens"),
                value: CodiumUsage.withCodium(own(props.summary.lifetimeTokens), codium()),
              },
              { label: ctx.t("vxs.settings.usage.chats"), value: number.format(props.summary.completedChats) },
              { label: ctx.t("vxs.settings.usage.conversations"), value: number.format(props.summary.conversations) },
              { label: ctx.t("vxs.settings.usage.streak.current"), value: days(props.summary.currentStreak) },
              { label: ctx.t("vxs.settings.usage.streak.longest"), value: days(props.summary.longestStreak) },
              {
                label: ctx.t("vxs.settings.usage.cost"),
                value: formatSessionCost({
                  cost: props.summary.lifetimeCost,
                  unpricedSteps: props.summary.unpricedResponses,
                  codiumSteps: props.summary.codiumResponses,
                  format: (value) => money.format(value),
                  t: language.t,
                }),
              },
              { label: ctx.t("vxs.settings.usage.time"), value: runLength(props.summary.averageTaskMs) },
              {
                label: ctx.t("vxs.settings.usage.average"),
                value: CodiumUsage.withCodium(own(props.summary.averageTokensPerChat), codium()),
              },
            ]}
          />
          <Show when={props.summary.legacyCodium}>
            <SettingsNote>{ctx.t("vxs.settings.usage.activity.legacy")}</SettingsNote>
          </Show>
          <div data-part="streak">
            <div data-part="words">
              <div data-part="name">
                {props.summary.currentStreak > 0
                  ? ctx.t("vxs.settings.usage.streak", { count: props.summary.currentStreak })
                  : ctx.t("vxs.settings.usage.streak.none")}
              </div>
              <div data-part="text">{streakText()}</div>
            </div>
            <div
              data-part="week"
              role="img"
              aria-label={ctx.t("vxs.settings.usage.week", {
                days: week()
                  .map((day) =>
                    ctx.t(day.active ? "vxs.settings.usage.week.active" : "vxs.settings.usage.week.off", {
                      day: day.label,
                    }),
                  )
                  .join(", "),
              })}
            >
              <For each={week()}>
                {(day) => (
                  <div data-active={day.active ? "" : undefined} data-today={day.today ? "" : undefined}>
                    <span data-part="dot" aria-hidden="true" />
                    <span data-part="letter" aria-hidden="true">
                      {day.label.charAt(0)}
                    </span>
                  </div>
                )}
              </For>
            </div>
          </div>
          <div data-part="map-head">
            <h3>{ctx.t("vxs.settings.usage.map")}</h3>
            <span>
              {model()
                ? ctx.t("vxs.settings.usage.map.model", { model: model() ?? "" })
                : ctx.t("vxs.settings.usage.map.text")}
            </span>
          </div>
          {/* On a narrow page the map scrolls by itself; it starts at this week. */}
          <div
            ref={(map) => queueMicrotask(() => (map.scrollLeft = map.scrollWidth))}
            data-part="map"
            role="group"
            aria-label={ctx.t("vxs.settings.usage.map")}
            tabIndex={0}
          >
            <div
              data-part="grid"
              role="img"
              aria-label={ctx.t("vxs.settings.usage.map.label", { active: days(activeInMap(props.summary)) })}
            >
              <span />
              <div data-part="months" aria-hidden="true">
                <For each={weeks()}>{(item) => <span>{item.month}</span>}</For>
              </div>
              <div data-part="weekdays" aria-hidden="true">
                <For each={weeks()[0]!.days}>
                  {(day, index) => <span>{index() < 5 && index() % 2 === 0 ? weekdays.format(day.time) : ""}</span>}
                </For>
              </div>
              <div data-part="weeks">
                <For each={weeks()}>
                  {(item) => (
                    <div>
                      <For each={item.days}>
                        {(day) => (
                          <span
                            title={tip(day)}
                            data-date={day.date}
                            data-level={day.future ? undefined : day.level}
                            data-future={day.future ? "" : undefined}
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
            <span>{ctx.t("vxs.settings.usage.map.less")}</span>
            <For each={[0, 1, 2, 3, 4]}>{(level) => <i data-level={level} />}</For>
            <span>{ctx.t("vxs.settings.usage.map.more")}</span>
          </div>
          <Show when={props.summary.days.length === 0}>
            <SettingsNote>{ctx.t("vxs.settings.usage.map.none")}</SettingsNote>
          </Show>
        </div>
        <SettingsRow title={ctx.t("vxs.settings.usage.view")} description={ctx.t("vxs.settings.usage.view.text")}>
          <SettingsSegmented
            label={ctx.t("vxs.settings.usage.view")}
            value={view()}
            onChange={setView}
            options={[
              { value: "daily", label: ctx.t("vxs.settings.usage.view.daily") },
              { value: "weekly", label: ctx.t("vxs.settings.usage.view.weekly") },
              { value: "cumulative", label: ctx.t("vxs.settings.usage.view.cumulative") },
            ]}
          />
        </SettingsRow>
      </SettingsSection>
      <SettingsSection
        title="vxs.settings.usage.models"
        description={ctx.t("vxs.settings.usage.models.text", { count: number.format(props.summary.modelResponses) })}
        body="plain"
      >
        <Show
          when={props.summary.favoriteModels.length > 0 || codium() > 0}
          fallback={<SettingsNote>{ctx.t("vxs.settings.usage.models.none")}</SettingsNote>}
        >
          <SettingsCard label={ctx.t("vxs.settings.usage.models")}>
            <For each={props.summary.favoriteModels}>
              {(item) => (
                <SettingsCardRow
                  glyph={<VxsIcon name="models" size={14} />}
                  title={modelLabel(item.modelID)}
                  description={
                    props.summary.legacyCodium
                      ? item.providerID
                      : ctx.t("vxs.settings.usage.models.tokens", {
                          provider: item.providerID,
                          tokens: number.format(item.tokens),
                        })
                  }
                >
                  <Show when={!props.summary.legacyCodium}>
                    <span data-part="share">{item.percentage.toFixed(1)}%</span>
                  </Show>
                </SettingsCardRow>
              )}
            </For>
            <Show when={codium() > 0}>
              <SettingsCardRow
                glyph={<VxsIcon name="models" size={14} />}
                title={ctx.t("vxs.settings.usage.codium")}
                height={44}
              >
                <span data-part="share">Codium</span>
              </SettingsCardRow>
            </Show>
          </SettingsCard>
        </Show>
      </SettingsSection>
      <SettingsSection
        title="vxs.settings.usage.effort"
        description={ctx.t("vxs.settings.usage.effort.text")}
        body="plain"
      >
        <Show
          when={props.summary.effortLevels.length > 0}
          fallback={<SettingsNote>{ctx.t("vxs.settings.usage.effort.none")}</SettingsNote>}
        >
          <SettingsCard label={ctx.t("vxs.settings.usage.effort")}>
            <For each={props.summary.effortLevels}>
              {(effort) => (
                <SettingsCardRow
                  title={effort.label}
                  description={
                    effort.responses === 1
                      ? ctx.t("vxs.settings.usage.effort.response")
                      : ctx.t("vxs.settings.usage.effort.responses", { count: number.format(effort.responses) })
                  }
                >
                  <span data-part="share">{effort.percentage.toFixed(1)}%</span>
                </SettingsCardRow>
              )}
            </For>
          </SettingsCard>
        </Show>
      </SettingsSection>
      <Show when={helperUsage(props.summary.helpers).length > 0}>
        <SettingsSection
          title="vxs.settings.usage.helpers"
          description={ctx.t("vxs.settings.usage.helpers.text")}
          body="plain"
        >
          <SettingsCard label={ctx.t("vxs.settings.usage.helpers")}>
            <For each={helperUsage(props.summary.helpers)}>
              {(helper) => (
                <SettingsCardRow
                  title={helper.label}
                  description={ctx.t(
                    helper.sessions === 1 ? "vxs.settings.usage.helpers.run" : "vxs.settings.usage.helpers.runs",
                    {
                      count: helper.sessions,
                      tokens: usageTokens(
                        helper.tokens,
                        helper.codiumSteps,
                        (value) => number.format(value),
                        props.summary.legacyCodium,
                      ),
                    },
                  )}
                >
                  <span data-part="share">
                    {CodiumUsage.withCodium(
                      helper.cost > 0 || !helper.codiumSteps
                        ? (helper.cost > 0 && helper.cost < 0.01 ? smallMoney : money).format(helper.cost)
                        : undefined,
                      helper.codiumSteps,
                    )}
                  </span>
                </SettingsCardRow>
              )}
            </For>
          </SettingsCard>
        </SettingsSection>
      </Show>
      <SettingsSection
        title="vxs.settings.usage.own"
        description={ctx.t(codium() ? "vxs.settings.usage.own.codium" : "vxs.settings.usage.own.text")}
        body="plain"
      >
        <Metrics
          items={[
            { label: ctx.t("vxs.settings.usage.own.input"), value: own(props.summary.inputTokens) ?? "—" },
            { label: ctx.t("vxs.settings.usage.own.output"), value: own(props.summary.outputTokens) ?? "—" },
            { label: ctx.t("vxs.settings.usage.own.reasoning"), value: own(props.summary.reasoningTokens) ?? "—" },
            { label: ctx.t("vxs.settings.usage.own.cache"), value: own(props.summary.cachedTokens) ?? "—" },
            { label: ctx.t("vxs.settings.usage.own.peak"), value: own(props.summary.peakTokens) ?? "—" },
            { label: ctx.t("vxs.settings.usage.own.longest"), value: runLength(props.summary.longestTaskMs) },
            { label: ctx.t("vxs.settings.usage.own.active"), value: number.format(props.summary.activeDays) },
          ]}
        />
      </SettingsSection>
    </>
  )
}
