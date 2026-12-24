// The panes beside an installed agent's conversation: Changes, with today's review and its finishing actions, and Run
// details, with what today's Activity view and workspace menu say.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { createEffect, createSignal, For, onCleanup, Show, type JSX } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { agentCostLabel } from "@/features/agents/agent-dashboard-model"
import { externalRuntimeModelName } from "@/features/agents/external-runtime-models"
import type { ExternalRuntime } from "@/features/agents/external-runtimes"
import { NativeDirectoryReview } from "@/features/connect/directory-review"
import type { AgentRecord, InstalledAgentHost } from "./host"
import { hasContext } from "./model"
import { Problem, RowArrow } from "./parts"

function PaneHead(props: { title: string; onClose: () => void }) {
  const language = useLanguage()
  return (
    <header data-slot="pane-head">
      <h2>{props.title}</h2>
      <VxsIconButton
        label={language.t("vxs.agentSession.pane.close", { name: props.title })}
        onClick={() => props.onClose()}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
        </svg>
      </VxsIconButton>
    </header>
  )
}

export function ChangesPane(props: {
  record: AgentRecord
  host: InstalledAgentHost
  name: string
  /** The file "Open diff" was pressed on. */
  focus: string | undefined
  onClose: () => void
}) {
  const language = useLanguage()
  const platform = usePlatform()
  const [body, setBody] = createSignal<HTMLElement>()
  const running = () => props.host.running(props.record)
  const settled = () => props.record.mergeState === "none" && !running()
  const label = (key: string, armed: string, rest: string) =>
    props.host.armed(`${key}-${props.record.id}`) ? armed : rest
  const confirm = (key: string, run: () => void) => props.host.confirm(`${key}-${props.record.id}`, run, props.record)

  // The review has no anchors of its own: each file is a section that names its path.
  createEffect(() => {
    const path = props.focus
    const root = body()
    if (!path || !root) return
    const frame = requestAnimationFrame(() =>
      [...root.querySelectorAll("section")]
        .find((section) => [...section.querySelectorAll("span")].some((span) => span.textContent?.trim() === path))
        ?.scrollIntoView({ block: "start" }),
    )
    onCleanup(() => cancelAnimationFrame(frame))
  })

  return (
    <>
      <PaneHead title={language.t("vxs.header.changes")} onClose={props.onClose} />
      <div data-slot="pane-body" ref={setBody}>
        <Show when={props.record.validationReport}>
          {(report) => (
            <details data-vxs-agent="row">
              <summary>
                <span data-slot="title">{language.t("vxs.agentSession.checks")}</span>
                <span data-slot="result">
                  {report().hadChecks
                    ? language.t(report().passed ? "vxs.agentSession.checks.passed" : "vxs.agentSession.checks.failed")
                    : language.t("vxs.agentSession.checks.none")}
                </span>
                <span data-slot="space" />
                <RowArrow />
              </summary>
              <ul data-slot="steps">
                <For each={report().checks}>
                  {(check) => (
                    <li>
                      <span data-state={check.status} aria-hidden="true" />
                      {check.label}
                    </li>
                  )}
                </For>
              </ul>
            </details>
          )}
        </Show>
        <div data-slot="review">{props.host.review(() => props.record)}</div>
      </div>
      {/* Where the pane covers the message box, the reason shows here instead. */}
      <Problem text={props.host.problem(props.record.id)} />
      <footer data-slot="pane-foot">
        <NativeDirectoryReview
          workspaceID={props.record.id}
          directory={props.host.directory(props.record)}
          running={running()}
        />
        <span data-slot="where">
          {props.record.isolation === "git-worktree" ? props.record.gitBranch : props.record.isolatedPath}
        </span>
        <Show when={running()}>
          <VxsButton kind="secondary" size={24} onClick={() => props.host.stop(props.record.id)}>
            {language.t("vxs.agentSession.stop", { name: props.name })}
          </VxsButton>
        </Show>
        <Show when={props.record.pullRequestUrl}>
          {(url) => (
            <VxsButton kind="secondary" size={24} title={url()} onClick={() => platform.openLink(url())}>
              {language.t("vxs.agentSession.pr.view")}
            </VxsButton>
          )}
        </Show>
        <Show when={props.record.previewUrl}>
          {(url) => (
            <VxsButton kind="secondary" size={24} title={url()} onClick={() => platform.openLink(url())}>
              {language.t("vxs.agentSession.preview")}
            </VxsButton>
          )}
        </Show>
        <Show when={settled()}>
          <Show when={props.record.isolation === "git-worktree" && !props.record.pullRequestUrl}>
            <VxsButton
              kind="secondary"
              size={24}
              disabled={!props.record.changedFilesCount || props.host.finish.busy(props.record.id)}
              onClick={() => confirm("pr", () => props.host.finish.openPullRequest(props.record))}
            >
              {label("pr", language.t("vxs.agentSession.pr.confirm"), language.t("vxs.agentSession.pr.open"))}
            </VxsButton>
          </Show>
          <VxsButton
            kind="ghost"
            size={24}
            disabled={props.host.finish.stepping(props.record.id)}
            onClick={() => confirm("discard", () => props.host.finish.discard(props.record))}
          >
            {label("discard", language.t("vxs.agentSession.discard.confirm"), language.t("vxs.agentSession.discard"))}
          </VxsButton>
          <VxsButton
            kind="primary"
            size={24}
            disabled={!props.record.changedFilesCount || props.host.finish.busy(props.record.id)}
            onClick={() => confirm("merge", () => props.host.finish.merge(props.record))}
          >
            {props.host.finish.merging(props.record.id)
              ? language.t("vxs.agentSession.merge.busy")
              : label("merge", language.t("vxs.agentSession.merge.confirm"), language.t("vxs.agentSession.merge"))}
          </VxsButton>
        </Show>
      </footer>
    </>
  )
}

export function DetailsPane(props: {
  record: AgentRecord
  name: string
  ownership: string | undefined
  running: boolean
  onClose: () => void
}) {
  const language = useLanguage()
  const facts = () =>
    [
      { label: language.t("vxs.agentSession.details.agent"), value: props.name },
      {
        label: language.t("vxs.agentSession.details.model"),
        value: externalRuntimeModelName(props.record.runtime as ExternalRuntime, props.record.runtimeModel),
      },
      {
        label: language.t("vxs.agentSession.details.branch"),
        value:
          props.record.isolation === "git-worktree"
            ? props.record.gitBranch
            : language.t("vxs.agentSession.copyFolder"),
      },
      {
        label: language.t("vxs.agentSession.details.cost"),
        value: agentCostLabel({ ...props.record, running: props.running }),
      },
      { label: language.t("vxs.agentSession.details.risk"), value: props.record.riskLevel },
    ].filter((fact) => fact.value)
  return (
    <>
      <PaneHead title={language.t("vxs.agentSession.options.details")} onClose={props.onClose} />
      <div data-slot="pane-body">
        <dl data-slot="facts">
          <For each={facts()}>
            {(fact) => (
              <div>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            )}
          </For>
        </dl>
        <Show when={props.ownership}>
          <p data-slot="ownership">{props.ownership}</p>
        </Show>
        <Show when={hasContext(props.record)}>
          <section data-slot="lines" aria-label={language.t("vxs.agentSession.context")}>
            <header>
              <h3>{language.t("vxs.agentSession.context")}</h3>
              <span>
                {language.t("vxs.agentSession.context.size", {
                  files: (props.record.contextIndexedFiles ?? 0).toLocaleString(),
                  tokens: (props.record.contextTokenEstimate ?? 0).toLocaleString(),
                })}
              </span>
            </header>
            <p>{props.record.contextSummary || language.t("vxs.agentSession.context.detail", { name: props.name })}</p>
            <Show when={props.record.contextFiles?.length}>
              <pre>{props.record.contextFiles!.join("\n")}</pre>
            </Show>
          </section>
        </Show>
        <Lines
          title={language.t("vxs.agentSession.details.activity", { name: props.name })}
          lines={props.record.logs}
        />
        <Lines title={language.t("vxs.agentSession.details.terminal")} lines={props.record.terminalOutput} />
        <Show when={props.record.browserResults.length}>
          <Lines title={language.t("vxs.agentSession.details.browser")} lines={props.record.browserResults} />
        </Show>
      </div>
    </>
  )
}

function Lines(props: { title: string; lines: string[] }): JSX.Element {
  const language = useLanguage()
  return (
    <section data-slot="lines" aria-label={props.title}>
      <header>
        <h3>{props.title}</h3>
        <span>
          {props.lines.length === 1
            ? language.t("vxs.agentSession.details.events.one")
            : language.t("vxs.agentSession.details.events.many", { count: props.lines.length })}
        </span>
      </header>
      <Show when={props.lines.length} fallback={<p>{language.t("vxs.agentSession.details.none")}</p>}>
        <pre>{props.lines.join("\n")}</pre>
      </Show>
    </section>
  )
}
