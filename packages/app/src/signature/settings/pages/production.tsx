// Settings › Production (U40A, the Settings-More board): incidents, releases, Ship Desk's cards, and the domains and
// URLs Vector checks. Every request, merge and rule comes from the hooks today's page uses (features/cloud/ops); this
// file draws them. Vector never merges by itself: a merge is asked twice and made with the person's own GitHub sign-in.
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsCard } from "@vectordevai/ui/signature/recipes/card"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { Tabs } from "@kobalte/core/tabs"
import { useLocation } from "@solidjs/router"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
  Suspense,
  type Accessor,
  type JSX,
  type Resource,
} from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { BeforeAfter } from "@/features/cloud/ops/before-after"
import {
  approveTarget,
  canFix,
  cardState,
  checksLine,
  domainStatusLine,
  healthLines,
  imagePairs,
  incidentDetail,
  incidentTitle,
  intervalLine,
  manualReason,
  monitorStatusLine,
  releaseLine,
  rollbackLabel,
  SNOOZE_HOURS,
  undoTarget,
  verdictLine,
  type OpsCard,
  type OpsDomain,
  type OpsIncident,
  type OpsMonitor,
} from "@/features/cloud/ops/ops-model"
import type { OpsMergeRequest } from "@/features/cloud/ops/ops-requests"
import {
  opsFailure,
  PHONE_ALERTS_URL,
  useCard,
  useCards,
  useChecks,
  useIncidents,
  useOps,
  useReleases,
  type OpsSection,
} from "@/features/cloud/ops/use-ops"
import { useFrameContext } from "../../frame/frame-context"
import { parsePlacePath } from "../../registry/places"
import { Keyed } from "../../sidebar/tree/keyed"
import { SettingsCard, SettingsCardRow, SettingsNote, SettingsPage, SettingsSection } from "../parts"
import { parseSettingsRest } from "../search-index"
import { keepFocus } from "./keep-focus"
import "./production.css"

type Ops = ReturnType<typeof useOps>

/** The tab each heading is on, for Search, which opens the page at a heading. */
const TAB_OF: Record<string, OpsSection> = {
  "vxs.settings.production.guard": "releases",
  "vxs.settings.production.ship": "cards",
  "vxs.settings.production.call": "checks",
  "vxs.settings.production.domains": "checks",
}

export default function ProductionPage() {
  const ctx = useFrameContext()
  return (
    <SettingsPage
      eyebrow={ctx.t("vxs.settings.remote.eyebrow")}
      title={ctx.t("vxs.settings.production.title")}
      subtitle={ctx.t("vxs.settings.production.subtitle")}
    >
      <div data-vxs-production="" ref={keepFocus}>
        {/* The plan is read inside this boundary, or the whole page would stay blank until it arrives. */}
        <Suspense fallback={<SettingsNote live>{ctx.t("vxs.settings.production.loading")}</SettingsNote>}>
          <Production />
        </Suspense>
      </div>
    </SettingsPage>
  )
}

function Production() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const location = useLocation()
  const ops = useOps()
  createEffect(() => {
    const title = ops.notice()
    if (title) showVxsToast({ variant: "line", title })
  })
  // Memos, so reading the plan again does not take the page back to the address's tab. The effect follows the heading
  // too: two headings can be on one tab, which the person may have left in between.
  const heading = createMemo(() => parseSettingsRest(parsePlacePath(location.pathname)?.rest ?? "").section)
  const wanted = createMemo(() => ops.sections().find((tab) => tab === TAB_OF[heading() ?? ""]))
  createEffect(() => {
    heading()
    const tab = wanted()
    if (tab) ops.pick(tab)
  })
  const problem = () => (
    <Show when={ops.problem()}>
      {(message) => (
        <p data-part="error" role="alert">
          {curly(message())}
        </p>
      )}
    </Show>
  )
  return (
    <Show when={ops.available()} fallback={<SettingsNote>{ctx.t("vxs.settings.production.desktop")}</SettingsNote>}>
      <Show when={ops.parts().length} fallback={<NoChecks ops={ops} />}>
        <Show when={ops.alerts()}>
          <SettingsNote
            kind="box"
            actions={
              <VxsButton size={24} onClick={() => platform.openLink(PHONE_ALERTS_URL)}>
                {ctx.t("vxs.settings.production.phone.open")}
              </VxsButton>
            }
          >
            {ctx.t("vxs.settings.production.phone")}
          </SettingsNote>
        </Show>
        <Show
          when={ops.sections().length > 1}
          fallback={
            <>
              {problem()}
              <Section ops={ops} name={ops.sections()[0]} />
            </>
          }
        >
          <Tabs
            value={ops.current()}
            onChange={(value) => {
              const next = ops.sections().find((section) => section === value)
              if (next && next !== ops.current()) ops.pick(next)
            }}
          >
            <Tabs.List data-part="tabs" aria-label={ctx.t("vxs.settings.production.title")}>
              <For each={ops.sections()}>
                {(section) => (
                  <Tabs.Trigger data-part="tab" value={section}>
                    {ctx.t(`vxs.settings.production.tab.${section}`)}
                  </Tabs.Trigger>
                )}
              </For>
            </Tabs.List>
            {problem()}
            <For each={ops.sections()}>
              {(section) => (
                <Tabs.Content data-part="panel" value={section}>
                  <Section ops={ops} name={section} />
                </Tabs.Content>
              )}
            </For>
          </Tabs>
        </Show>
      </Show>
    </Show>
  )
}

/** Why there is nothing to show: the plan could not be read, nobody is signed in, or the plan has no checks. */
function NoChecks(props: { ops: Ops }) {
  const ctx = useFrameContext()
  const why = () => {
    const plan = props.ops.plan.latest
    if (!plan || plan.error) return "unread"
    return plan.signedIn ? "not-in-plan" : "signed-out"
  }
  return (
    <SettingsNote
      live
      kind={why() === "unread" ? "box" : "text"}
      actions={
        why() === "unread" ? (
          <VxsButton size={24} onClick={() => void props.ops.refetchPlan()}>
            {ctx.t("vxs.settings.production.again")}
          </VxsButton>
        ) : undefined
      }
    >
      {ctx.t(`vxs.settings.production.${why()}`)}
    </SettingsNote>
  )
}

function Section(props: { ops: Ops; name: OpsSection }) {
  const sections: Record<OpsSection, () => JSX.Element> = {
    incidents: () => <Incidents ops={props.ops} />,
    releases: () => <Releases ops={props.ops} />,
    cards: () => <Cards ops={props.ops} />,
    checks: () => <Checks ops={props.ops} />,
  }
  return <>{sections[props.name]()}</>
}

// ── Shared pieces ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The shared model writes a straight apostrophe; this page's words have the printed one. */
const curly = (text: string) => text.replaceAll("'", "’")

/** A resource's value once it has one. Reading `latest` before that would take the page off the screen (Suspense). */
const loaded = <T,>(resource: Resource<T>) =>
  resource.state === "ready" || resource.state === "refreshing" ? resource.latest : undefined

/** What a list or card shows while it loads and when it cannot be read; then its value. */
function Read<T>(props: {
  from: Resource<T>
  retry: () => unknown
  children: (value: Accessor<NonNullable<T>>) => JSX.Element
}) {
  const ctx = useFrameContext()
  // Solid wraps what a request throws, and the refusal itself has the words.
  const failure = () => {
    const error: unknown = props.from.state === "errored" ? props.from.error : undefined
    return error instanceof Error ? (error.cause ?? error) : error
  }
  return (
    <Show
      when={!failure()}
      fallback={
        <div data-part="failed">
          <p data-part="error" role="alert">
            {curly(opsFailure(failure()))}
          </p>
          <VxsButton size={24} onClick={() => props.retry()}>
            {ctx.t("vxs.settings.production.again")}
          </VxsButton>
        </div>
      }
    >
      <Show
        when={loaded(props.from)}
        fallback={
          <p data-part="quiet" role="status">
            {ctx.t("vxs.settings.production.loading")}
          </p>
        }
      >
        {(value) => props.children(value)}
      </Show>
    </Show>
  )
}

/** For a button in a row that goes: the next row moves under the pointer, so the second click of a pair does nothing. */
const once = (run: () => void) => (event: MouseEvent) => {
  if (event.detail < 2) run()
}

/** One card's merge. A refusal is told on that card; when the card has been left, a message says which one it was. */
function useMerge(ops: Ops) {
  const ctx = useFrameContext()
  const [refusal, setRefusal] = createSignal<string>()
  const card = { left: false }
  onCleanup(() => (card.left = true))
  const merge = (target: OpsMergeRequest, after: () => unknown) => {
    setRefusal(undefined)
    void ops.merge(target, after, (message) => {
      if (!card.left) return void setRefusal(curly(message))
      showVxsToast({
        title: ctx.t("vxs.settings.production.unmerged", { repository: target.repository, number: target.number }),
        description: curly(message),
      })
    })
  }
  return { refusal, merge }
}

/** Under the card's buttons, so that they stay where they are. */
function Refusal(props: { text?: string }) {
  return (
    <Show when={props.text}>
      {(text) => (
        <p
          data-part="error"
          role="alert"
          ref={(element) => queueMicrotask(() => element.scrollIntoView({ block: "nearest" }))}
        >
          {text()}
        </p>
      )}
    </Show>
  )
}

/** Words with pieces of code in them; each piece's place in the sentence is a line break. */
function WithCode(props: { text: string; code: string[] }) {
  return (
    <For each={props.text.split("\n")}>
      {(words, index) => (
        <>
          <Show when={index() > 0}>
            <code>{props.code[index() - 1]}</code>
          </Show>
          {words}
        </>
      )}
    </For>
  )
}

function Warning(props: { children: JSX.Element }) {
  return (
    <p data-part="warning" role="note">
      <span data-part="diamond" aria-hidden="true" />
      <span>{props.children}</span>
    </p>
  )
}

function useAgo() {
  const ctx = useFrameContext()
  const [now, setNow] = createSignal(Date.now())
  const clock = setInterval(() => setNow(Date.now()), 30_000)
  onCleanup(() => clearInterval(clock))
  return (at: number) => {
    const minutes = Math.max(0, Math.round((now() - at) / 60_000))
    if (minutes < 1) return ctx.t("vxs.settings.production.ago.now")
    if (minutes < 60) return ctx.t("vxs.settings.production.ago.minutes", { count: minutes })
    const hours = Math.round(minutes / 60)
    if (hours < 24) return ctx.t("vxs.settings.production.ago.hours", { count: hours })
    if (hours < 48) return ctx.t("vxs.settings.production.ago.yesterday")
    return ctx.t("vxs.settings.production.ago.days", { count: Math.round(hours / 24) })
  }
}

/**
 * A merge with the person's own GitHub sign-in, asked twice. A double click never merges: Cancel takes the exact place
 * of the button that asked (`end`: at the right end), and the second click of a pair does nothing at all.
 */
function MergeButton(props: {
  label: string
  kind: "ghost" | "primary"
  end?: boolean
  busy: boolean
  asking: boolean
  onAsk: (asking: boolean) => void
  onMerge: () => void
}) {
  const ctx = useFrameContext()
  const place = { width: 0, back: false }
  const single = (run: () => void) =>
    once(() => {
      if (!props.busy) run()
    })
  const answer = (run?: () => void) => {
    place.back = true
    props.onAsk(false)
    run?.()
  }
  return (
    <span data-part="merge" data-end={props.end ? "" : undefined}>
      <Show
        when={props.asking}
        fallback={
          <VxsButton
            size={24}
            kind={props.kind}
            aria-disabled={props.busy || undefined}
            ref={(element: HTMLButtonElement) => {
              if (place.back) queueMicrotask(() => element.focus())
            }}
            onClick={(event: MouseEvent & { currentTarget: HTMLElement }) => {
              place.width = event.currentTarget.getBoundingClientRect().width
              single(() => props.onAsk(true))(event)
            }}
          >
            {props.label}
          </VxsButton>
        }
      >
        <span
          data-part="answers"
          role="group"
          aria-label={props.label}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.isComposing) return
            // Settings itself would close.
            event.preventDefault()
            answer()
          }}
        >
          <VxsButton
            size={24}
            kind="ghost"
            style={{ "min-width": `${place.width}px` }}
            ref={(element: HTMLButtonElement) => queueMicrotask(() => element.focus())}
            onClick={single(() => answer())}
          >
            {ctx.t("vxs.settings.production.cancel")}
          </VxsButton>
          <VxsButton
            size={24}
            kind="primary"
            aria-disabled={props.busy || undefined}
            onClick={single(() => answer(props.onMerge))}
          >
            {ctx.t("vxs.settings.production.merge")}
          </VxsButton>
        </span>
      </Show>
    </span>
  )
}

// ── Incidents ──────────────────────────────────────────────────────────────────────────────────────────────────────

function Incidents(props: { ops: Ops }) {
  const ctx = useFrameContext()
  const list = useIncidents(props.ops.call)
  return (
    <div data-part="incidents">
      <Read from={list.incidents} retry={list.refetch}>
        {() => (
          <Show
            when={list.sorted().length}
            fallback={<p data-part="quiet">{ctx.t("vxs.settings.production.incidents.none")}</p>}
          >
            <Keyed each={list.sorted()} by={(incident) => incident.id}>
              {(incident) => <Incident ops={props.ops} incident={incident()} refetch={list.refetch} />}
            </Keyed>
          </Show>
        )}
      </Read>
    </div>
  )
}

function Incident(props: { ops: Ops; incident: OpsIncident; refetch: () => unknown }) {
  const ctx = useFrameContext()
  const language = useLanguage()
  const platform = usePlatform()
  const ago = useAgo()
  const id = createUniqueId()
  const merging = useMerge(props.ops)
  const [asking, setAsking] = createSignal(false)
  const open = () => props.incident.state === "open"
  const revert = () => {
    const undo = props.incident.release?.undo
    return undo?.kind === "pull-request" ? undo : undefined
  }
  const manual = () => {
    const undo = props.incident.release?.undo
    return undo?.kind === "manual" ? undo : undefined
  }
  const commits = (release: NonNullable<OpsIncident["release"]>) => release.totalCommits ?? release.commits.length
  const until = (at: number) => {
    const today = new Date(at).toDateString() === new Date().toDateString()
    return new Date(at).toLocaleString(language.intl(), {
      ...(today ? {} : { month: "short", day: "numeric" }),
      hour: "numeric",
      minute: "2-digit",
    })
  }
  return (
    <VxsCard as="article" strong={open()} data-part="card" data-vxs-keep="" aria-labelledby={id}>
      <div data-part="card-head">
        <h3 id={id} tabIndex={-1}>
          {curly(incidentTitle(props.incident))}
        </h3>
        <span data-part="incident-state">
          <span data-part="dot" data-tone={open() ? "failed" : "ready"} aria-hidden="true" />
          {ctx.t(open() ? "vxs.settings.production.incident.open" : "vxs.settings.production.incident.resolved")}
        </span>
      </div>
      <p data-part="detail">
        {ctx.t("vxs.settings.production.incident.line", {
          detail: curly(incidentDetail(props.incident)),
          ago: ago(props.incident.openedAt),
        })}
      </p>
      <Show when={props.incident.release}>
        {(release) => (
          <>
            <Show when={release().commits.length}>
              <p data-part="line">
                {commits(release()) === 1
                  ? ctx.t("vxs.settings.production.incident.commit")
                  : ctx.t("vxs.settings.production.incident.commits", { count: commits(release()) })}
              </p>
              <ul data-part="commits">
                <For each={release().commits.slice(0, 8)}>
                  {(commit) => (
                    <li>
                      <code>{commit.sha.slice(0, 7)}</code> {commit.title}
                    </li>
                  )}
                </For>
              </ul>
            </Show>
            <Show when={release().migrations.length}>
              <Warning>
                <WithCode
                  text={ctx.t("vxs.settings.production.incident.migrations", { files: "\n" })}
                  code={[release().migrations.slice(0, 3).join(", ")]}
                />
              </Warning>
            </Show>
          </>
        )}
      </Show>
      <Show when={manual()}>{(undo) => <p data-part="line">{curly(manualReason(undo().reason))}</p>}</Show>
      <Show when={props.incident.fix}>
        {(fix) => <p data-part="line">{ctx.t("vxs.settings.production.fix.line", { ago: ago(fix().at) })}</p>}
      </Show>
      {/* Once it is over there is nothing left to do (Settings-More board). */}
      <Show when={open()}>
        <div data-part="actions">
          <Show when={revert()}>
            {(undo) => (
              <VxsButton size={24} onClick={() => platform.openLink(undo().url)}>
                {ctx.t("vxs.settings.production.incident.revert", { number: undo().number })}
              </VxsButton>
            )}
          </Show>
          <Show when={undoTarget(props.incident)}>
            {(target) => (
              <MergeButton
                label={ctx.t("vxs.settings.production.incident.undo")}
                kind="ghost"
                busy={props.ops.busy()}
                asking={asking()}
                onAsk={setAsking}
                onMerge={() => merging.merge(target(), props.refetch)}
              />
            )}
          </Show>
          <Show when={manual()?.openUrl}>
            {(url) => (
              <VxsButton size={24} onClick={() => platform.openLink(url())}>
                {ctx.t("vxs.settings.production.github")}
              </VxsButton>
            )}
          </Show>
          <Show when={manual()?.rollback}>
            {(rollback) => (
              <VxsButton size={24} onClick={() => platform.openLink(rollback().url)}>
                {rollbackLabel(rollback().host)}
              </VxsButton>
            )}
          </Show>
          <Show when={props.incident.fix?.url}>
            {(url) => (
              <VxsButton size={24} onClick={() => platform.openLink(url())}>
                {ctx.t("vxs.settings.production.fix.follow")}
              </VxsButton>
            )}
          </Show>
          <Show when={canFix(props.incident, props.ops.parts()) && !asking()}>
            <VxsButton
              size={24}
              kind="primary"
              aria-disabled={props.ops.busy() || undefined}
              onClick={() =>
                void props.ops.act(
                  { kind: "fix", id: props.incident.id },
                  ctx.t("vxs.settings.production.fix.done"),
                  props.refetch,
                )
              }
            >
              {ctx.t("vxs.settings.production.fix")}
            </VxsButton>
          </Show>
          <Show
            when={props.incident.snoozedUntil}
            fallback={
              <Show when={open()}>
                <span data-part="snooze">
                  <For each={SNOOZE_HOURS}>
                    {(hours) => (
                      <VxsButton
                        size={24}
                        kind="ghost"
                        aria-disabled={props.ops.busy() || undefined}
                        onClick={() =>
                          void props.ops.act(
                            { kind: "snooze", id: props.incident.id, hours },
                            ctx.t("vxs.settings.production.snooze.done", { hours }),
                            props.refetch,
                          )
                        }
                      >
                        {ctx.t("vxs.settings.production.snooze", { hours })}
                      </VxsButton>
                    )}
                  </For>
                </span>
              </Show>
            }
          >
            {(at) => (
              <span data-part="snooze">
                <span data-part="until">{ctx.t("vxs.settings.production.snooze.until", { time: until(at()) })}</span>
                <VxsButton
                  size={24}
                  kind="ghost"
                  aria-disabled={props.ops.busy() || undefined}
                  onClick={() =>
                    void props.ops.act(
                      { kind: "unsnooze", id: props.incident.id },
                      ctx.t("vxs.settings.production.snooze.ended"),
                      props.refetch,
                    )
                  }
                >
                  {ctx.t("vxs.settings.production.snooze.end")}
                </VxsButton>
              </span>
            )}
          </Show>
        </div>
      </Show>
      <Refusal text={merging.refusal()} />
    </VxsCard>
  )
}

// ── Releases ───────────────────────────────────────────────────────────────────────────────────────────────────────

const RELEASE_TONES: Record<string, string> = {
  pending: "running",
  watching: "running",
  passed: "ready",
  regressed: "failed",
}

function Releases(props: { ops: Ops }) {
  const ctx = useFrameContext()
  const ago = useAgo()
  const [releases, { refetch }] = useReleases(props.ops.call)
  return (
    <SettingsSection title="vxs.settings.production.guard" description={ctx.t("vxs.settings.production.guard.text")}>
      <Read from={releases} retry={refetch}>
        {(list) => (
          <Show when={list().length} fallback={<p data-part="quiet">{ctx.t("vxs.settings.production.guard.none")}</p>}>
            <ul data-part="releases" aria-label={ctx.t("vxs.settings.production.tab.releases")}>
              <For each={list()}>
                {(release) => (
                  <li>
                    <span data-part="dot" data-tone={RELEASE_TONES[release.state]} aria-hidden="true" />
                    <span data-part="release">{curly(releaseLine(release))}</span>
                    <span data-part="ago">{ago(release.at)}</span>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        )}
      </Read>
    </SettingsSection>
  )
}

// ── Ship Desk ──────────────────────────────────────────────────────────────────────────────────────────────────────

function Cards(props: { ops: Ops }) {
  const ctx = useFrameContext()
  const [cards, { refetch }] = useCards(props.ops.call)
  // Nothing picked yet: a single card is open at once, as on the board. "" is the list.
  const [picked, setPicked] = createSignal<string>()
  const last: { id?: string } = {}
  const back = (id: string) => {
    last.id = id
    setPicked("")
  }
  return (
    <SettingsSection title="vxs.settings.production.ship" description={ctx.t("vxs.settings.production.ship.text")}>
      <div data-part="ship">
        <Read from={cards} retry={refetch}>
          {(answer) => (
            <Show when={!answer().hidden} fallback={<Warning>{ctx.t("vxs.settings.production.ship.hidden")}</Warning>}>
              <Show
                when={picked() ?? (answer().cards.length === 1 ? answer().cards[0].id : "")}
                keyed
                fallback={
                  <Show
                    when={answer().cards.length}
                    fallback={<p data-part="quiet">{ctx.t("vxs.settings.production.ship.none")}</p>}
                  >
                    <ul data-part="cards" aria-label={ctx.t("vxs.settings.production.ship")}>
                      <Keyed each={answer().cards} by={(card) => card.id}>
                        {(card) => (
                          <li>
                            <VxsCard
                              as="button"
                              interactive
                              data-part="card"
                              ref={(element: HTMLElement) => {
                                if (card().id === last.id) setTimeout(() => element.focus())
                              }}
                              onClick={() => setPicked(card().id)}
                            >
                              <span data-part="card-head">
                                <span data-part="name">
                                  {card().repository} #{card().number}
                                </span>
                                <span data-part="card-state">{cardState(card())}</span>
                              </span>
                              <span data-part="detail">
                                {ctx.t("vxs.settings.production.ship.line", {
                                  title: card().title ?? ctx.t("vxs.settings.production.ship.untitled"),
                                  checks: checksLine(card()),
                                })}
                              </span>
                            </VxsCard>
                          </li>
                        )}
                      </Keyed>
                    </ul>
                  </Show>
                }
              >
                {(id) => (
                  <Card
                    ops={props.ops}
                    id={id}
                    focus={picked() !== undefined}
                    onBack={() => back(id)}
                    onMerged={() => {
                      // The answer can come after another card was opened, which stays.
                      if ((picked() ?? id) === id) back(id)
                      void refetch()
                    }}
                  />
                )}
              </Show>
            </Show>
          )}
        </Read>
      </div>
    </SettingsSection>
  )
}

function Card(props: { ops: Ops; id: string; focus: boolean; onBack: () => void; onMerged: () => void }) {
  const ctx = useFrameContext()
  const answer = useCard(props.ops.call, () => props.id)
  const back = () => (
    <VxsButton size={24} kind="ghost" data-part="back" onClick={() => props.onBack()}>
      {ctx.t("vxs.settings.production.ship.all")}
    </VxsButton>
  )
  // The card has its own way back; without one the list must stay in reach.
  return (
    <>
      <Show when={!loaded(answer.card)}>{back()}</Show>
      <Show
        when={answer.card.state !== "ready" || loaded(answer.card)}
        fallback={<p data-part="quiet">{ctx.t("vxs.settings.production.ship.gone")}</p>}
      >
        <Read from={answer.card} retry={answer.refetch}>
          {(card) => (
            <OpenCard
              ops={props.ops}
              card={card()}
              shots={loaded(answer.shots)}
              focus={props.focus}
              onMerged={props.onMerged}
            >
              {back()}
            </OpenCard>
          )}
        </Read>
      </Show>
    </>
  )
}

function OpenCard(props: {
  ops: Ops
  card: OpsCard
  shots?: Map<number, string>
  focus: boolean
  onMerged: () => void
  children: JSX.Element
}) {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const id = createUniqueId()
  const merging = useMerge(props.ops)
  let actions!: HTMLDivElement
  const room = { height: 0 }
  const [asking, setAsking] = createSignal(false)
  return (
    <VxsCard as="article" strong data-part="card" data-vxs-keep="" aria-labelledby={id}>
      <div data-part="card-head">
        <h3
          id={id}
          tabIndex={-1}
          ref={(element) => {
            if (props.focus) setTimeout(() => element.focus())
          }}
        >
          {props.card.repository} #{props.card.number}
          <Show when={props.card.title}>{(title) => <> · {title()}</>}</Show>
        </h3>
        <span data-part="card-state">{cardState(props.card)}</span>
      </div>
      <p data-part="checks">
        {checksLine(props.card)} {verdictLine(props.card)}
      </p>
      <Show when={props.card.checks?.items.length}>
        <ul data-part="check-list" aria-label={ctx.t("vxs.settings.production.ship.checks")}>
          <For each={props.card.checks?.items}>
            {(check) => (
              <li>
                {check.name}: <span>{check.conclusion ?? check.status}</span>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={props.card.imagesOutdated}>
        <p data-part="line">{ctx.t("vxs.settings.production.ship.outdated")}</p>
      </Show>
      <For each={imagePairs(props.card)}>
        {(pair) => (
          <BeforeAfter
            base="vxs-ops-compare"
            route={pair.route}
            before={pair.before ? props.shots?.get(pair.before.n) : undefined}
            after={pair.after ? props.shots?.get(pair.after.n) : undefined}
          />
        )}
      </For>
      <p data-part="note">{ctx.t("vxs.settings.production.ship.note")}</p>
      <p data-part="note">
        {ctx.t("vxs.settings.production.ship.kept", { date: ModelPlanStatus.formatDate(props.card.expiresAt) })}
      </p>
      <div
        ref={actions}
        data-part="actions"
        data-end=""
        style={{ "min-height": asking() ? `${room.height}px` : undefined }}
      >
        {props.children}
        {/* The question needs their room: on a second line its buttons would leave the place that was pressed. */}
        <Show when={!asking()}>
          <VxsButton size={24} kind="ghost" onClick={() => platform.openLink(props.card.approve.url)}>
            {ctx.t("vxs.settings.production.github")}
          </VxsButton>
          <Show when={props.card.run}>
            {(url) => (
              <VxsButton size={24} kind="ghost" onClick={() => platform.openLink(url())}>
                {ctx.t("vxs.settings.production.ship.run")}
              </VxsButton>
            )}
          </Show>
        </Show>
        <Show when={approveTarget(props.card)}>
          {(target) => (
            <MergeButton
              end
              label={ctx.t("vxs.settings.production.ship.approve")}
              kind="primary"
              busy={props.ops.busy()}
              asking={asking()}
              onAsk={(value) => {
                // Without them the row can be a line shorter: it keeps its height, or Cancel would move up.
                if (value) room.height = actions.offsetHeight
                setAsking(value)
              }}
              onMerge={() => merging.merge(target(), props.onMerged)}
            />
          )}
        </Show>
      </div>
      <Refusal text={merging.refusal()} />
    </VxsCard>
  )
}

// ── Domains and URLs ───────────────────────────────────────────────────────────────────────────────────────────────

function Checks(props: { ops: Ops }) {
  const checks = useChecks(props.ops.call, () => props.ops.shown().monitors)
  return (
    <>
      <Show when={props.ops.shown().monitors}>
        <Urls ops={props.ops} checks={checks} />
      </Show>
      <Domains ops={props.ops} checks={checks} />
    </>
  )
}

type Checked = { ops: Ops; checks: ReturnType<typeof useChecks> }

function Urls(props: Checked) {
  const ctx = useFrameContext()
  return (
    <SettingsSection title="vxs.settings.production.call" description={ctx.t("vxs.settings.production.call.text")}>
      <Add
        label={ctx.t("vxs.settings.production.call.field")}
        placeholder="https://example.com/health"
        button={ctx.t("vxs.settings.production.call.add")}
        busy={props.ops.busy()}
        onAdd={(url, done) =>
          void props.ops.act({ kind: "add-monitor", url }, ctx.t("vxs.settings.production.call.added"), () => {
            done()
            props.checks.refresh()
          })
        }
      />
      <Read from={props.checks.monitors} retry={props.checks.refresh}>
        {(answer) => (
          <>
            <Show
              when={answer().monitors.length}
              fallback={<p data-part="quiet">{ctx.t("vxs.settings.production.call.none")}</p>}
            >
              <SettingsCard label={ctx.t("vxs.settings.production.call.list")}>
                <Keyed each={answer().monitors} by={(monitor) => monitor.id}>
                  {(monitor) => (
                    <SettingsCardRow
                      height={44}
                      title={
                        <span data-part="address" title={monitor().url}>
                          {monitor().url}
                        </span>
                      }
                    >
                      <State tone={monitorTone(monitor())} text={curly(monitorStatusLine(monitor()))} />
                      <VxsButton
                        size={24}
                        kind="ghost"
                        aria-label={ctx.t("vxs.settings.production.remove.named", { name: monitor().url })}
                        aria-disabled={props.ops.busy() || undefined}
                        onClick={once(
                          () =>
                            void props.ops.act(
                              { kind: "remove-monitor", id: monitor().id },
                              ctx.t("vxs.settings.production.call.removed"),
                              props.checks.refresh,
                            ),
                        )}
                      >
                        {ctx.t("vxs.settings.production.remove")}
                      </VxsButton>
                    </SettingsCardRow>
                  )}
                </Keyed>
              </SettingsCard>
            </Show>
            <Show when={answer().limits}>
              {(limits) => (
                <SettingsNote>
                  {ctx.t("vxs.settings.production.call.limit", {
                    count: limits().urls,
                    interval: intervalLine(limits().intervalSec),
                  })}
                </SettingsNote>
              )}
            </Show>
          </>
        )}
      </Read>
    </SettingsSection>
  )
}

function Domains(props: Checked) {
  const ctx = useFrameContext()
  return (
    <SettingsSection
      title="vxs.settings.production.domains"
      description={ctx.t("vxs.settings.production.domains.text")}
    >
      <Add
        label={ctx.t("vxs.settings.production.domains.field")}
        placeholder="example.com"
        button={ctx.t("vxs.settings.production.domains.add")}
        busy={props.ops.busy()}
        onAdd={(domain, done) =>
          void props.ops.act({ kind: "add-domain", domain }, ctx.t("vxs.settings.production.domains.added"), () => {
            done()
            props.checks.refresh()
          })
        }
      />
      <Read from={props.checks.domains} retry={props.checks.refresh}>
        {(answer) => (
          <>
            <Show
              when={answer().domains.length}
              fallback={<p data-part="quiet">{ctx.t("vxs.settings.production.domains.none")}</p>}
            >
              <SettingsCard label={ctx.t("vxs.settings.production.domains")}>
                <Keyed each={answer().domains} by={(domain) => domain.domain}>
                  {(domain) => <DomainRow ops={props.ops} checks={props.checks} domain={domain()} />}
                </Keyed>
              </SettingsCard>
            </Show>
            <Show when={answer().limit !== undefined}>
              <SettingsNote>
                {ctx.t("vxs.settings.production.domains.limit", { count: answer().limit ?? 0 })}
              </SettingsNote>
            </Show>
          </>
        )}
      </Read>
    </SettingsSection>
  )
}

function DomainRow(props: Checked & { domain: OpsDomain }) {
  const ctx = useFrameContext()
  const waiting = () => props.domain.status !== "verified"
  return (
    <SettingsCardRow
      height={52}
      title={
        <span data-part="domain">
          <span data-part="address">{props.domain.domain}</span>
          <State
            tone={waiting() || props.domain.overLimit ? "needs" : "ready"}
            text={curly(domainStatusLine(props.domain))}
          />
        </span>
      }
      description={
        <>
          <For each={healthLines(props.domain.health, Date.now(), ModelPlanStatus.formatDate)}>
            {(line) => (
              <Show when={line.warn} fallback={<p>{line.text}</p>}>
                <Warning>{line.text}</Warning>
              </Show>
            )}
          </For>
          <Show when={waiting() && props.domain.record}>
            {(record) => (
              <>
                <p>{ctx.t("vxs.settings.production.domains.record", { name: record().txt.name })}</p>
                <p>
                  <WithCode
                    text={ctx.t("vxs.settings.production.domains.value", { value: "\n", url: "\n" })}
                    code={[record().txt.value, record().file.url]}
                  />
                </p>
              </>
            )}
          </Show>
        </>
      }
    >
      <Show when={waiting()}>
        <VxsButton
          size={24}
          kind="ghost"
          aria-label={ctx.t("vxs.settings.production.domains.check.named", { name: props.domain.domain })}
          aria-disabled={props.ops.busy() || undefined}
          onClick={() =>
            void props.ops.act(
              { kind: "verify-domain", domain: props.domain.domain },
              ctx.t("vxs.settings.production.domains.checked", { name: props.domain.domain }),
              props.checks.refresh,
            )
          }
        >
          {ctx.t("vxs.settings.production.domains.check")}
        </VxsButton>
      </Show>
      <VxsButton
        size={24}
        kind="ghost"
        aria-label={ctx.t("vxs.settings.production.remove.named", { name: props.domain.domain })}
        aria-disabled={props.ops.busy() || undefined}
        onClick={once(
          () =>
            void props.ops.act(
              { kind: "remove-domain", domain: props.domain.domain },
              ctx.t("vxs.settings.production.domains.removed", { name: props.domain.domain }),
              props.checks.refresh,
            ),
        )}
      >
        {ctx.t("vxs.settings.production.remove")}
      </VxsButton>
    </SettingsCardRow>
  )
}

/** The server says a URL's check is set up, not that the site is fine, so a set up check has no green dot. */
const monitorTone = (monitor: OpsMonitor) =>
  monitor.domainVerified && monitor.checked && monitor.resolverFailedAt === undefined ? undefined : "needs"

function State(props: { tone?: "ready" | "needs"; text: string }) {
  return (
    <span data-part="state">
      <span data-part="dot" data-tone={props.tone} aria-hidden="true" />
      {props.text}
    </span>
  )
}

/** A field and its button. What is typed leaves the field only once Vector has taken it. */
function Add(props: {
  label: string
  placeholder: string
  button: string
  busy: boolean
  onAdd: (value: string, done: () => void) => void
}) {
  const [value, setValue] = createSignal("")
  let field: HTMLInputElement | undefined
  return (
    <form
      data-part="add"
      onSubmit={(event) => {
        event.preventDefault()
        const sent = value()
        const form = event.currentTarget
        if (!sent.trim()) return
        // The answer can come while the person types the next one, here or elsewhere.
        props.onAdd(sent, () => {
          if (value() === sent) setValue("")
          const focused = document.activeElement
          if (!focused || focused === document.body || form.contains(focused)) field?.focus()
        })
      }}
    >
      <VxsTextField
        ref={(element) => (field = element)}
        aria-label={props.label}
        placeholder={props.placeholder}
        autocomplete="off"
        spellcheck={false}
        value={value()}
        onInput={(event) => setValue(event.currentTarget.value)}
      />
      <VxsButton type="submit" disabled={!value().trim()} aria-disabled={props.busy || undefined}>
        {props.button}
      </VxsButton>
    </form>
  )
}
