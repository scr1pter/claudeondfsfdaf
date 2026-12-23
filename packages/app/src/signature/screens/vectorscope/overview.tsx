// The Overview page: what can be reviewed, with which model, and what the last reviews found.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsSegmented, VxsSegmentedItem } from "@vectordevai/ui/signature/recipes/segmented"
import { getFilename } from "@vectordevai/core/util/path"
import { createMemo, createSignal, For, Show, type JSX } from "solid-js"
import { Dynamic } from "solid-js/web"
import { GithubDeviceSignIn, githubApi } from "@/components/github-connect"
import { useLanguage } from "@/context/language"
import type { useAgentsStatus } from "@/features/github-agents/use-status"
import { estimateText, reviewSpendText } from "@/features/pull-requests/ai-review"
import type { PullRequest } from "@/features/pull-requests/pull-requests"
import type { VxsKey } from "../../i18n"
import { automaticReviews, secretsUrl } from "./automatic"
import { CreatePullRequest } from "./create"
import { ChevronRight, Diamond, External, FileIcon, Lens, ModelServer, Orbit, Pull, Refresh, Rules } from "./icons"
import { AutomaticWords, ChangesSummary, useWaiting } from "./list"
import { authorOf, createClock, Decision, Diff, refocus, SendsChip, useTargetWords, VerdictChip } from "./parts"
import { RUNS_KEPT, runAge, runDuration, runMoment, type VectorscopeRun } from "./runs"
import type { VectorscopeState } from "./state"

type OverviewProps = {
  state: VectorscopeState
  agents: ReturnType<typeof useAgentsStatus>
  canAutomate: boolean
  name: string
  branch?: string
  defaultBranch?: string
  signIn: { open: boolean; started: boolean; start: () => void; dismiss: () => void; done: () => void }
  onChangeModel: () => void
}

/** How many files a card lists before "61 more files". */
const FILES_SHOWN = 3

export function VectorscopeOverview(props: OverviewProps) {
  const language = useLanguage()
  const model = () => props.state.model
  const now = createClock()
  const signedOut = () => model().status() !== undefined && !model().status()!.authenticated
  // Signed out, the pull requests' runs are out of reach, so the page speaks of the changes alone.
  const runs = createMemo(() => props.state.history().filter((run) => !signedOut() || run.changes))
  const line = () =>
    [
      props.name,
      props.branch && language.t("vxs.vectorscope.page.branch", { branch: props.branch }),
      runs()[0] && language.t("vxs.vectorscope.page.last", { ago: runAge(runs()[0]!.at, now()) }),
    ].filter(Boolean)

  return (
    <div data-vxs-part="vs-page">
      <div data-vxs-part="vs-page-head">
        <h1>{language.t("vxs.vectorscope.overview")}</h1>
        <p>{line().join(" · ")}</p>
      </div>

      <Show when={model().createOpen() && !signedOut()}>
        <CreatePullRequest state={props.state} defaultBranch={props.defaultBranch} />
      </Show>
      <Show when={!model().createOpen() && model().createdUrl()}>
        {(url) => (
          <div data-vxs-part="vs-created" role="status">
            <span>{language.t("vxs.vectorscope.create.done")}</span>
            <a href={url()} target="_blank" rel="noopener noreferrer">
              {language.t("vxs.vectorscope.create.done.open")}
            </a>
          </div>
        )}
      </Show>

      <div data-vxs-part="vs-cards">
        <Show when={props.state.props.onChanges}>
          <ChangesCard state={props.state} now={now()} signedOut={signedOut()} />
        </Show>
        <ModelCard state={props.state} name={props.name} onChange={props.onChangeModel} />
      </div>

      <Show when={signedOut() && props.signIn.open}>
        <SignIn state={props.state} signIn={props.signIn} />
      </Show>

      <RecentRuns state={props.state} runs={runs()} now={now()} signedOut={signedOut()} />

      <Show when={model().status()?.authenticated}>
        <Show when={model().list().length}>
          <PullTable state={props.state} now={now()} />
        </Show>
        <Show when={props.canAutomate}>
          <AutomaticCard state={props.state} agents={props.agents} />
        </Show>
      </Show>
    </div>
  )
}

function ChangesCard(props: { state: VectorscopeState; now: number; signedOut: boolean }) {
  const language = useLanguage()
  const words = useTargetWords()
  const state = () => props.state
  const model = () => props.state.model
  const run = () => model().reviewRun()
  const running = () => run()?.subject === "changes" && !model().estimate()
  const estimate = () => (run()?.subject === "changes" ? model().estimate() : undefined)
  const files = () => state().files() ?? []
  const shown = () => (files().length > FILES_SHOWN + 1 ? files().slice(0, FILES_SHOWN) : files())
  const last = () =>
    state()
      .history()
      .find((item) => item.changes && item.model)
  const empty = () => model().panel.changes?.files === 0
  const choice = () => state().choice()
  // Why it cannot start, on the button itself: it stays in reach of the keyboard, so the reason is read out.
  const blocked = () => {
    const pending = run()
    if (pending && pending.subject !== "changes")
      return language.t("vxs.vectorscope.changes.review.running", { number: pending.subject })
    if (state().localRunner()) return undefined
    if (choice().off) return language.t("vxs.vectorscope.changes.review.noServer")
    if (!choice().model) return language.t("vxs.vectorscope.changes.review.noModel")
    if (empty()) return language.t("vxs.vectorscope.changes.review.empty")
    if (!state().repository()) return language.t("vxs.vectorscope.changes.noRepository")
    return undefined
  }
  const note = () => {
    if (choice().off) return language.t("vxs.vectorscope.changes.note.local")
    const sends = choice().sends
    if (!sends.length) return language.t("vxs.vectorscope.changes.note.noModel")
    if (props.signedOut) return language.t("vxs.vectorscope.changes.note.signedOut")
    return language.t("vxs.vectorscope.changes.note.signedIn", { target: words(sends) })
  }
  const spend = () =>
    model().liveSpend() ??
    (choice().sends.some((sends) => sends.to === "codium") ? { tokens: 0, codium: true as const } : undefined)
  const progress = () => {
    const label = model().checkout()?.label ?? language.t("vxs.vectorscope.changes.progress")
    const used = spend()
    return used ? language.t("vxs.vectorscope.changes.spend", { label, spend: reviewSpendText(used) }) : label
  }
  // What a review that ended without a result spent; the error above the page says why it failed.
  const ended = () => (!run() && !model().review() && !model().selected() ? model().liveSpend() : undefined)
  const [turns, setTurns] = createSignal(0)

  return (
    <section
      aria-label={language.t("vxs.vectorscope.changes")}
      data-vxs-part="vs-changes"
      data-selected={state().row() === "changes" ? "" : undefined}
    >
      <div data-vxs-part="vs-card-head">
        <span data-vxs-part="vs-lens" aria-hidden="true">
          <Lens size={16} />
        </span>
        <h2>{language.t("vxs.vectorscope.changes")}</h2>
        <span data-vxs-part="vs-gap" />
        {/* The runner on this computer reads the changes itself when it starts. */}
        <Show when={!state().localRunner()}>
          <VxsButton
            kind="ghost"
            size={24}
            data-vxs-part="vs-again"
            title={language.t("vxs.vectorscope.changes.check.tip")}
            onClick={() => {
              setTurns((count) => count + 1)
              void model().loadChanges()
            }}
          >
            <span aria-hidden="true" data-turn={turns() ? (turns() % 2 ? "a" : "b") : undefined}>
              <Refresh />
            </span>
            {language.t("vxs.vectorscope.changes.check")}
          </VxsButton>
        </Show>
      </div>
      <div data-vxs-part="vs-changes-line" title={model().changesSummary()}>
        <ChangesSummary state={state()} />
        <Show when={model().panel.changes?.files}>
          <span> · {language.t("vxs.vectorscope.changes.compared")}</span>
        </Show>
      </div>

      <Show when={files().length}>
        <ul aria-label={language.t("vxs.vectorscope.changes.list")}>
          <For each={shown()}>
            {(file) => (
              <li>
                <span aria-hidden="true">
                  <FileIcon />
                </span>
                <span data-vxs-part="vs-path" title={file.file}>
                  <span>{file.file.slice(0, -getFilename(file.file).length)}</span>
                  <span>{getFilename(file.file)}</span>
                </span>
                <span data-vxs-part="vs-counts">
                  <Diff additions={file.additions} deletions={file.deletions} />
                </span>
              </li>
            )}
          </For>
          <Show when={files().length - shown().length}>
            {(count) => (
              <li data-vxs-part="vs-more">{language.t("vxs.vectorscope.changes.more", { count: count() })}</li>
            )}
          </Show>
        </ul>
      </Show>
      <Show when={empty()}>
        <div data-vxs-part="vs-none">
          <p>{language.t("vxs.vectorscope.changes.none")}</p>
          <p>{language.t("vxs.vectorscope.changes.none.detail")}</p>
        </div>
      </Show>

      <Show when={last()}>
        {(item) => (
          <div data-vxs-part="vs-last">
            <VerdictChip verdict={item().verdict} />
            <span>
              {language.t(item().sends.length ? "vxs.vectorscope.changes.last" : "vxs.vectorscope.changes.last.none", {
                ago: runAge(item().at, props.now),
                model: item().model ?? "",
              })}
            </span>
            <For each={item().sends}>{(sends) => <SendsChip sends={sends} />}</For>
          </div>
        )}
      </Show>

      <Show when={ended()}>
        {(used) => (
          <p data-vxs-part="vs-note">
            {language.t(model().reviewFailed() ? "vxs.vectorscope.changes.failed" : "vxs.vectorscope.changes.stopped", {
              spend: reviewSpendText(used()),
            })}
          </p>
        )}
      </Show>

      <Show when={!running() && !estimate()}>
        <div data-vxs-part="vs-actions">
          <VxsButton
            kind="primary"
            data-vxs-part="vs-review"
            aria-disabled={blocked() ? "true" : undefined}
            title={blocked() ?? language.t("vxs.vectorscope.changes.review.tip")}
            onClick={() => {
              if (!blocked()) void state().reviewChanges()
            }}
          >
            <Lens size={14} stroke={2} />
            {language.t("vxs.vectorscope.changes.review")}
          </VxsButton>
          <span data-vxs-part="vs-note">{note()}</span>
        </div>
      </Show>

      <Show when={running()}>
        <div data-vxs-part="vs-running">
          <div>
            <span data-vxs-part="vs-orbit" aria-hidden="true">
              <Orbit />
            </span>
            <span role="status">{model().busy()}</span>
            <span data-vxs-part="vs-gap" />
            <VxsButton
              kind="danger"
              size={24}
              data-vxs-part="vs-stop"
              aria-disabled={state().stopping() ? "true" : undefined}
              onClick={model().stopReview}
            >
              <span aria-hidden="true" />
              {language.t("vxs.vectorscope.stop")}
            </VxsButton>
          </div>
          <div data-vxs-part="vs-track" aria-hidden="true">
            <span />
          </div>
          <div data-vxs-part="vs-note">{progress()}</div>
        </div>
      </Show>

      <Show when={estimate()}>
        {(value) => (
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
        )}
      </Show>
    </section>
  )
}

function ModelCard(props: { state: VectorscopeState; name: string; onChange: () => void }) {
  const language = useLanguage()
  const choice = () => props.state.choice()
  const none = () => language.t("vxs.vectorscope.model.nothing")
  const rules = () => {
    const count = props.state.settings()?.rules
    if (count === undefined) return undefined
    return count === 1
      ? language.t("vxs.vectorscope.model.rules.countOne")
      : language.t("vxs.vectorscope.model.rules.count", { count })
  }
  const configured = () => {
    const model = choice().configured
    if (!model) return language.t("vxs.vectorscope.model.note.none", { name: props.name })
    return language.t(
      choice().model === model ? "vxs.vectorscope.model.note.set" : "vxs.vectorscope.model.note.missing",
      { name: props.name, model },
    )
  }
  const cost = () =>
    choice()
      .cost.map((value) => ("text" in value ? value.text : language.t(value.key)))
      .join(" + ")
  const Row = (row: { label: VxsKey; children: JSX.Element }) => (
    <div>
      <dt>{language.t(row.label)}</dt>
      <dd>{row.children}</dd>
    </div>
  )

  return (
    <section aria-label={language.t("vxs.vectorscope.model")} data-vxs-part="vs-model">
      <h2>{language.t("vxs.vectorscope.model")}</h2>
      <div data-vxs-part="vs-model-line">
        <span aria-hidden="true">
          <ModelServer size={14} />
        </span>
        <span>{choice().name ?? language.t("vxs.vectorscope.model.none")}</span>
        <span data-vxs-part="vs-gap" />
        <VxsButton
          kind="ghost"
          size={24}
          data-vxs-part="vs-change"
          aria-label={language.t("vxs.vectorscope.model.change.aria")}
          title={language.t("vxs.vectorscope.model.change.tip")}
          onClick={props.onChange}
        >
          {language.t("vxs.vectorscope.model.change")}
        </VxsButton>
      </div>
      <dl>
        <Show when={choice().why}>{(why) => <Row label="vxs.vectorscope.model.why">{language.t(why())}</Row>}</Show>
        <Show when={choice().sends.length || choice().off}>
          <Row label="vxs.vectorscope.model.sends">
            <For
              each={choice().sends}
              fallback={
                <>
                  <span data-vxs-part="vs-ring" aria-hidden="true" />
                  <span>{language.t("vxs.vectorscope.local.off")}</span>
                </>
              }
            >
              {(sends) => <SendsChip sends={sends} />}
            </For>
          </Row>
        </Show>
        <Show when={choice().cost.length}>
          <Row label="vxs.vectorscope.model.cost">{cost()}</Row>
        </Show>
        <Row label="vxs.vectorscope.model.triage">{choice().triage ?? none()}</Row>
        <Row label="vxs.vectorscope.model.rules">
          <Show when={rules()} fallback={none()}>
            {(text) => (
              <>
                <span data-vxs-part="vs-rules" aria-hidden="true">
                  <Rules />
                </span>
                <span>{text()}</span>
              </>
            )}
          </Show>
        </Row>
      </dl>
      <p>
        {language.t("vxs.vectorscope.model.note")} {configured()}
      </p>
      <Show when={!choice().model}>
        <div data-vxs-part="vs-needs">
          <span aria-hidden="true">
            <Diamond />
          </span>
          <span>{language.t(choice().off ? "vxs.vectorscope.model.local" : "vxs.vectorscope.model.connect")}</span>
          <VxsButton
            size={24}
            data-vxs-part="vs-needs-change"
            title={language.t("vxs.vectorscope.model.change.tip")}
            onClick={props.onChange}
          >
            {language.t("vxs.vectorscope.model.change")}
          </VxsButton>
        </div>
      </Show>
      <For each={choice().notes}>
        {(note) => (
          <div data-vxs-part="vs-needs" data-note="">
            <span aria-hidden="true">
              <Diamond />
            </span>
            <span>{note}</span>
          </div>
        )}
      </For>
    </section>
  )
}

function SignIn(props: { state: VectorscopeState; signIn: OverviewProps["signIn"] }) {
  const language = useLanguage()
  const model = () => props.state.model
  const available = () => model().status()?.configured && githubApi()?.auth
  return (
    <section aria-label={language.t("vxs.vectorscope.signIn.region")} data-vxs-part="vs-signin">
      <span data-vxs-part="vs-signin-tile" aria-hidden="true">
        <Lens size={20} />
      </span>
      <h2>{language.t("vxs.vectorscope.signIn.title")}</h2>
      <p>{language.t("vxs.vectorscope.signIn.detail")}</p>
      <Show
        when={available() && props.signIn.started}
        fallback={
          <div data-vxs-part="vs-signin-box">
            <p>{language.t(available() ? "vxs.vectorscope.signIn.intro" : "vxs.vectorscope.signIn.unavailable")}</p>
            <div>
              <Show when={available()}>
                <VxsButton kind="primary" data-vxs-part="vs-connect" onClick={props.signIn.start}>
                  {language.t("vxs.vectorscope.signIn")}
                </VxsButton>
              </Show>
              <VxsButton kind="ghost" onClick={props.signIn.dismiss}>
                {language.t("vxs.vectorscope.signIn.notNow")}
              </VxsButton>
            </div>
          </div>
        }
      >
        <div data-vxs-part="vs-signin-device">
          <GithubDeviceSignIn
            intro={language.t("vxs.vectorscope.signIn.intro")}
            autoStart
            closeLabel={language.t("vxs.vectorscope.signIn.notNow")}
            onConnected={() => {
              props.signIn.done()
              void model().refresh(props.state.repository())
            }}
            onClose={props.signIn.dismiss}
          />
        </div>
      </Show>
    </section>
  )
}

function RecentRuns(props: { state: VectorscopeState; runs: VectorscopeRun[]; now: number; signedOut: boolean }) {
  const language = useLanguage()
  const [chosen, setChosen] = createSignal<"all" | "pulls" | "changes">("all")
  const filter = () => (props.signedOut && chosen() === "pulls" ? "all" : chosen())
  const shown = () =>
    props.runs.filter((run) => filter() === "all" || (filter() === "pulls" ? run.pr !== undefined : run.changes))
  return (
    <>
      <div data-vxs-part="vs-section-head">
        <h2>{language.t("vxs.vectorscope.runs")}</h2>
        <span data-vxs-part="vs-gap" />
        <VxsSegmented
          aria-label={language.t("vxs.vectorscope.runs.from")}
          value={filter()}
          onChange={(value) => setChosen(value as "all" | "pulls" | "changes")}
        >
          <VxsSegmentedItem value="all" title={language.t("vxs.vectorscope.runs.all.tip")}>
            {language.t("vxs.vectorscope.runs.all")}
          </VxsSegmentedItem>
          <VxsSegmentedItem
            value="pulls"
            disabled={props.signedOut}
            title={language.t(props.signedOut ? "vxs.vectorscope.runs.pulls.off" : "vxs.vectorscope.runs.pulls.tip")}
          >
            {language.t("vxs.vectorscope.pulls")}
          </VxsSegmentedItem>
          <VxsSegmentedItem value="changes" title={language.t("vxs.vectorscope.runs.changes.tip")}>
            {language.t("vxs.vectorscope.changes")}
          </VxsSegmentedItem>
        </VxsSegmented>
      </div>
      <div data-vxs-part="vs-box">
        <For
          each={shown()}
          fallback={
            <p data-vxs-part="vs-empty">
              {language.t(props.runs.length ? "vxs.vectorscope.runs.none" : "vxs.vectorscope.runs.never")}
            </p>
          }
        >
          {(run) => <RunRow state={props.state} run={run} now={props.now} />}
        </For>
      </div>
      <p data-vxs-part="vs-foot">{language.t("vxs.vectorscope.runs.kept", { count: RUNS_KEPT })}</p>
    </>
  )
}

function RunRow(props: { state: VectorscopeState; run: VectorscopeRun; now: number }) {
  const language = useLanguage()
  const waiting = useWaiting(() => props.state)
  const run = () => props.run
  const wait = () => (props.run.pr || props.run.changes ? waiting(props.run.pr?.number ?? 0) : undefined)
  const count = (one: VxsKey, many: VxsKey, value: number) =>
    value ? [language.t(value === 1 ? one : many, { count: value })] : []
  const found = () => {
    const counts = run().counts
    if (!counts) return []
    const words = [
      ...count("vxs.vectorscope.runs.blocking", "vxs.vectorscope.runs.blocking", counts.blocking),
      ...count("vxs.vectorscope.runs.concern", "vxs.vectorscope.runs.concerns", counts.concern),
      ...count("vxs.vectorscope.runs.nit", "vxs.vectorscope.runs.nits", counts.nit),
    ]
    return words.length ? words : [language.t("vxs.vectorscope.runs.clean")]
  }
  const parts = (): JSX.Element[] => [
    ...(run().model ? [<span>{run().model}</span>] : []),
    ...(run().sends.length
      ? run().sends.map((sends) => <SendsChip sends={sends} />)
      : [<span>{language.t("vxs.vectorscope.sends.nothing")}</span>]),
    ...(run().cost ? [<span>{run().cost}</span>] : []),
    ...(run().durationMs === undefined ? [] : [<span>{runDuration(run().durationMs!)}</span>]),
    ...found().map((text) => <span>{text}</span>),
  ]
  const detail = () => {
    const delta = run().delta
    return [
      run().origin ? run().origin!.text : language.t("vxs.vectorscope"),
      ...(delta
        ? [language.t("vxs.vectorscope.runs.again", { fixed: delta.fixed, open: delta.open, added: delta.added })]
        : []),
      ...(run().note ? [run().note!] : []),
    ].join(" · ")
  }
  const subject = () =>
    run().pr
      ? language.t("vxs.vectorscope.runs.pull", { number: run().pr!.number })
      : run().changes
        ? language.t("vxs.vectorscope.changes")
        : run().title
  const at = () => {
    const files = run().changes?.files
    if (files !== undefined)
      return files === 1
        ? language.t("vxs.vectorscope.runs.filesOne")
        : language.t("vxs.vectorscope.runs.files", { count: files })
    return run().pr?.head?.slice(0, 7)
  }

  // A run that names itself has no review here to open, so its row is not a button.
  const opens = () => Boolean(run().pr || run().changes)

  return (
    <Dynamic
      component={opens() ? "button" : "div"}
      type={opens() ? "button" : undefined}
      data-vxs-part="vs-run"
      data-component="vxs-vectorscope-row"
      data-focus-ring="inset"
      title={opens() ? (wait() ?? language.t("vxs.vectorscope.pulls.open.tip")) : undefined}
      aria-disabled={opens() && wait() ? "true" : undefined}
      onClick={() => {
        if (opens() && !wait()) void props.state.openRun(run())
      }}
    >
      <span data-vxs-part="vs-run-verdict">
        <VerdictChip verdict={run().verdict} />
      </span>
      <span data-vxs-part="vs-run-lines">
        <span data-vxs-part="vs-run-subject">
          <span>{subject()}</span>
          <Show when={at()}>{(text) => <span>{text()}</span>}</Show>
        </span>
        <span data-vxs-part="vs-run-parts">
          <For each={parts()}>
            {(part, index) => (
              <>
                <Show when={index()}>
                  <span aria-hidden="true" data-vxs-part="vs-between">
                    ·
                  </span>
                </Show>
                {part}
              </>
            )}
          </For>
        </span>
        <span data-vxs-part="vs-run-detail">
          <Show when={run().origin?.code}>{(code) => <code>{code()}</code>}</Show>
          <span>{detail()}</span>
        </span>
      </span>
      <span data-vxs-part="vs-run-time">
        <span title={runMoment(run().at, props.now)}>{runAge(run().at, props.now)}</span>
        <Show when={opens()}>
          <span aria-hidden="true">
            <ChevronRight />
          </span>
        </Show>
      </span>
    </Dynamic>
  )
}

function PullTable(props: { state: VectorscopeState; now: number }) {
  const language = useLanguage()
  const model = () => props.state.model
  return (
    <>
      <div data-vxs-part="vs-section-head" data-plain="">
        <h2>{language.t("vxs.vectorscope.pulls")}</h2>
        <span>{model().list().length}</span>
      </div>
      <div data-vxs-part="vs-box" data-wide="">
        <div>
          <For each={model().list()}>{(pr) => <PullTableRow state={props.state} pr={pr} now={props.now} />}</For>
        </div>
      </div>
    </>
  )
}

function PullTableRow(props: { state: VectorscopeState; pr: PullRequest; now: number }) {
  const language = useLanguage()
  const waiting = useWaiting(() => props.state)
  const wait = () => waiting(props.pr.number)
  const last = () => props.state.history().find((run) => run.pr?.number === props.pr.number)
  const reviewed = () => last() !== undefined || props.state.model.reviewRun()?.subject === props.pr.number
  return (
    <div data-vxs-part="vs-pull" data-draft={props.pr.isDraft ? "" : undefined}>
      <span data-vxs-part="vs-pull-glyph" aria-hidden="true">
        <Pull />
      </span>
      <span data-vxs-part="vs-pull-lines">
        <span data-vxs-part="vs-pull-name" title={props.pr.title}>
          {props.pr.title}
        </span>
        <span data-vxs-part="vs-pull-facts">
          <span>
            #{props.pr.number} · {props.pr.isDraft ? `${language.t("vxs.vectorscope.pulls.draft")} · ` : ""}
            {authorOf(props.pr)} ·{" "}
          </span>
          <Diff additions={props.pr.additions} deletions={props.pr.deletions} />
          <span>
            {" · "}
            {props.pr.changedFiles === 1
              ? language.t("vxs.vectorscope.pulls.filesOne")
              : language.t("vxs.vectorscope.pulls.files", { count: props.pr.changedFiles })}
          </span>
        </span>
      </span>
      <span>
        <Decision decision={props.pr.reviewDecision} />
      </span>
      <span data-vxs-part="vs-pull-last">
        <VerdictChip verdict={last()?.verdict ?? "not-reviewed"} />
        <Show when={last()}>{(run) => <span>{runAge(run().at, props.now)}</span>}</Show>
      </span>
      <span data-vxs-part="vs-pull-action">
        <Show
          when={reviewed()}
          fallback={
            <VxsButton
              kind="primary"
              size={24}
              data-vxs-part="vs-pull-review"
              aria-label={language.t("vxs.vectorscope.pulls.review.aria", { number: props.pr.number })}
              aria-disabled={wait() ? "true" : undefined}
              title={wait() ?? language.t("vxs.vectorscope.pulls.review.tip")}
              onClick={() => {
                if (!wait()) void props.state.reviewPullRequest(props.pr.number)
              }}
            >
              <Lens size={14} stroke={2} />
              {language.t("vxs.vectorscope.pulls.review")}
            </VxsButton>
          }
        >
          <VxsButton
            size={24}
            data-vxs-part="vs-pull-open"
            aria-label={language.t("vxs.vectorscope.pulls.open.aria", { number: props.pr.number })}
            aria-disabled={wait() ? "true" : undefined}
            title={wait() ?? language.t("vxs.vectorscope.pulls.open.tip")}
            onClick={() => {
              if (!wait()) void props.state.openPullRequest(props.pr.number)
            }}
          >
            {language.t("vxs.vectorscope.pulls.open")}
          </VxsButton>
        </Show>
      </span>
    </div>
  )
}

function AutomaticCard(props: { state: VectorscopeState; agents: ReturnType<typeof useAgentsStatus> }) {
  const language = useLanguage()
  const status = () => props.agents.state.status
  const on = () => (status() ? automaticReviews(status()!).on : false)
  return (
    <div data-vxs-part="vs-automatic">
      <span data-vxs-part={on() ? "vs-dot" : "vs-ring"} data-on={on() ? "" : undefined} aria-hidden="true" />
      <span data-vxs-part="vs-automatic-name">{language.t("vxs.vectorscope.automatic")}</span>
      <span data-vxs-part="vs-automatic-words">
        <AutomaticWords agents={props.agents} />
      </span>
      <span data-vxs-part="vs-gap" />
      <Show when={status()?.workflow === "missing"}>
        <VxsButton kind="ghost" size={24} data-vxs-part="vs-link" onClick={() => void props.state.openAutomatic()}>
          {language.t("vxs.vectorscope.automatic.setUp")}
        </VxsButton>
      </Show>
      <Show when={status()?.workflow !== "missing" && status()?.url}>
        {(url) => (
          <VxsButton
            kind="ghost"
            size={24}
            data-vxs-part="vs-link"
            title={language.t("vxs.vectorscope.automatic.workflow.tip")}
            onClick={() => window.open(url(), "_blank")}
          >
            {language.t("vxs.vectorscope.automatic.workflow")}
          </VxsButton>
        )}
      </Show>
      <Show when={secretsUrl(status()?.repo)}>
        {(url) => (
          <VxsButton
            kind="ghost"
            size={24}
            data-vxs-part="vs-link"
            title={language.t("vxs.vectorscope.automatic.secrets.tip")}
            onClick={() => window.open(url(), "_blank")}
          >
            {language.t("vxs.vectorscope.automatic.secrets")}
            <External />
          </VxsButton>
        )}
      </Show>
    </div>
  )
}
