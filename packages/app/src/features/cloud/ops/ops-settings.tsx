import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { createSignal, For, Show, type JSX } from "solid-js"
import { usePlatform } from "@/context/platform"
import { oneClick } from "@/utils/one-press"
import { Page } from "@/components/settings-v2/parts/page"
import { BeforeAfter } from "./before-after"
import {
  ago,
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
  PART_LINES,
  releaseLine,
  rollbackLabel,
  SNOOZE_HOURS,
  undoTarget,
  verdictLine,
  type OpsIncident,
  type OpsPerk,
} from "./ops-model"
import type { OpsMergeRequest, OpsRequest } from "./ops-requests"
import {
  opsFailure,
  PHONE_ALERTS_URL,
  useCard,
  useCards,
  useChecks,
  useIncidents,
  useOps,
  useReleases,
  type OpsAct,
  type OpsCall,
  type OpsMerge,
  type OpsSection,
} from "./use-ops"
import "./ops.css"

// Settings → Production (WP A50): the desktop's production-check screens. Incidents with snooze, "Fix it" and Undo;
// the releases Release Guard watched; Ship Desk's cards with their checks, the judge's verdict and a before and after
// slider; the domains and URLs On Call checks. The main process holds the account token and asks vectordev.ai, which
// decides each action from the plan (S1). Undo and Approve open the pull request in GitHub or merge it here with the
// person's own GitHub sign-in: Vector's server never merges (S9). Each part shows only when listed (H1).

const LABELS: Record<OpsSection, string> = {
  incidents: "Incidents",
  releases: "Releases",
  cards: "Ship Desk",
  checks: "Domains and URLs",
}
export function SettingsProduction() {
  const platform = usePlatform()
  const ops = useOps()

  return (
    <div class="settings-v2-content-root">
      <Page
        eyebrow="Vector Codium"
        title="Production"
        description="Checks on your production sites and releases, run by Vector. Vector's agent is on call, not a person."
      >
        <div class="settings-ops" data-component="settings-production">
          <Show
            when={ops.available()}
            fallback={<p class="settings-ops-muted">Production checks open in the Vector desktop app.</p>}
          >
            <ul class="settings-ops-parts">
              <For each={ops.parts()}>{(part) => <li>{PART_LINES[part]}</li>}</For>
            </ul>
            <Show when={ops.alerts()}>
              <div class="settings-ops-note" role="note">
                <span>On Call and Ship Desk alert your phone. Turn alerts on in the phone app.</span>
                <ButtonV2 variant="outline" onClick={() => platform.openLink(PHONE_ALERTS_URL)}>
                  Open the phone app
                </ButtonV2>
              </div>
            </Show>
            <Show when={ops.sections().length > 1}>
              <div class="settings-ops-tabs" role="tablist" aria-label="Production">
                <For each={ops.sections()}>
                  {(item) => (
                    <button
                      type="button"
                      role="tab"
                      class="settings-ops-tab"
                      aria-selected={ops.current() === item}
                      onClick={() => ops.pick(item)}
                    >
                      {LABELS[item]}
                    </button>
                  )}
                </For>
              </div>
            </Show>
            <Show when={ops.problem()}>
              {(message) => (
                <p role="alert" class="settings-ops-error">
                  {message()}
                </p>
              )}
            </Show>
            <Show when={ops.notice()}>
              {(message) => (
                <p role="status" class="settings-ops-muted">
                  {message()}
                </p>
              )}
            </Show>
            <Show when={ops.current() === "incidents"}>
              <Incidents call={ops.call} act={ops.act} merge={ops.merge} busy={ops.busy()} parts={ops.parts()} />
            </Show>
            <Show when={ops.current() === "releases"}>
              <Releases call={ops.call} />
            </Show>
            <Show when={ops.current() === "cards"}>
              <Cards call={ops.call} merge={ops.merge} busy={ops.busy()} />
            </Show>
            <Show when={ops.current() === "checks"}>
              <Checks call={ops.call} act={ops.act} busy={ops.busy()} showMonitors={ops.shown().monitors} />
            </Show>
          </Show>
        </div>
      </Page>
    </div>
  )
}

function Loading(props: { when: unknown; error: unknown; label: string; children: JSX.Element }) {
  return (
    <Show when={!props.error} fallback={<p class="settings-ops-error">{opsFailure(props.error)}</p>}>
      <Show when={props.when} fallback={<p class="settings-ops-muted">Loading {props.label}…</p>}>
        {props.children}
      </Show>
    </Show>
  )
}

/** A merge with the person's own GitHub sign-in, asked twice so it never happens on one stray click. */
export function MergeButton(props: { label: string; busy: boolean; onMerge: () => void }) {
  const [sure, setSure] = createSignal(false)
  return (
    <Show
      when={sure()}
      fallback={
        <ButtonV2 variant="outline" disabled={props.busy} onClick={() => setSure(true)}>
          {props.label}
        </ButtonV2>
      }
    >
      <ButtonV2
        variant="contrast"
        disabled={props.busy}
        onClick={oneClick(() => {
          setSure(false)
          props.onMerge()
        })}
      >
        Merge with my GitHub sign-in
      </ButtonV2>
      <ButtonV2 variant="outline" disabled={props.busy} onClick={() => setSure(false)}>
        Cancel
      </ButtonV2>
    </Show>
  )
}

function Incidents(props: { call: OpsCall; act: OpsAct; merge: OpsMerge; busy: boolean; parts: OpsPerk[] }) {
  const { incidents, sorted, refetch } = useIncidents(props.call)
  return (
    <div class="settings-ops-section">
      <Loading when={incidents.latest} error={incidents.error} label="incidents">
        <Show when={sorted().length} fallback={<p class="settings-ops-muted">Nothing needs you right now.</p>}>
          <For each={sorted()}>
            {(incident) => (
              <IncidentCard
                incident={incident}
                busy={props.busy}
                fixable={canFix(incident, props.parts)}
                act={(request, message) => void props.act(request, message, () => void refetch())}
                merge={(target) => void props.merge(target, () => void refetch())}
              />
            )}
          </For>
        </Show>
      </Loading>
    </div>
  )
}

function IncidentCard(props: {
  incident: OpsIncident
  busy: boolean
  fixable: boolean
  act: (request: OpsRequest, message: string) => void
  merge: (target: OpsMergeRequest) => void
}) {
  const platform = usePlatform()
  const now = Date.now()
  const release = () => props.incident.release
  const pullRequest = () => {
    const undo = release()?.undo
    return undo?.kind === "pull-request" ? undo : undefined
  }
  const manual = () => {
    const undo = release()?.undo
    return undo?.kind === "manual" ? undo : undefined
  }
  return (
    <article class="settings-ops-card" data-state={props.incident.state}>
      <div class="settings-ops-card-head">
        <h3>{incidentTitle(props.incident)}</h3>
        <span class="settings-ops-badge" data-open={props.incident.state === "open" ? "" : undefined}>
          {props.incident.state === "open" ? "Open" : "Resolved"}
        </span>
      </div>
      <p class="settings-ops-muted">
        {incidentDetail(props.incident)} · {ago(props.incident.openedAt, now)}
      </p>
      <Show when={release()}>
        {(details) => (
          <>
            <Show when={details().commits.length}>
              <p class="settings-ops-muted">
                Undoes {details().totalCommits ?? details().commits.length}{" "}
                {(details().totalCommits ?? details().commits.length) === 1 ? "commit" : "commits"}:
              </p>
              <ul class="settings-ops-commits">
                <For each={details().commits.slice(0, 8)}>
                  {(commit) => (
                    <li>
                      <code>{commit.sha.slice(0, 7)}</code> {commit.title}
                    </li>
                  )}
                </For>
              </ul>
            </Show>
            <Show when={details().migrations.length}>
              <p class="settings-ops-warning">
                It touches database migrations ({details().migrations.slice(0, 3).join(", ")}). Check what undoing them
                does to your data before you merge.
              </p>
            </Show>
            <Show when={manual()}>{(undo) => <p class="settings-ops-muted">{manualReason(undo().reason)}</p>}</Show>
          </>
        )}
      </Show>
      <Show when={props.incident.fix}>
        {(fix) => (
          <p class="settings-ops-muted">
            A fix run started {ago(fix().at, now)}. It opens a pull request for you to merge.
          </p>
        )}
      </Show>
      <div class="settings-ops-actions">
        <Show when={pullRequest()}>
          {(undo) => (
            <>
              <ButtonV2 variant="outline" onClick={() => platform.openLink(undo().url)}>
                Open revert pull request #{undo().number}
              </ButtonV2>
              <Show when={undoTarget(props.incident)}>
                {(target) => <MergeButton label="Undo here" busy={props.busy} onMerge={() => props.merge(target())} />}
              </Show>
            </>
          )}
        </Show>
        <Show when={manual()}>
          {(undo) => (
            <>
              <Show when={undo().openUrl}>
                {(url) => (
                  <ButtonV2 variant="outline" onClick={() => platform.openLink(url())}>
                    Open in GitHub
                  </ButtonV2>
                )}
              </Show>
              <Show when={undo().rollback}>
                {(rollback) => (
                  <ButtonV2 variant="outline" onClick={() => platform.openLink(rollback().url)}>
                    {rollbackLabel(rollback().host)}
                  </ButtonV2>
                )}
              </Show>
            </>
          )}
        </Show>
        <Show when={props.incident.fix?.url}>
          {(url) => (
            <ButtonV2 variant="outline" onClick={() => platform.openLink(url())}>
              Follow the fix run
            </ButtonV2>
          )}
        </Show>
        <Show when={props.fixable}>
          <ButtonV2
            variant="contrast"
            disabled={props.busy}
            onClick={() =>
              props.act(
                { kind: "fix", id: props.incident.id },
                "A fix run started in your repository. It opens a pull request for you to merge.",
              )
            }
          >
            Fix it
          </ButtonV2>
        </Show>
        <Show
          when={props.incident.snoozedUntil}
          fallback={
            <Show when={props.incident.state === "open"}>
              <For each={SNOOZE_HOURS}>
                {(hours) => (
                  <ButtonV2
                    variant="outline"
                    disabled={props.busy}
                    onClick={() =>
                      props.act(
                        { kind: "snooze", id: props.incident.id, hours },
                        `Snoozed for ${hours} h: no alerts until then.`,
                      )
                    }
                  >
                    Snooze {hours} h
                  </ButtonV2>
                )}
              </For>
            </Show>
          }
        >
          {(until) => (
            <>
              <span class="settings-ops-muted">Snoozed until {ModelPlanStatus.formatDate(until())}</span>
              <ButtonV2
                variant="outline"
                disabled={props.busy}
                onClick={() => props.act({ kind: "unsnooze", id: props.incident.id }, "Alerts are back on.")}
              >
                End snooze
              </ButtonV2>
            </>
          )}
        </Show>
      </div>
    </article>
  )
}

function Releases(props: { call: OpsCall }) {
  const [releases] = useReleases(props.call)
  return (
    <div class="settings-ops-section">
      <Loading when={releases.latest} error={releases.error} label="releases">
        <Show
          when={releases.latest!.length}
          fallback={<p class="settings-ops-muted">No production release watched yet.</p>}
        >
          <ul class="settings-ops-list">
            <For each={releases.latest}>
              {(release) => (
                <li>
                  {releaseLine(release)} <span class="settings-ops-muted">· {ago(release.at, Date.now())}</span>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Loading>
    </div>
  )
}

function Cards(props: { call: OpsCall; merge: OpsMerge; busy: boolean }) {
  const [cards, { refetch }] = useCards(props.call)
  const [open, setOpen] = createSignal<string>()
  return (
    <div class="settings-ops-section">
      <Loading when={cards.latest} error={cards.error} label="cards">
        <Show
          when={!cards.latest!.hidden}
          fallback={
            <p class="settings-ops-warning">Ship Desk is on hold for this account while a payment is reviewed.</p>
          }
        >
          <Show
            when={open()}
            fallback={
              <Show
                when={cards.latest!.cards.length}
                fallback={<p class="settings-ops-muted">No cards yet. Pull requests from Codium runs show up here.</p>}
              >
                <For each={cards.latest!.cards}>
                  {(card) => (
                    <button
                      type="button"
                      class="settings-ops-card settings-ops-card--button"
                      onClick={() => setOpen(card.id)}
                    >
                      <span class="settings-ops-card-head">
                        <strong>
                          {card.repository} #{card.number}
                        </strong>
                        <span class="settings-ops-badge">{cardState(card)}</span>
                      </span>
                      <span class="settings-ops-muted">
                        {card.title ?? "Pull request"} · {checksLine(card)}
                      </span>
                    </button>
                  )}
                </For>
              </Show>
            }
          >
            {(id) => (
              <CardView
                call={props.call}
                id={id()}
                busy={props.busy}
                onBack={() => setOpen(undefined)}
                merge={(target) => {
                  const merged = id()
                  void props.merge(target, () => {
                    // The answer can come after another card was opened, which stays.
                    if (open() === merged) setOpen(undefined)
                    void refetch()
                  })
                }}
              />
            )}
          </Show>
        </Show>
      </Loading>
    </div>
  )
}

function CardView(props: {
  call: OpsCall
  id: string
  busy: boolean
  onBack: () => void
  merge: (target: OpsMergeRequest) => void
}) {
  const platform = usePlatform()
  const { card, shots } = useCard(props.call, () => props.id)
  return (
    <div class="settings-ops-detail">
      <ButtonV2 variant="outline" onClick={props.onBack}>
        All cards
      </ButtonV2>
      <Loading when={card.latest} error={card.error} label="the card">
        <Show when={card.latest}>
          {(current) => (
            <article class="settings-ops-card">
              <div class="settings-ops-card-head">
                <h3>
                  {current().repository} #{current().number}
                </h3>
                <span class="settings-ops-badge">{cardState(current())}</span>
              </div>
              <Show when={current().title}>{(title) => <p>{title()}</p>}</Show>
              <p class="settings-ops-muted">
                {checksLine(current())} {verdictLine(current())} Kept until{" "}
                {ModelPlanStatus.formatDate(current().expiresAt)}.
              </p>
              <Show when={current().checks?.items.length}>
                <ul class="settings-ops-list">
                  <For each={current().checks!.items}>
                    {(check) => (
                      <li>
                        {check.name}: <span class="settings-ops-muted">{check.conclusion ?? check.status}</span>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
              <Show when={current().imagesOutdated}>
                <p class="settings-ops-muted">These screenshots are of an earlier commit of this pull request.</p>
              </Show>
              <div class="settings-ops-shots">
                <For each={imagePairs(current())}>
                  {(pair) => (
                    <BeforeAfter
                      base="settings-ops-compare"
                      route={pair.route}
                      before={pair.before ? shots.latest?.get(pair.before.n) : undefined}
                      after={pair.after ? shots.latest?.get(pair.after.n) : undefined}
                    />
                  )}
                </For>
              </div>
              <div class="settings-ops-actions">
                <ButtonV2 variant="outline" onClick={() => platform.openLink(current().approve.url)}>
                  Open in GitHub
                </ButtonV2>
                <Show when={current().run}>
                  {(url) => (
                    <ButtonV2 variant="outline" onClick={() => platform.openLink(url())}>
                      The run in GitHub
                    </ButtonV2>
                  )}
                </Show>
                <Show when={approveTarget(current())}>
                  {(target) => (
                    <MergeButton label="Approve and merge" busy={props.busy} onMerge={() => props.merge(target())} />
                  )}
                </Show>
              </div>
              <p class="settings-ops-muted">
                Vector never merges for you. Merging here uses your own GitHub sign-in, at the commit this card shows.
              </p>
            </article>
          )}
        </Show>
      </Loading>
    </div>
  )
}

function Checks(props: { call: OpsCall; act: OpsAct; busy: boolean; showMonitors: boolean }) {
  const { domains, monitors, refresh } = useChecks(props.call, () => props.showMonitors)
  const [domain, setDomain] = createSignal("")
  const [url, setUrl] = createSignal("")
  return (
    <div class="settings-ops-section">
      <h3 class="settings-ops-heading">Domains</h3>
      <p class="settings-ops-muted">
        Vector checks only domains you verified. Verification is checked again every week, and each domain's
        certificate, registration and DNS are read daily.
      </p>
      <div class="settings-ops-form">
        <input
          class="settings-ops-input"
          type="text"
          placeholder="example.com"
          aria-label="Domain to verify"
          spellcheck={false}
          value={domain()}
          onInput={(event) => setDomain(event.currentTarget.value)}
        />
        <ButtonV2
          variant="outline"
          disabled={props.busy || !domain().trim()}
          onClick={() =>
            void props.act(
              { kind: "add-domain", domain: domain() },
              "Domain added. Publish its record, then check it.",
              () => {
                setDomain("")
                refresh()
              },
            )
          }
        >
          Add domain
        </ButtonV2>
      </div>
      <Loading when={domains.latest} error={domains.error} label="domains">
        <Show when={domains.latest!.limit !== undefined}>
          <p class="settings-ops-muted">Your plan checks up to {domains.latest!.limit} domains.</p>
        </Show>
        <For each={domains.latest!.domains}>
          {(entry) => (
            <div class="settings-ops-card">
              <div class="settings-ops-card-head">
                <strong>{entry.domain}</strong>
                <span class="settings-ops-badge" data-open={entry.status === "verified" ? undefined : ""}>
                  {domainStatusLine(entry)}
                </span>
              </div>
              <For each={healthLines(entry.health, Date.now(), ModelPlanStatus.formatDate)}>
                {(line) => <p class={line.warn ? "settings-ops-warning" : "settings-ops-muted"}>{line.text}</p>}
              </For>
              <Show when={entry.status !== "verified" && entry.record}>
                {(record) => (
                  <p class="settings-ops-muted">
                    Publish a TXT record at <code>{record().txt.name}</code> with the value{" "}
                    <code>{record().txt.value}</code>, or serve that value at <code>{record().file.url}</code>.
                  </p>
                )}
              </Show>
              <div class="settings-ops-actions">
                <Show when={entry.status !== "verified"}>
                  <ButtonV2
                    variant="outline"
                    disabled={props.busy}
                    onClick={() =>
                      void props.act(
                        { kind: "verify-domain", domain: entry.domain },
                        `Checked ${entry.domain}.`,
                        refresh,
                      )
                    }
                  >
                    Check now
                  </ButtonV2>
                </Show>
                <ButtonV2
                  variant="outline"
                  disabled={props.busy}
                  onClick={() =>
                    void props.act(
                      { kind: "remove-domain", domain: entry.domain },
                      `Removed ${entry.domain} and the URLs on it.`,
                      refresh,
                    )
                  }
                >
                  Remove
                </ButtonV2>
              </div>
            </div>
          )}
        </For>
      </Loading>
      <Show when={props.showMonitors}>
        <h3 class="settings-ops-heading">URLs On Call checks</h3>
        <div class="settings-ops-form">
          <input
            class="settings-ops-input"
            type="text"
            placeholder="https://example.com/health"
            aria-label="URL for On Call to check"
            spellcheck={false}
            value={url()}
            onInput={(event) => setUrl(event.currentTarget.value)}
          />
          <ButtonV2
            variant="outline"
            disabled={props.busy || !url().trim()}
            onClick={() =>
              void props.act({ kind: "add-monitor", url: url() }, "URL added.", () => {
                setUrl("")
                refresh()
              })
            }
          >
            Add URL
          </ButtonV2>
        </div>
        <Loading when={monitors.latest} error={monitors.error} label="URLs">
          <Show when={monitors.latest!.limits}>
            {(limits) => (
              <p class="settings-ops-muted">
                Up to {limits().urls} URLs, each checked {intervalLine(limits().intervalSec)}. Two failures in a row
                alert your phone.
              </p>
            )}
          </Show>
          <For each={monitors.latest!.monitors}>
            {(monitor) => (
              <div class="settings-ops-row">
                <span>{monitor.url}</span>
                <span class="settings-ops-muted">{monitorStatusLine(monitor)}</span>
                <ButtonV2
                  variant="outline"
                  disabled={props.busy}
                  onClick={() => void props.act({ kind: "remove-monitor", id: monitor.id }, "URL removed.", refresh)}
                >
                  Remove
                </ButtonV2>
              </div>
            )}
          </For>
        </Loading>
      </Show>
    </div>
  )
}
