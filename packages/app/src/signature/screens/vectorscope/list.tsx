// The Overview's left column: filter, Overview, Your changes, the open pull requests, automatic reviews and checks.
import { createSignal, For, Match, Show, Switch } from "solid-js"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { useLanguage } from "@/context/language"
import type { useAgentsStatus } from "@/features/github-agents/use-status"
import { ESTIMATE_FILES } from "@/features/pull-requests/ai-review"
import { since, type CiRun, type PullRequest } from "@/features/pull-requests/pull-requests"
import { automaticReviews } from "./automatic"
import { CrossRing, Lens, Orbit, Pull, Rows, Search } from "./icons"
import { authorOf, Decision, Diff } from "./parts"
import type { VectorscopeState } from "./state"

export function VectorscopeList(props: {
  state: VectorscopeState
  agents: ReturnType<typeof useAgentsStatus>
  canAutomate: boolean
  onConnect: () => void
}) {
  const language = useLanguage()
  const state = () => props.state
  const model = () => props.state.model
  const [scrolled, setScrolled] = createSignal(false)
  const signedIn = () => model().status()?.authenticated === true
  const overview = () => state().page() === "overview" && state().row() === "overview"
  const changes = () =>
    state().row() === "changes" && (state().page() === "overview" || model().panel.view === "changes")

  // The two boards draw this column a little differently: beside one review the checks keep to its foot.
  const beside = () => state().page() === "detail"

  return (
    <div data-vxs-part="vs-list" data-beside={beside() ? "" : undefined}>
      <div
        data-vxs-part="vs-list-scroll"
        data-scrolled={scrolled() ? "" : undefined}
        role="region"
        aria-label={language.t("vxs.vectorscope.list")}
        onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 2)}
      >
        <div data-vxs-part="vs-filter">
          <span aria-hidden="true">
            <Search />
          </span>
          <input
            data-vxs-part="vs-field"
            type="search"
            autocomplete="off"
            spellcheck={false}
            aria-label={language.t("vxs.vectorscope.filter")}
            placeholder={language.t("vxs.vectorscope.filter.hint")}
            value={model().query()}
            onInput={(event) => model().setQuery(event.currentTarget.value)}
          />
        </div>

        <button
          type="button"
          data-vxs-part="vs-overview-row"
          data-component="vxs-vectorscope-row"
          data-focus-ring="inset"
          aria-current={overview() ? "true" : undefined}
          onClick={state().overview}
        >
          <span data-vxs-part="vs-row-glyph" aria-hidden="true">
            <Rows />
          </span>
          <span>{language.t("vxs.vectorscope.overview")}</span>
        </button>

        <Show when={state().props.onChanges}>
          <button
            type="button"
            data-vxs-part="vs-changes-row"
            data-component="vxs-vectorscope-row"
            data-focus-ring="inset"
            aria-current={changes() ? "true" : undefined}
            disabled={!state().repository()}
            onClick={() => void state().openChanges()}
          >
            <span data-vxs-part="vs-row-glyph" aria-hidden="true">
              <Lens size={16} />
            </span>
            <span data-vxs-part="vs-row-lines">
              <span>{language.t("vxs.vectorscope.changes")}</span>
              <span data-vxs-part="vs-row-line">
                <ChangesSummary state={state()} />
              </span>
            </span>
            <Show when={model().reviewRun()?.subject === "changes" && !model().estimate()}>
              <span data-vxs-part="vs-row-busy" title={language.t("vxs.vectorscope.changes.running")}>
                <Orbit />
              </span>
            </Show>
          </button>
        </Show>

        <Show when={signedIn() && !model().offGithub()}>
          <div data-vxs-part="vs-label">
            {language.t("vxs.vectorscope.pulls")}
            <span>{model().list().length}</span>
          </div>
          <For
            each={model().shown()}
            fallback={
              <p data-vxs-part="vs-list-note">
                {language.t(
                  model().query().trim()
                    ? "vxs.vectorscope.pulls.noMatch"
                    : model().busy() === "Loading pull requests…"
                      ? "vxs.vectorscope.pulls.loading"
                      : "vxs.vectorscope.pulls.empty",
                )}
              </p>
            }
          >
            {(pr) => <PullRow state={state()} pr={pr} />}
          </For>

          <Show when={props.canAutomate}>
            <div role="separator" data-vxs-part="vs-separator" />
            <AutomaticRow {...props} />
          </Show>

          <Show when={!beside()}>
            <div role="separator" data-vxs-part="vs-separator" />
            <Checks state={state()} />
          </Show>
        </Show>

        <Show when={signedIn() && model().offGithub()}>
          <div data-vxs-part="vs-signin-card">
            <div>{language.t("vxs.vectorscope.pulls")}</div>
            <p>{language.t("vxs.vectorscope.pulls.offGithub")}</p>
            <VxsButton
              size={24}
              data-vxs-part="vs-signin-button"
              onClick={() => void model().refresh(state().repository())}
            >
              {language.t("vxs.vectorscope.changes.check")}
            </VxsButton>
          </div>
        </Show>

        <Show when={model().status() && !signedIn()}>
          <div data-vxs-part="vs-signin-card">
            <div>{language.t("vxs.vectorscope.pulls")}</div>
            <p>{language.t("vxs.vectorscope.signIn.list")}</p>
            <VxsButton size={24} data-vxs-part="vs-signin-button" onClick={props.onConnect}>
              {language.t("vxs.vectorscope.signIn")}
            </VxsButton>
          </div>
        </Show>
      </div>
      <Show when={signedIn() && beside() && !model().offGithub()}>
        <div data-vxs-part="vs-list-foot">
          <div role="separator" data-vxs-part="vs-separator" />
          <Checks state={state()} />
        </div>
      </Show>
    </div>
  )
}

/** "3 uncommitted files · +84 −12", or why there is no count. A change long enough to ask first shows its files only. */
export function ChangesSummary(props: { state: VectorscopeState }) {
  const language = useLanguage()
  const model = () => props.state.model
  const changes = () => model().panel.changes
  return (
    <Switch fallback={language.t("vxs.vectorscope.changes.unknown")}>
      <Match when={!props.state.repository()}>{language.t("vxs.vectorscope.changes.noRepository")}</Match>
      <Match when={changes()?.files === 0}>{language.t("vxs.vectorscope.changes.none")}</Match>
      <Match when={changes()}>
        {(totals) => (
          <>
            <span>
              {totals().files === 1
                ? language.t("vxs.vectorscope.changes.files.one")
                : language.t("vxs.vectorscope.changes.files", { count: totals().files })}
            </span>
            <Show when={totals().files <= ESTIMATE_FILES}>
              <span> · </span>
              <Diff {...totals()} />
            </Show>
          </>
        )}
      </Match>
      <Match when={model().panel.checking}>{language.t("vxs.vectorscope.changes.checking")}</Match>
      <Match when={props.state.unread()}>{language.t("vxs.vectorscope.changes.unread")}</Match>
    </Switch>
  )
}

/** Why another pull request cannot be opened now, while a review is running. */
export function useWaiting(state: () => VectorscopeState) {
  const language = useLanguage()
  return (number: number) => {
    const run = state().model.reviewRun()
    if (!run || state().model.estimate() || run.subject === number) return undefined
    return run.subject === "changes"
      ? language.t("vxs.vectorscope.pulls.wait.changes")
      : language.t("vxs.vectorscope.pulls.wait.pr", { number: run.subject })
  }
}

function PullRow(props: { state: VectorscopeState; pr: PullRequest }) {
  const language = useLanguage()
  const waiting = useWaiting(() => props.state)
  const wait = () => waiting(props.pr.number)
  const current = () => props.state.page() === "detail" && props.state.model.selected()?.number === props.pr.number
  // While its own review runs, the open one has nowhere to go either.
  const still = () => Boolean(wait() || (current() && props.state.model.reviewRun() && !props.state.model.estimate()))
  return (
    <button
      type="button"
      data-vxs-part="vs-pull-row"
      data-component="vxs-vectorscope-row"
      data-focus-ring="inset"
      data-draft={props.pr.isDraft ? "" : undefined}
      aria-current={current() ? "true" : undefined}
      aria-disabled={still() ? "true" : undefined}
      title={wait()}
      onClick={() => {
        if (!still()) void props.state.openPullRequest(props.pr.number)
      }}
    >
      <span data-vxs-part="vs-pull-glyph" aria-hidden="true">
        <Pull />
      </span>
      <span data-vxs-part="vs-pull-lines">
        <span data-vxs-part="vs-pull-title">{props.pr.title}</span>
        <span data-vxs-part="vs-pull-meta">
          <Show
            when={props.state.page() === "detail"}
            fallback={
              <>
                <span>#{props.pr.number}</span>
                <Draft pr={props.pr} />
                <span>
                  · {authorOf(props.pr)} · {since(props.pr.updatedAt)}
                </span>
              </>
            }
          >
            <span>
              #{props.pr.number} · {authorOf(props.pr)} · {since(props.pr.updatedAt)}
            </span>
            <Draft pr={props.pr} />
          </Show>
        </span>
      </span>
      <span data-vxs-part="vs-pull-right">
        <span data-vxs-part="vs-counts">
          <Diff additions={props.pr.additions} deletions={props.pr.deletions} />
        </span>
        <Decision decision={props.pr.reviewDecision} />
      </span>
    </button>
  )
}

function Draft(props: { pr: PullRequest }) {
  const language = useLanguage()
  return (
    <Show when={props.pr.isDraft}>
      <span data-vxs-part="vs-draft">{language.t("vxs.vectorscope.pulls.draft")}</span>
    </Show>
  )
}

function AutomaticRow(props: { state: VectorscopeState; agents: ReturnType<typeof useAgentsStatus> }) {
  const language = useLanguage()
  const summary = () => (props.agents.state.status ? automaticReviews(props.agents.state.status) : undefined)
  return (
    <button
      type="button"
      data-vxs-part="vs-automatic-row"
      data-component="vxs-vectorscope-row"
      data-focus-ring="inset"
      title={language.t("vxs.vectorscope.automatic.tip")}
      aria-current={props.state.page() === "automatic" ? "true" : undefined}
      onClick={() => props.state.openAutomatic()}
    >
      <span data-vxs-part="vs-automatic-glyph" aria-hidden="true">
        <span data-vxs-part={summary()?.on ? "vs-dot" : "vs-ring"} data-on={summary()?.on ? "" : undefined} />
      </span>
      <span data-vxs-part="vs-row-lines">
        <span>{language.t("vxs.vectorscope.automatic")}</span>
        <span data-vxs-part="vs-row-line">
          <AutomaticWords agents={props.agents} />
        </span>
      </span>
    </button>
  )
}

export function AutomaticWords(props: { agents: ReturnType<typeof useAgentsStatus> }) {
  const language = useLanguage()
  return (
    <>
      {language.t(
        props.agents.state.status
          ? automaticReviews(props.agents.state.status).words
          : props.agents.state.loading
            ? "vxs.vectorscope.automatic.checking"
            : "vxs.vectorscope.automatic.unknown",
      )}
    </>
  )
}

function Checks(props: { state: VectorscopeState }) {
  const language = useLanguage()
  const model = () => props.state.model
  return (
    <section aria-label={language.t("vxs.vectorscope.checks")}>
      <div data-vxs-part="vs-checks-label">
        <span>{language.t("vxs.vectorscope.checks")}</span>
        <Show when={model().ciRuns()[0]}>{(run) => <span data-vxs-part="vs-checks-branch">{run().branch}</span>}</Show>
      </div>
      <Show when={model().ciNote()}>{(note) => <p data-vxs-part="vs-list-note">{note()}</p>}</Show>
      <Show when={!model().ciNote() && model().ciRuns().length === 0}>
        <p data-vxs-part="vs-list-note">{language.t("vxs.vectorscope.checks.none")}</p>
      </Show>
      <For each={model().ciRuns()}>{(run) => <CheckRow state={props.state} run={run} />}</For>
    </section>
  )
}

function CheckRow(props: { state: VectorscopeState; run: CiRun }) {
  const language = useLanguage()
  const model = () => props.state.model
  const name = () => `${props.run.workflow} · ${props.run.title}`
  const failed = () => props.run.conclusion === "failure"
  const opened = () => model().ciOpenRun() === props.run.id
  const reading = () => model().ciLoading() === props.run.id
  const result = () => (props.run.status === "completed" ? props.run.conclusion : "running")
  const words = () => props.run.conclusion || props.run.status

  return (
    <>
      <div data-vxs-part="vs-check" data-failed={failed() ? "" : undefined}>
        <span data-vxs-part="vs-dot" data-result={result()} aria-hidden="true" />
        <Show when={props.run.url} fallback={<span data-vxs-part="vs-check-name">{name()}</span>}>
          {(url) => (
            <a
              data-vxs-part="vs-check-name"
              href={url()}
              target="_blank"
              rel="noopener noreferrer"
              title={language.t("vxs.vectorscope.checks.open", { name: name() })}
            >
              {name()}
            </a>
          )}
        </Show>
        <Show when={!failed() || props.state.page() !== "detail"}>
          <span data-vxs-part="vs-check-words">{words()}</span>
        </Show>
        <Show when={failed()}>
          <button
            type="button"
            data-vxs-part="vs-quiet"
            aria-expanded={opened()}
            aria-label={language.t(
              opened() ? "vxs.vectorscope.checks.hide.aria" : "vxs.vectorscope.checks.inspect.aria",
              { name: name() },
            )}
            onClick={() => void model().inspectCiRun(props.run.id)}
          >
            {language.t(opened() ? "vxs.vectorscope.checks.hide" : "vxs.vectorscope.checks.inspect")}
          </button>
        </Show>
      </div>
      <Show when={opened() && (model().ciDetail() || reading())}>
        <div data-vxs-part="vs-check-log" role={reading() ? "status" : undefined}>
          <Show when={model().ciDetail()} fallback={<p>{language.t("vxs.vectorscope.checks.reading")}</p>}>
            {(detail) => (
              <>
                <For each={detail().steps.slice(0, 2)}>
                  {(step) => (
                    <>
                      <div data-vxs-part="vs-check-step">
                        <span aria-hidden="true">
                          <CrossRing />
                        </span>
                        {step.job} › {step.step} · {step.kind}
                      </div>
                      <pre tabindex="0">{step.excerpt}</pre>
                    </>
                  )}
                </For>
                <VxsButton
                  kind="tint"
                  size={24}
                  data-vxs-part="vs-check-copy"
                  onClick={() => {
                    void navigator.clipboard?.writeText(detail().prompt)
                    model().setCiPromptCopied(true)
                    setTimeout(() => model().setCiPromptCopied(false), 1_500)
                  }}
                >
                  {language.t(
                    model().ciPromptCopied() ? "vxs.vectorscope.checks.copied" : "vxs.vectorscope.checks.copy",
                  )}
                </VxsButton>
              </>
            )}
          </Show>
        </div>
      </Show>
    </>
  )
}
