// The AI review of what the page is about: a pull request, or the uncommitted changes, which have nothing to post. It
// shows one run at a time. The newest one can be acted on and posted; an earlier one is there to read.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuGroup,
  VxsMenuHeading,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { VxsSegmented, VxsSegmentedItem } from "@vectordevai/ui/signature/recipes/segmented"
import { createMemo, createSignal, For, Show, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/context/language"
import {
  estimateText,
  findingSections,
  passLines,
  REBUILT_HINT,
  REMEMBER_COPY,
  reviewFooter,
  reviewSpendText,
  skippedText,
  verificationChip,
  type ReviewEvent,
  type ReviewFindingView,
  type ReviewOutcomeLite,
} from "@/features/pull-requests/ai-review"
import type { PullRequestDetail } from "@/features/pull-requests/pull-requests"
import { LocalFixSlot } from "@/features/vectorscope/local-fix-slot"
import { oneClick } from "@/utils/one-press"
import {
  Check,
  CheckMark,
  CheckRing,
  ChevronDown,
  ChevronRight,
  Comment,
  Diamond,
  External,
  Lens,
  Orbit,
  Refresh,
  Rules,
  Shield,
} from "../icons"
import { at, createClock, refocus, SendsChip, useTargetWords, VerdictChip } from "../parts"
import { runAge, runDuration, runMoment, type VectorscopeRun } from "../runs"
import type { VectorscopeState } from "../state"
import { type Evidence, unfinished } from "./compare"
import { EvidenceMark, FindingCard, FixedTag, severityKey, short } from "./finding"
import { Ticked } from "./finding-parts"

const SEVERITIES = ["blocking", "concern", "nit"] as const
const EVIDENCE = ["checked", "missing", "stale"] as const

/** `pr` is absent for the uncommitted changes, and for a pull request that GitHub did not give (`state.kept`). */
export function ReviewCard(props: { state: VectorscopeState; pr?: PullRequestDetail }) {
  const language = useLanguage()
  const state = () => props.state
  const model = () => props.state.model
  const running = () => model().reviewing() && !model().estimate()
  const changes = () => !props.pr && !state().kept()
  const subject = (head: string | undefined) => (changes() ? language.t("vxs.vectorscope.review.changes") : short(head))
  const status = () => {
    if (model().reviewing())
      return [
        language.t("vxs.vectorscope.review.running", { subject: subject(props.pr?.headRefOid) }),
        ...(state().choice().name ? [state().choice().name] : []),
      ].join(" · ")
    const outcome = model().review()
    if (!outcome) {
      const spend = model().liveSpend()
      if (!spend) return language.t("vxs.vectorscope.review.never")
      return language.t(model().reviewFailed() ? "vxs.vectorscope.changes.failed" : "vxs.vectorscope.changes.stopped", {
        spend: reviewSpendText(spend),
      })
    }
    if (outcome.unchanged) return language.t("vxs.vectorscope.review.unchanged", { subject: subject(outcome.head) })
    const run = state().shownRun()
    const facts = run
      ? [run.model, run.cost, run.durationMs === undefined ? undefined : runDuration(run.durationMs)]
      : [reviewFooter(outcome)]
    return [
      language.t(unfinished(outcome) ? "vxs.vectorscope.review.partial" : "vxs.vectorscope.review.done", {
        subject: subject(outcome.head),
      }),
      ...facts.filter(Boolean),
    ].join(" · ")
  }
  // Why a review cannot start, on the button itself: it stays in reach of the keyboard, so the reason is read out.
  const blocked = () => {
    if (state().choice().off) return language.t("vxs.vectorscope.changes.review.noServer")
    if (!state().choice().model) return language.t("vxs.vectorscope.changes.review.noModel")
    if (!props.pr && !model().panel.changes?.files) return language.t("vxs.vectorscope.changes.review.empty")
    return undefined
  }
  const start = () => {
    if (!blocked()) void state().reviewAgain()
  }
  // What it read and what it cost, for whoever asks: the line itself has room for the short form.
  const more = () => {
    const outcome = model().review()
    if (!outcome) return undefined
    return [reviewFooter(outcome), ...(outcome.checkout.mode === "in-place" ? [outcome.label] : [])]
      .filter(Boolean)
      .join("\n")
  }

  return (
    <section aria-label={language.t("vxs.vectorscope.review")} data-vxs-part="vr-review">
      <div data-vxs-part="vr-bar">
        <span data-vxs-part="vr-tile" aria-hidden="true">
          <Lens size={14} stroke={1.9} />
        </span>
        <h3>{language.t("vxs.vectorscope.review")}</h3>
        <span data-vxs-part="vr-status" title={more()}>
          {status()}
        </span>
        <Show
          when={model().reviewing()}
          fallback={
            <>
              <Show when={model().review() && state().subjectRuns().length > 1}>
                <RunSwitch state={state()} changes={changes()} />
              </Show>
              <Show when={!state().kept()}>
                <VxsButton
                  kind={model().review() ? "secondary" : "primary"}
                  size={24}
                  data-vxs-part="vr-again"
                  aria-disabled={blocked() ? "true" : undefined}
                  disabled={Boolean(model().busy())}
                  title={blocked() ?? (model().review() ? language.t("vxs.vectorscope.review.again.tip") : undefined)}
                  onClick={start}
                >
                  <Show when={model().review()} fallback={<Lens size={12} stroke={2} />}>
                    <Refresh />
                  </Show>
                  {language.t(
                    model().review()
                      ? "vxs.vectorscope.review.again"
                      : props.pr
                        ? "vxs.vectorscope.review.start"
                        : "vxs.vectorscope.changes.review",
                  )}
                </VxsButton>
              </Show>
            </>
          }
        >
          <VxsButton
            kind="danger"
            size={24}
            data-vxs-part="vs-stop"
            title={language.t("vxs.vectorscope.review.stop.tip")}
            aria-disabled={state().stopping() ? "true" : undefined}
            // It takes the place of the button that started the review.
            onClick={oneClick(() => model().stopReview())}
          >
            <span aria-hidden="true" />
            {language.t("vxs.vectorscope.stop")}
          </VxsButton>
        </Show>
      </div>

      <Show when={model().reviewing() && model().estimate()}>
        {(value) => (
          <div data-vxs-part="vr-block">
            <div data-vxs-part="vs-estimate" role="group" aria-label={language.t("vxs.vectorscope.start")}>
              <span role="status">{estimateText(value().value)}</span>
              <VxsButton
                kind="primary"
                size={22}
                data-vxs-part="vs-start"
                onClick={() => {
                  value().answer(true)
                  refocus('[data-vxs-part="vs-stop"]')
                }}
              >
                {language.t("vxs.vectorscope.start")}
              </VxsButton>
              <VxsButton kind="ghost" size={22} data-vxs-part="vs-cancel" onClick={model().stopReview}>
                {language.t("vxs.vectorscope.cancel")}
              </VxsButton>
            </div>
          </div>
        )}
      </Show>

      <Show when={running()}>
        <Running state={state()} />
      </Show>

      <Show when={!model().reviewing()}>
        <Notes state={state()} pr={props.pr} changes={changes()} />
      </Show>

      <Show when={!model().reviewing() && !model().review()}>
        <p data-vxs-part="vr-intro">
          {language.t(props.pr ? "vxs.vectorscope.review.intro" : "vxs.vectorscope.review.intro.changes")}
        </p>
      </Show>

      <Show when={!model().reviewing() && model().review()}>
        {(outcome) => <Results state={state()} outcome={outcome()} pr={props.pr} changes={changes()} />}
      </Show>
    </section>
  )
}

function RunSwitch(props: { state: VectorscopeState; changes: boolean }) {
  const language = useLanguage()
  const words = useTargetWords()
  const now = createClock()
  const runs = () => props.state.subjectRuns()
  const number = (run: VectorscopeRun | undefined) => runs().findIndex((item) => item.id === run?.id) + 1
  const title = () => language.t(props.changes ? "vxs.vectorscope.review.runs.changes" : "vxs.vectorscope.review.runs")
  const subject = (run: VectorscopeRun) => {
    if (run.pr) return short(run.pr.head)
    const files = run.changes?.files ?? 0
    return files === 1
      ? language.t("vxs.vectorscope.runs.filesOne")
      : language.t("vxs.vectorscope.runs.files", { count: files })
  }
  const facts = (run: VectorscopeRun) =>
    [
      run.model,
      words(run.sends) || language.t("vxs.vectorscope.sends.nothing"),
      run.durationMs === undefined ? undefined : runDuration(run.durationMs),
    ]
      .filter(Boolean)
      .join(" · ")
  return (
    <VxsMenu placement="bottom-end" shift={-3} modal={false}>
      <VxsMenuTrigger
        type="button"
        data-vxs-part="vr-runs"
        title={title()}
        disabled={Boolean(props.state.model.busy())}
      >
        {language.t("vxs.vectorscope.review.run", { number: number(props.state.shownRun()), count: runs().length })}
        <span aria-hidden="true">
          <ChevronDown />
        </span>
      </VxsMenuTrigger>
      <VxsMenuContent width={300} label={title()} data-vxs-vectorscope-surface data-vxs-part="vr-runs-menu">
        <VxsMenuGroup>
          <VxsMenuHeading>{title()}</VxsMenuHeading>
          <VxsMenuRadioGroup
            value={props.state.shownRun()?.id}
            onChange={(id: string) => {
              const run = runs().find((item) => item.id === id)
              if (run && run.id !== props.state.shownRun()?.id) void props.state.switchRun(run)
            }}
          >
            {/* Newest first. The list is as long as the runs that are kept, so it scrolls. */}
            <For each={runs().toReversed()}>
              {(run) => (
                <VxsMenuRadioItem value={run.id} mark="fine" data-lines="">
                  <span data-vxs-part="vr-run-line">
                    <VerdictChip verdict={run.verdict} />
                    <span>
                      {language.t("vxs.vectorscope.review.runs.row", { number: number(run), subject: subject(run) })}
                    </span>
                    <span title={runMoment(run.at, now())}>{runAge(run.at, now())}</span>
                  </span>
                  <span>{facts(run)}</span>
                </VxsMenuRadioItem>
              )}
            </For>
          </VxsMenuRadioGroup>
        </VxsMenuGroup>
      </VxsMenuContent>
    </VxsMenu>
  )
}

function Running(props: { state: VectorscopeState }) {
  const language = useLanguage()
  const model = () => props.state.model
  const spend = () =>
    model().liveSpend() ??
    (props.state.choice().sends.some((sends) => sends.to === "codium")
      ? { tokens: 0, codium: true as const }
      : undefined)
  return (
    <div data-vxs-part="vr-running">
      <div role="status">
        <span data-vxs-part="vs-orbit" aria-hidden="true">
          <Orbit />
        </span>
        {/* The plan's name after a step says what the line under the bar says. */}
        <span title={model().checkout()?.mode === "in-place" ? model().checkout()?.label : undefined}>
          {model()
            .busy()
            ?.replace(/ Codium\.$/, "")
            // The step names a model by its id; the bar above says how people know it.
            .replace(/[\w.-]+(\/[\w.:-]*\w)+/g, (name) => props.state.modelName(name)) ??
            language.t("vxs.vectorscope.review.running", { subject: "" }).trim()}
        </span>
      </div>
      <div data-vxs-part="vs-track" aria-hidden="true">
        <span />
      </div>
      <Show when={spend()}>
        {(used) => (
          <div data-vxs-part="vs-note">
            {language.t("vxs.vectorscope.review.spend", { spend: reviewSpendText(used()) })}
          </div>
        )}
      </Show>
      <Checkout state={props.state} />
    </div>
  )
}

/** What the review reads when that is not the checkout itself: the pull request's files rebuilt from its diff. */
function Checkout(props: { state: VectorscopeState }) {
  const info = () => {
    const outcome = props.state.model.review()
    return props.state.model.checkout() ?? (outcome && { mode: outcome.checkout.mode, label: outcome.label })
  }
  return (
    <Show when={info()?.mode === "rebuilt" && info()}>
      {(info) => (
        <p data-vxs-part="vr-checkout">
          <Ticked text={`${info().label} ${REBUILT_HINT}`} />
        </p>
      )}
    </Show>
  )
}

function Notes(props: { state: VectorscopeState; pr?: PullRequestDetail; changes: boolean }) {
  const language = useLanguage()
  const reviewed = () => props.state.model.review()?.head
  const moved = () => {
    const head = props.pr?.headRefOid
    return !props.state.earlier() && reviewed() && head && head !== reviewed() ? head : undefined
  }
  return (
    <>
      <Show when={props.state.earlier()}>
        <div role="note" data-vxs-part="vr-note">
          <span>
            {props.changes
              ? language.t("vxs.vectorscope.review.earlier.changes")
              : language.t("vxs.vectorscope.review.earlier", { head: short(reviewed()) })}
          </span>
          <button
            type="button"
            data-vxs-part="vs-quiet"
            disabled={Boolean(props.state.model.busy())}
            onClick={() => void props.state.showLatest().then(() => refocus('[data-vxs-part="vr-runs"]'))}
          >
            {language.t("vxs.vectorscope.review.latest")}
          </button>
        </div>
      </Show>
      <Show when={props.state.notice()}>
        {(text) => (
          <div role="status" data-vxs-part="vr-note">
            <span>{text()}</span>
          </div>
        )}
      </Show>
      <Show when={moved()}>
        {(head) => (
          <div role="note" data-vxs-part="vr-note">
            <span>{language.t("vxs.vectorscope.review.moved", { at: short(reviewed()), head: short(head()) })}</span>
          </div>
        )}
      </Show>
    </>
  )
}

function Results(props: {
  state: VectorscopeState
  outcome: ReviewOutcomeLite
  pr?: PullRequestDetail
  changes: boolean
}) {
  const language = useLanguage()
  const state = () => props.state
  const model = () => props.state.model
  const run = () => state().shownRun()
  const names = (name: string) => state().modelName(name)
  const passes = () => passLines(props.outcome, names)

  return (
    <>
      <div data-vxs-part="vr-sent">
        <span data-vxs-part="vs-strip-glyph" aria-hidden="true">
          <Shield />
        </span>
        <Show when={run()?.sends.length} fallback={<span>{language.t("vxs.vectorscope.review.sentNothing")}</span>}>
          <span>{language.t("vxs.vectorscope.review.sent")}</span>
          <For each={run()!.sends}>{(sends) => <SendsChip sends={sends} />}</For>
        </Show>
        <span data-vxs-part="vs-strip-dot" aria-hidden="true">
          ·
        </span>
        <span>{language.t(props.changes ? "vxs.vectorscope.strip.postsNothing" : "vxs.vectorscope.strip.posts")}</span>
      </div>

      <Show when={!state().earlier()}>
        <Since state={state()} outcome={props.outcome} changes={props.changes} />
      </Show>

      <div data-vxs-part="vr-summary">
        <div>
          <p>
            <Show when={props.outcome.report.summary} fallback={language.t("vxs.vectorscope.review.noSummary")}>
              {(text) => <Ticked text={text()} />}
            </Show>
          </p>
          <Grounding outcome={props.outcome} />
          <For each={[...props.outcome.banners, ...props.outcome.notes]}>
            {(note) => (
              <div role="note" data-vxs-part="vs-needs" data-note="">
                <span aria-hidden="true">
                  <Diamond />
                </span>
                <span>
                  <Ticked text={note.replaceAll("**", "")} />
                </span>
              </div>
            )}
          </For>
          <Show when={passes().length > 1}>
            <h4>{language.t("vxs.vectorscope.review.passes")}</h4>
            <ul>
              <For each={passes()}>{(line) => <li>{line}</li>}</For>
            </ul>
          </Show>
        </div>
        <Show when={!unfinished(props.outcome)}>
          <Risk outcome={props.outcome} counts={model().counts()} />
        </Show>
      </div>

      <Findings state={state()} outcome={props.outcome} changes={props.changes} />

      <Show when={props.outcome.skipped.length}>
        <p data-vxs-part="vr-skipped">
          {language.t("vxs.vectorscope.review.skipped", { files: skippedText(props.outcome.skipped) })}
        </p>
      </Show>
      <Checkout state={state()} />

      <Show when={!state().readOnly()}>
        <Show when={props.pr && state().props.localFix}>
          <div data-vxs-part="vr-fixes">
            <LocalFixSlot
              pr={props.pr}
              render={state().props.localFix}
              outcome={() => props.outcome}
              dismissed={model().dismissedIds}
              applied={model().appliedIds}
            />
          </div>
        </Show>
        <Show when={props.pr}>{(pr) => <PostBar state={state()} pr={pr()} />}</Show>
      </Show>
    </>
  )
}

/** Against the review before it: what is gone, what is still there and what is new. */
function Since(props: { state: VectorscopeState; outcome: ReviewOutcomeLite; changes: boolean }) {
  const language = useLanguage()
  const compared = () => props.state.comparison()
  const before = () => (props.changes ? undefined : compared()?.before)
  const delta = () => props.state.shownRun()?.delta
  // Dismissed findings are not open. Without the review before it, only what was counted then is known.
  const open = () =>
    compared()?.before === undefined
      ? delta()!.open
      : props.state.model
          .groups()
          .flatMap((group) => group.findings)
          .filter((finding) => compared()!.tag(finding) === "still" && !props.state.model.dismissed()[finding.id])
          .length
  const tip = (named: "fixed" | "still") =>
    named === "fixed"
      ? props.changes
        ? language.t("vxs.vectorscope.finding.fixed.tipLast")
        : language.t("vxs.vectorscope.finding.fixed.tip", { head: short(props.outcome.head) })
      : before()
        ? language.t("vxs.vectorscope.finding.still.tip", { head: short(before()) })
        : language.t("vxs.vectorscope.finding.still.tipLast")
  const carried = () => {
    const count = props.outcome.carried
    if (!count) return undefined
    return count === 1
      ? language.t("vxs.vectorscope.review.carried.one")
      : language.t("vxs.vectorscope.review.carried", { count })
  }
  return (
    <Show
      when={!props.outcome.unchanged}
      fallback={
        <div data-vxs-part="vr-since">
          <span data-vxs-part="vr-same">{language.t("vxs.vectorscope.review.same")}</span>
          <VxsButton
            kind="ghost"
            size={24}
            data-vxs-part="vr-everything"
            disabled={Boolean(props.state.model.busy())}
            onClick={() => void props.state.reviewAgain(true)}
          >
            {language.t("vxs.vectorscope.review.everything")}
          </VxsButton>
        </div>
      }
    >
      <Show when={delta() || carried()}>
        <div data-vxs-part="vr-since">
          <Show when={delta()}>
            {(counts) => (
              <>
                <span>
                  {before()
                    ? language.t("vxs.vectorscope.review.since", { head: short(before()) })
                    : language.t("vxs.vectorscope.review.since.last")}
                </span>
                <span data-vxs-part="vr-count" title={tip("fixed")}>
                  <span data-vxs-part="vr-mark" data-evidence="checked" aria-hidden="true">
                    <CheckRing />
                  </span>
                  {language.t("vxs.vectorscope.review.since.fixed", { count: counts().fixed })}
                </span>
                <span data-vxs-part="vr-count" data-tag="still" title={tip("still")}>
                  <span data-vxs-part="vr-tag-dot" aria-hidden="true" />
                  {language.t("vxs.vectorscope.review.since.open", { count: open() })}
                </span>
                <span data-vxs-part="vr-count" data-tag="new" title={language.t("vxs.vectorscope.finding.new.tip")}>
                  <span data-vxs-part="vr-tag-dot" aria-hidden="true" />
                  {language.t("vxs.vectorscope.review.since.new", { count: counts().added })}
                </span>
              </>
            )}
          </Show>
          <Show when={carried()}>{(text) => <span data-vxs-part="vr-carried">{text()}</span>}</Show>
        </div>
      </Show>
    </Show>
  )
}

/** What the review was grounded in beyond the diff, so a reader can judge how much to trust it. */
function Grounding(props: { outcome: ReviewOutcomeLite }) {
  const language = useLanguage()
  const checked = () => props.outcome.verification && verificationChip(props.outcome.verification)
  const context = () => props.outcome.context
  const ci = () => {
    const failing = context()?.failing
    const checks = context()?.checks
    if (failing)
      return failing === 1
        ? language.t("vxs.vectorscope.review.ci.failingOne")
        : language.t("vxs.vectorscope.review.ci.failing", { count: failing })
    if (!checks) return undefined
    return checks === 1
      ? language.t("vxs.vectorscope.review.ci.one")
      : language.t("vxs.vectorscope.review.ci", { count: checks })
  }
  const callers = () => {
    const count = context()?.callers
    if (!count) return undefined
    return count === 1
      ? language.t("vxs.vectorscope.review.callers.one")
      : language.t("vxs.vectorscope.review.callers", { count })
  }
  const Chip = (chip: { tip: string; glyph?: JSX.Element; children: JSX.Element }) => (
    <span title={chip.tip} data-glyph={chip.glyph ? "" : undefined}>
      {chip.glyph}
      {chip.children}
    </span>
  )
  return (
    <Show when={checked() || ci() || callers() || context()?.instructions}>
      <div data-vxs-part="vr-grounds">
        <Show when={checked()}>
          {(chip) => (
            <Chip
              tip={chip().title}
              glyph={
                <span
                  data-vxs-part="vr-mark"
                  data-evidence={props.outcome.verification?.status === "ok" ? "checked" : "stale"}
                  aria-hidden="true"
                >
                  <Show when={props.outcome.verification?.status === "ok"} fallback={<Diamond size={10} />}>
                    <CheckMark />
                  </Show>
                </span>
              }
            >
              {chip().label}
            </Chip>
          )}
        </Show>
        <Show when={ci()}>{(text) => <Chip tip={language.t("vxs.vectorscope.review.ci.tip")}>{text()}</Chip>}</Show>
        <Show when={callers()}>
          {(text) => <Chip tip={language.t("vxs.vectorscope.review.callers.tip")}>{text()}</Chip>}
        </Show>
        <Show when={context()?.instructions}>
          <Chip
            tip={language.t("vxs.vectorscope.review.rules.tip")}
            glyph={
              <span data-vxs-part="vr-mark" aria-hidden="true">
                <Rules />
              </span>
            }
          >
            {REMEMBER_COPY.applied}
          </Chip>
        </Show>
      </div>
    </Show>
  )
}

function Risk(props: { outcome: ReviewOutcomeLite; counts: Record<ReviewFindingView["severity"], number> }) {
  const language = useLanguage()
  const count = (severity: ReviewFindingView["severity"]) => {
    const value = props.counts[severity]
    if (severity === "blocking") return language.t("vxs.vectorscope.runs.blocking", { count: value })
    if (severity === "concern")
      return language.t(value === 1 ? "vxs.vectorscope.runs.concern" : "vxs.vectorscope.runs.concerns", {
        count: value,
      })
    return language.t(value === 1 ? "vxs.vectorscope.runs.nit" : "vxs.vectorscope.runs.nits", { count: value })
  }
  return (
    <div data-vxs-part="vr-risk" data-risk={props.outcome.selection.risk}>
      <div>{language.t("vxs.vectorscope.review.risk")}</div>
      <div>{language.t(`vxs.vectorscope.review.risk.${props.outcome.selection.risk}`)}</div>
      <div aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <div>
        <For each={SEVERITIES}>
          {(severity, index) => (
            <>
              <Show when={index()}>
                <span data-vxs-part="vs-strip-dot" aria-hidden="true">
                  ·
                </span>
              </Show>
              <span data-severity={severity}>
                <span data-vxs-part="vr-dot" aria-hidden="true" />
                {count(severity)}
              </span>
            </>
          )}
        </For>
      </div>
    </div>
  )
}

function Findings(props: { state: VectorscopeState; outcome: ReviewOutcomeLite; changes: boolean }) {
  const language = useLanguage()
  const state = () => props.state
  const model = () => props.state.model
  const compared = () => state().comparison()
  // One list per review, so a card keeps its place, its open code and the keyboard while the filters and the dismissals
  // around it change.
  const groups = createMemo(() => model().groups())
  const evidenceOf = (finding: ReviewFindingView): Evidence =>
    compared()?.evidence(finding) ?? (finding.verified ? "checked" : "missing")
  const [evidence, setEvidence] = createSignal<Evidence>()
  const counts = () => model().counts()
  const total = () => SEVERITIES.reduce((sum, severity) => sum + counts()[severity], 0)
  const open = () =>
    groups()
      .flatMap((group) => group.findings)
      .filter((finding) => !model().dismissed()[finding.id])
  const evidenceCount = (value: Evidence) => open().filter((finding) => evidenceOf(finding) === value).length
  const shown = createMemo(() =>
    findingSections(groups(), { filter: model().severityFilter(), dismissed: model().dismissed() })
      .map((section) => ({
        severity: section.severity,
        findings: section.findings.filter(
          (finding) => !evidence() || (!model().dismissed()[finding.id] && evidenceOf(finding) === evidence()),
        ),
      }))
      .filter((section) => section.findings.length),
  )
  const findings = (severity: ReviewFindingView["severity"]) =>
    shown().find((section) => section.severity === severity)?.findings ?? []
  // The code of the worst finding is open from the start.
  const first = () => groups().find((group) => group.severity === "blocking")?.findings[0]?.id
  const [code, setCode] = createStore<Record<string, boolean>>({})
  const fixed = () =>
    state().earlier() || evidence()
      ? []
      : (compared()?.fixed ?? []).filter(
          (finding) => model().severityFilter() === "all" || model().severityFilter() === finding.severity,
        )
  const [fixedOpen, setFixedOpen] = createSignal(true)
  const before = () => (props.changes ? undefined : compared()?.before)
  const fixedTip = () =>
    props.changes
      ? language.t("vxs.vectorscope.finding.fixed.tipLast")
      : language.t("vxs.vectorscope.finding.fixed.tip", { head: short(props.outcome.head) })

  return (
    <>
      <Show
        when={groups().length}
        fallback={
          <Show when={!props.outcome.notes.length && !unfinished(props.outcome)}>
            <div data-vxs-part="vr-clean">
              <span data-vxs-part="vr-mark" data-evidence="checked" aria-hidden="true">
                <CheckRing size={12} />
              </span>
              {language.t("vxs.vectorscope.review.clean")}
            </div>
          </Show>
        }
      >
        <div data-vxs-part="vr-filters">
          <h4>{language.t("vxs.vectorscope.findings")}</h4>
          <VxsSegmented
            aria-label={language.t("vxs.vectorscope.findings")}
            value={model().severityFilter()}
            onChange={(value) => model().setSeverityFilter(value as "all" | ReviewFindingView["severity"])}
          >
            <VxsSegmentedItem value="all">
              {language.t("vxs.vectorscope.findings.all")} {total()}
            </VxsSegmentedItem>
            <For each={SEVERITIES}>
              {(severity) => (
                <VxsSegmentedItem
                  value={severity}
                  data-severity={severity}
                  disabled={!counts()[severity] && model().severityFilter() !== severity}
                >
                  <span data-vxs-part="vr-dot" aria-hidden="true" />
                  {language.t(severityKey(severity))} {counts()[severity]}
                </VxsSegmentedItem>
              )}
            </For>
          </VxsSegmented>
          <span data-vxs-part="vs-gap" />
          <span data-vxs-part="vs-note" id="vxs-vr-evidence">
            {language.t("vxs.vectorscope.evidence")}
          </span>
          <div role="group" aria-labelledby="vxs-vr-evidence" data-vxs-part="vr-evidence">
            <For each={EVIDENCE}>
              {(value) => (
                <button
                  type="button"
                  data-vxs-part="vr-evidence-chip"
                  aria-pressed={evidence() === value}
                  disabled={!evidenceCount(value) && evidence() !== value}
                  title={language.t(
                    evidence() === value ? "vxs.vectorscope.evidence.clear" : `vxs.vectorscope.evidence.${value}.tip`,
                  )}
                  onClick={() => setEvidence((current) => (current === value ? undefined : value))}
                >
                  <span>
                    <EvidenceMark evidence={value} />
                    {language.t(`vxs.vectorscope.evidence.${value}`)} {evidenceCount(value)}
                  </span>
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>

      <Show when={groups().length || fixed().length}>
        <div data-vxs-part="vr-findings">
          <For each={SEVERITIES}>
            {(severity) => {
              const count = () => findings(severity).filter((finding) => !model().dismissed()[finding.id]).length
              return (
                <Show when={findings(severity).length}>
                  <section
                    aria-label={`${language.t(severityKey(severity))}, ${count()}`}
                    data-vxs-part="vr-section"
                    data-severity={severity}
                  >
                    <h4>
                      <span data-vxs-part="vr-dot" aria-hidden="true" />
                      {language.t(severityKey(severity))} {count()}
                    </h4>
                    <For each={findings(severity)}>
                      {(finding) => (
                        <FindingCard
                          state={state()}
                          finding={finding}
                          codeOpen={code[finding.id] ?? finding.id === first()}
                          onCode={(value) => setCode(finding.id, value)}
                        />
                      )}
                    </For>
                  </section>
                </Show>
              )
            }}
          </For>
          <Show when={groups().length && !shown().length}>
            <div data-vxs-part="vr-none">
              {language.t("vxs.vectorscope.findings.none")}
              <VxsButton
                kind="ghost"
                size={24}
                data-vxs-part="vr-show-all"
                onClick={() => {
                  setEvidence(undefined)
                  model().setSeverityFilter("all")
                  refocus('[data-vxs-part="vr-filters"] button')
                }}
              >
                {language.t("vxs.vectorscope.findings.showAll")}
              </VxsButton>
            </div>
          </Show>
          <Show when={fixed().length}>
            <div data-vxs-part="vr-fixed">
              <button
                type="button"
                data-vxs-part="vr-fixed-toggle"
                aria-expanded={fixedOpen()}
                onClick={() => setFixedOpen((value) => !value)}
              >
                <span data-vxs-part="vr-mark" data-evidence="checked" aria-hidden="true">
                  <CheckRing />
                </span>
                {before()
                  ? language.t("vxs.vectorscope.findings.fixed", { head: short(before()), count: fixed().length })
                  : language.t("vxs.vectorscope.findings.fixed.last", { count: fixed().length })}
                <span data-vxs-part="vr-chevron" aria-hidden="true">
                  <ChevronRight />
                </span>
              </button>
              <Show when={fixedOpen()}>
                <For each={fixed()}>
                  {(finding) => (
                    <div data-vxs-part="vr-fixed-row">
                      <span data-vxs-part="vr-mark" data-evidence="checked" aria-hidden="true">
                        <CheckRing size={12} />
                      </span>
                      <span>
                        <Ticked text={finding.title} />
                      </span>
                      <span title={`${finding.path}:${finding.line}`}>
                        {finding.path.split("/").pop()}:{finding.line}
                      </span>
                      <span data-vxs-part="vs-gap" />
                      <FixedTag tip={fixedTip()} />
                      <span data-vxs-part="vs-note">{fixedTip()}</span>
                    </div>
                  )}
                </For>
              </Show>
            </div>
          </Show>
        </div>
      </Show>
    </>
  )
}

/** Posting is the one step other people see, so it happens only from these buttons. */
function PostBar(props: { state: VectorscopeState; pr: PullRequestDetail }) {
  const language = useLanguage()
  const model = () => props.state.model
  const approve = () => Boolean(model().events()?.approve)
  const off = () => Boolean(model().busy()) || props.state.isPosting()
  const post = async (event: ReviewEvent) => {
    await props.state.post(event)
    // Refused, the same button again: what Enter does next is what the person chose.
    refocus(`[data-vxs-part="vr-post"] :is(a, [data-event="${event}"])`)
  }
  const pullState = () => props.state.pullState(props.pr)
  const login = () => model().status()?.login
  return (
    <div data-vxs-part="vr-post">
      <Show
        when={!model().posted()}
        fallback={
          <>
            <span data-vxs-part="vr-mark" data-evidence="checked" aria-hidden="true">
              <CheckRing size={12} />
            </span>
            <span role="status" data-vxs-part="vr-posted">
              {model().postedNote()
                ? language.t("vxs.vectorscope.post.done.note", { note: model().postedNote()! })
                : language.t("vxs.vectorscope.post.done")}
            </span>
            <span data-vxs-part="vs-gap" />
            <a
              data-component="vxs-button"
              data-kind="ghost"
              data-size="24"
              data-vxs-part="vr-see"
              href={props.pr.url}
              target="_blank"
              rel="noopener noreferrer"
              title={language.t("vxs.vectorscope.post.see.tip")}
            >
              {language.t("vxs.vectorscope.post.see")}
              <External />
            </a>
          </>
        }
      >
        <Show
          when={pullState() === "open"}
          fallback={
            <span data-vxs-part="vr-post-note">
              {language.t(pullState() === "merged" ? "vxs.vectorscope.post.merged" : "vxs.vectorscope.post.closed")}
            </span>
          }
        >
          <VxsButton
            kind="primary"
            data-vxs-part="vr-comment"
            data-event="comment"
            disabled={off()}
            onClick={() => void post("comment")}
          >
            <Comment />
            {language.t("vxs.vectorscope.post.comment")}
          </VxsButton>
          <VxsButton data-event="request-changes" disabled={off()} onClick={() => void post("request-changes")}>
            {language.t("vxs.vectorscope.post.changes")}
          </VxsButton>
          <VxsButton
            data-vxs-part="vr-approve"
            data-event="approve"
            disabled={off()}
            aria-disabled={approve() ? undefined : "true"}
            title={approve() ? language.t("vxs.vectorscope.post.approve.tip") : model().approvalNote()}
            onClick={() => {
              if (approve()) void post("approve")
            }}
          >
            <Check size={12} stroke={2.25} />
            {language.t("vxs.vectorscope.post.approve")}
          </VxsButton>
          <span data-vxs-part="vs-gap" />
          <span data-vxs-part="vr-post-note">
            <Show when={!approve()}>
              <span>{model().approvalNote()}</span>
              <span aria-hidden="true">·</span>
            </Show>
            <span>
              {login()
                ? language.t("vxs.vectorscope.post.as", { login: at(login()!) })
                : language.t("vxs.vectorscope.post.asYou")}
            </span>
          </span>
        </Show>
      </Show>
    </div>
  )
}
