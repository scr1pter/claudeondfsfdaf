import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { CodiumUsage } from "@vectordevai/core/codium-usage"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import type { BackgroundTasks } from "@/features/background-tasks/background-tasks"
import {
  AgentDetails,
  agentTooltip,
  cardDomID,
  domKey,
  failureText,
  modelTooltip,
  phaseDomID,
} from "@/features/background-tasks/background-tasks-pane"
import {
  elapsedMs,
  formatTokens,
  isLive,
  KIND_LABEL,
  modelEffortLabel,
  stageNotes,
  statusWord,
  waitingLabel,
  type TaskAgent,
  type TaskCard,
  type TaskStatus,
  type TaskWorkflowStage,
} from "@/features/background-tasks/subagent-model"
import { readyForReview, taskCost } from "@/features/background-tasks/task-board-model"
import { showToast } from "@/utils/toast"
import { oneClick } from "@/utils/one-press"
import { Dot, Marks, StatusGlyph } from "./glyphs"
import { countsOf, duration, inlineQuestion, kindOf, segments, stageCounts, type Phase } from "./model"

const MAX_ROWS = 12

/** A card of the pane: live under Running, compact under Finished until its title opens it. */
export function TaskCardView(props: {
  card: TaskCard & { phases: Phase[] }
  finished: boolean
  /** Mounted after the pane's first render: plays the entry animation once. */
  fresh: boolean
  tasks: BackgroundTasks
  open: boolean
  onToggle: () => void
  phase: (phase: Phase) => { open: boolean; toggle: () => void }
}) {
  const language = useLanguage()
  const t = language.t
  const id = () => cardDomID(props.card.key)
  const [entering, setEntering] = createSignal(props.fresh)
  const [stopping, setStopping] = createSignal(false)
  const [promoting, setPromoting] = createSignal(false)
  const counts = () => countsOf(props.card)
  const single = () =>
    !props.card.runID && props.card.agents.length === 1 && props.card.phases.length === 1
      ? props.card.agents[0]
      : undefined
  const promotable = () => (props.card.live ? props.tasks.promotable(props.card.agents) : [])
  const canStop = () =>
    props.card.agents.some((agent) => isLive(agent.status) && (agent.task?.controls.stop ?? !!agent.sessionID))
  const waiting = () => props.card.agents.find((agent) => agent.status === "waiting" && agent.sessionID)
  const review = () => readyForReview(props.card)
  const failure = () =>
    props.card.status === "failed" ? props.card.agents.find((agent) => agent.status === "failed")?.error : undefined
  /** For its first minute, a helper that was resumed says so in place of its time. */
  const resumed = () =>
    props.card.live &&
    props.card.agents.some((agent) => props.tasks.now() - (agent.interrupted?.resumedAt ?? 0) < 60_000)
  const mixed = () => new Set(props.card.agents.map((agent) => agent.status)).size > 1
  const stop = async () => {
    if (stopping()) return
    setStopping(true)
    await props.tasks.stop(props.card).finally(() => setStopping(false))
  }
  const promote = async () => {
    if (promoting()) return
    setPromoting(true)
    await props.tasks.promote(props.card.agents).finally(() => setPromoting(false))
  }

  return (
    <article
      class="vxs-tasks-card"
      id={id()}
      tabIndex={-1}
      data-status={props.card.status}
      data-finished={props.finished ? "" : undefined}
      data-new={entering() ? "" : undefined}
      aria-labelledby={`${id()}-title`}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) setEntering(false)
      }}
    >
      <div class="vxs-tasks-card-head">
        <h4 id={`${id()}-title`} title={props.card.title}>
          <Show when={props.finished} fallback={props.card.title}>
            <button
              type="button"
              data-component="vxs-tasks-button"
              class="vxs-tasks-card-toggle"
              aria-expanded={props.open}
              onClick={() => props.onToggle()}
            >
              {props.card.title}
            </button>
          </Show>
        </h4>
        <Show
          when={props.card.live}
          fallback={
            <span class="vxs-tasks-card-status">
              <StatusGlyph status={props.card.status} />
              {props.card.status === "done" && review() ? t("vxs.tasks.ready") : statusWord(props.card.status)}
            </span>
          }
        >
          <button
            type="button"
            class="vxs-tasks-stop"
            data-component="vxs-tasks-button"
            aria-label={t("vxs.tasks.stopTask", { title: props.card.title })}
            title={t("vxs.tasks.stop")}
            aria-busy={stopping()}
            disabled={stopping() || !canStop()}
            onClick={oneClick(() => void stop())}
          />
        </Show>
      </div>
      <p class="vxs-tasks-meta">
        <span data-part="kind">{kindOf(props.card)}</span>
        <Show when={waiting()}>
          {(agent) => (
            <>
              <Dot />
              <button
                type="button"
                data-component="vxs-tasks-button"
                data-part="attention"
                aria-label={t("vxs.tasks.respond", { title: agent().title })}
                onClick={() => props.tasks.openAgent(agent())}
              >
                {t("vxs.tasks.needsYou")}
              </button>
            </>
          )}
        </Show>
        <Show when={review()}>
          {(agent) => (
            <Show when={props.tasks.canOpenAgent(agent())}>
              <Dot />
              <button
                type="button"
                data-component="vxs-tasks-button"
                data-part="attention"
                aria-label={t("vxs.tasks.reviewTask", { title: agent().title })}
                onClick={() => props.tasks.openAgent(agent())}
              >
                {t("vxs.tasks.review")}
              </button>
            </Show>
          )}
        </Show>
        <Dot />
        <Show when={!resumed()} fallback={<span data-part="note">{t("vxs.tasks.resumed")}</span>}>
          <time>{duration(elapsedMs(props.card, props.tasks.now()))}</time>
        </Show>
        <Show when={props.finished && failure()}>
          {(note) => (
            <>
              <Dot />
              <span data-part="note" title={note()}>
                {note()}
              </span>
            </>
          )}
        </Show>
      </p>
      <Show when={!props.card.runID && (!props.finished || props.open) && counts()}>
        {(line) => (
          <p class="vxs-tasks-counts">
            {[t("vxs.tasks.helpers", { count: line().count }), line().spend].filter(Boolean).join(" · ")}
          </p>
        )}
      </Show>
      <Show when={promotable().length > 0}>
        <Show
          when={!props.tasks.promoteBlocked(props.card.agents)}
          fallback={<p class="vxs-tasks-counts">{t("backgroundTasks.promote.batchUnsupported")}</p>}
        >
          <VxsButton
            kind="secondary"
            size={24}
            class="vxs-tasks-promote"
            disabled={promoting()}
            aria-busy={promoting()}
            onClick={promote}
          >
            {t("backgroundTasks.promote")}
          </VxsButton>
        </Show>
      </Show>
      <Show
        when={!props.finished || props.open}
        fallback={
          <Show when={mixed()}>
            <Marks agents={props.card.agents} />
          </Show>
        }
      >
        <Show when={!props.card.runID} fallback={<Stages card={props.card} tasks={props.tasks} id={id()} />}>
          <Show when={props.card.description}>
            <p class="vxs-tasks-desc" title={props.card.description}>
              {props.card.description}
            </p>
          </Show>
          <Show
            when={!single()}
            fallback={
              <Single card={props.card} agent={single()!} tasks={props.tasks} {...props.phase(props.card.phases[0]!)} />
            }
          >
            <h5 id={`${id()}-phases`} class="vxs-tasks-phases-label">
              {t("vxs.tasks.phases")}
            </h5>
            <ol class="vxs-tasks-phases" aria-labelledby={`${id()}-phases`}>
              <For each={props.card.phases}>
                {(phase) => (
                  <PhaseBlock cardKey={props.card.key} phase={phase} tasks={props.tasks} {...props.phase(phase)} />
                )}
              </For>
            </ol>
          </Show>
        </Show>
      </Show>
    </article>
  )
}

/**
 * A card with one agent has no phases to show: its question, if it waits, then its mark. The mark opens the agent's
 * row and actions, which today's pane keeps in the one phase.
 */
function Single(props: {
  card: TaskCard
  agent: TaskAgent
  tasks: BackgroundTasks
  open: boolean
  toggle: () => void
}) {
  const language = useLanguage()
  const id = () => phaseDomID(props.card.key, props.card.phases[0]!.key)
  return (
    <>
      <Answer agent={props.agent} tasks={props.tasks} />
      <button
        type="button"
        id={id()}
        class="vxs-tasks-single"
        data-component="vxs-tasks-button"
        aria-expanded={props.open}
        aria-controls={`${id()}-body`}
        aria-label={language.t("vxs.tasks.showAgent", { title: props.agent.title })}
        onClick={() => props.toggle()}
      >
        <Marks agents={[props.agent]} />
        <VxsIcon name="chevron-down" size={12} />
      </button>
      <div id={`${id()}-body`} hidden={!props.open}>
        <Show when={props.open}>
          <HeldTable name={props.card.title} agents={[props.agent]} tasks={props.tasks} lone />
        </Show>
      </div>
    </>
  )
}

/** "Needs your answer · 3m" with Answer: a plain choice opens here, anything else in the subagent's conversation. */
export function Answer(props: { agent: TaskAgent; tasks: BackgroundTasks }) {
  const language = useLanguage()
  const t = language.t
  const sdk = useSDK()
  const sync = useSync()
  let box: HTMLDivElement | undefined
  const [state, setState] = createStore<{ open: boolean; sending: boolean; answer?: string; since?: number }>({
    open: false,
    sending: false,
  })
  const question = createMemo(() =>
    props.agent.sessionID ? inlineQuestion(props.agent, sync().data.question[props.agent.sessionID]) : undefined,
  )
  // A new question starts closed.
  createEffect(
    on(
      () => question()?.id,
      () => setState({ open: false, sending: false }),
      { defer: true },
    ),
  )
  const waiting = () => (props.agent.status === "waiting" ? props.agent.waiting : undefined)
  // The line about the last answer goes when the subagent asks again.
  createEffect(() => {
    const since = waiting()?.since
    if (since !== undefined && since !== state.since) setState("answer", undefined)
  })
  const reply = async (requestID: string, label: string) => {
    if (state.sending) return
    const since = waiting()?.since
    setState("sending", true)
    await sdk()
      .client.question.reply({ requestID, answers: [[label]] }, { throwOnError: true })
      .then(() => {
        // The pressed option goes away; its row keeps the focus instead of the page.
        const held =
          !document.activeElement || document.activeElement === document.body || !!box?.contains(document.activeElement)
        setState({ open: false, answer: label, since })
        if (held) box?.focus({ preventScroll: true })
      })
      .catch(() => {
        setState("sending", false)
        showToast({ variant: "error", title: t("vxs.tasks.answerFailed") })
      })
  }
  return (
    <div ref={(element) => (box = element)} class="vxs-tasks-answer-box" tabIndex={-1}>
      <Show
        when={waiting()}
        fallback={
          <Show when={state.answer}>
            {(answer) => (
              <p class="vxs-tasks-answered" role="status">
                {t("vxs.tasks.answered", { answer: answer() })}
              </p>
            )}
          </Show>
        }
      >
        <div class="vxs-tasks-answer">
          <span>{waitingLabel(waiting()!, props.tasks.now(), t)}</span>
          <VxsButton
            kind="secondary"
            size={24}
            aria-expanded={question() ? state.open : undefined}
            disabled={!question() && !props.tasks.canOpenAgent(props.agent)}
            onClick={() => (question() ? setState("open", !state.open) : props.tasks.openAgent(props.agent))}
          >
            {t("backgroundTasks.waiting.answer")}
          </VxsButton>
        </div>
        <Show when={!question() && waiting()?.summary}>{(summary) => <p class="vxs-tasks-desc">{summary()}</p>}</Show>
        <Show when={state.open && question()}>
          {(asked) => (
            <div class="vxs-tasks-question" role="group" aria-label={asked().text}>
              <p>{asked().text}</p>
              <div>
                <For each={asked().options}>
                  {(option) => (
                    <VxsButton
                      kind="secondary"
                      size={24}
                      title={option.description}
                      disabled={state.sending}
                      onClick={() => void reply(asked().id, option.label)}
                    >
                      {option.label}
                    </VxsButton>
                  )}
                </For>
              </div>
            </div>
          )}
        </Show>
      </Show>
    </div>
  )
}

function PhaseBlock(props: {
  cardKey: string
  phase: Phase
  tasks: BackgroundTasks
  open: boolean
  toggle: () => void
}) {
  const id = () => phaseDomID(props.cardKey, props.phase.key)
  return (
    <li class="vxs-tasks-phase" data-state={props.phase.status}>
      <Show
        when={props.phase.agents.length > 0}
        fallback={
          <>
            <p class="vxs-tasks-phase-fixed">
              <span data-part="name">{props.phase.name}</span>
              <span data-part="count">{props.phase.note}</span>
            </p>
            <Marks agents={[]} skipped />
          </>
        }
      >
        <button
          type="button"
          id={id()}
          class="vxs-tasks-phase-toggle"
          data-component="vxs-tasks-button"
          aria-expanded={props.open}
          aria-controls={`${id()}-body`}
          onClick={() => props.toggle()}
        >
          <span data-part="name">{props.phase.name}</span>
          <span data-part="count">
            {props.phase.done}/{props.phase.total}
          </span>
          <VxsIcon name="chevron-down" size={12} />
        </button>
        <Marks agents={props.phase.agents} />
        {/* By key: an answer stays with its subagent when the order changes. */}
        <For each={props.phase.agents.map((agent) => agent.key)}>
          {(key) => (
            <Show when={props.phase.agents.find((agent) => agent.key === key)}>
              {(agent) => <Answer agent={agent()} tasks={props.tasks} />}
            </Show>
          )}
        </For>
        <div id={`${id()}-body`} hidden={!props.open}>
          <Show when={props.open}>
            <HeldTable name={props.phase.name} agents={props.phase.agents} tasks={props.tasks} />
          </Show>
        </div>
      </Show>
    </li>
  )
}

/** Keeps the shown agents' sessions loaded while their rows are on screen. */
export function HeldTable(props: {
  name: string
  agents: readonly TaskAgent[]
  tasks: BackgroundTasks
  lone?: boolean
}) {
  props.tasks.hold(() => props.agents)
  return <AgentTable {...props} asked />
}

function AgentTable(props: {
  name: string
  agents: readonly TaskAgent[]
  tasks: BackgroundTasks
  /** The questions of these agents already have their row above the table. */
  asked?: boolean
  /** The card's only agent: nothing above the table gives its spend, so its line stays. */
  lone?: boolean
}) {
  const language = useLanguage()
  const [all, setAll] = createSignal(false)
  const rows = () => (all() ? props.agents : props.agents.slice(0, MAX_ROWS))
  return (
    <div class="vxs-tasks-agents">
      <table>
        <caption class="vxs-tasks-sr">{language.t("vxs.tasks.agentsIn", { name: props.name })}</caption>
        <colgroup>
          <col />
          <col data-col="model" />
          <col data-col="tokens" />
          <col data-col="time" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">{language.t("vxs.tasks.agent")}</th>
            <th scope="col">{language.t("vxs.tasks.model")}</th>
            <th scope="col">{language.t("vxs.tasks.tokens")}</th>
            <th scope="col">{language.t("vxs.tasks.time")}</th>
          </tr>
        </thead>
        <tbody>
          <For each={rows()}>
            {(agent) => (
              <>
                <tr data-status={agent.status}>
                  <td>
                    <button
                      type="button"
                      data-component="vxs-tasks-button"
                      class="vxs-tasks-agent"
                      title={agentTooltip(agent)}
                      aria-label={`Open ${agent.title} (${KIND_LABEL[agent.kind]}, ${statusWord(agent.status)})`}
                      disabled={!props.tasks.canOpenAgent(agent)}
                      onClick={() => props.tasks.openAgent(agent)}
                    >
                      <StatusGlyph status={agent.status} size={10} />
                      <span>{agent.title}</span>
                    </button>
                  </td>
                  <td title={modelTooltip(agent)}>
                    {modelEffortLabel(agent, language.t)?.replace(/^Codium (?=\S)/, "") ?? "—"}
                  </td>
                  <td>
                    {CodiumUsage.withCodium(
                      agent.tokens || !agent.codiumSteps ? formatTokens(agent.tokens) : undefined,
                      agent.codiumSteps,
                    )}
                  </td>
                  <td>
                    <time>{duration(elapsedMs(agent, props.tasks.now()))}</time>
                  </td>
                </tr>
                <tr>
                  {/* The line of today's details that repeats the row (its state, its question) is left out. */}
                  <td
                    colSpan={4}
                    data-details=""
                    data-quiet={agent.currentStep || props.lone ? undefined : ""}
                    data-asked={props.asked ? "" : undefined}
                  >
                    <AgentDetails agent={agent} tasks={props.tasks} />
                  </td>
                </tr>
              </>
            )}
          </For>
        </tbody>
      </table>
      <Show when={!all() && props.agents.length > MAX_ROWS}>
        <button type="button" data-component="vxs-tasks-button" class="vxs-tasks-more" onClick={() => setAll(true)}>
          {language.t("vxs.tasks.showMore", { count: props.agents.length - MAX_ROWS })}
        </button>
      </Show>
    </div>
  )
}

const stageStatus = (stage: TaskWorkflowStage): TaskStatus => {
  const total = stageCounts(stage).total
  if (stage.waiting > 0) return "waiting"
  if (stage.running > 0) return "running"
  if (stage.failed > 0) return "failed"
  return total > 0 && stage.done + stage.skipped >= total ? "done" : "pending"
}

/** A workflow run: a bar per stage from the run's progress, a stage's agents once opened, results and Resume. */
function Stages(props: { card: TaskCard; tasks: BackgroundTasks; id: string }) {
  const language = useLanguage()
  const t = language.t
  const run = () =>
    props.card.agents.find((agent) => agent.task?.workflow?.role === "run" || agent.workflow?.role === "run")
  const stages = () => run()?.task?.workflow?.stages ?? run()?.workflow?.stages ?? []
  const [open, setOpen] = createStore<Record<string, boolean>>({})
  const [resuming, setResuming] = createSignal(false)
  const [results, setResults] = createStore<{ shown: boolean; loading: boolean; text?: string; error?: string }>({
    shown: false,
    loading: false,
  })
  const anyOpen = createMemo(() => Object.values(open).some(Boolean))
  props.tasks.watchRun(() => (anyOpen() ? props.card.runID : undefined))
  const agents = (stage: TaskWorkflowStage) =>
    props.card.agents.filter(
      (agent) => agent.task?.workflow?.role === "agent" && agent.task.workflow.stage === stage.id,
    )
  const line = () => {
    const counts = run()?.task?.workflow?.agents ?? run()?.workflow?.agents
    return [
      t("backgroundTasks.workflow.stages"),
      ...(counts ? [t("backgroundTasks.workflow.agents", { launched: counts.launched, max: counts.max })] : []),
      taskCost(props.card.agents),
    ]
      .filter(Boolean)
      .join(" · ")
  }
  const resume = async () => {
    const current = run()
    if (!current || resuming()) return
    setResuming(true)
    await props.tasks.resumeRun(current).finally(() => setResuming(false))
  }
  const showResults = async () => {
    const current = run()
    const next = !results.shown
    setResults({ shown: next, error: undefined })
    if (!next || !current || results.loading) return
    setResults("loading", true)
    await props.tasks
      .inspect(current)
      .then((detail) => setResults("text", detail.output))
      .catch((error: unknown) => setResults("error", failureText(error)))
    setResults("loading", false)
  }
  const noAgents = (stage: TaskWorkflowStage) => {
    const runID = props.card.runID
    if (runID && props.tasks.runLoading(runID)) return t("backgroundTasks.workflow.loading")
    if (runID && props.tasks.runTruncated(runID) && stage.done + stage.failed + stage.running + stage.waiting > 0)
      return t("backgroundTasks.workflow.recentOnly")
    return t("backgroundTasks.workflow.noAgents")
  }
  return (
    <>
      <p id={`${props.id}-stages`} class="vxs-tasks-counts">
        {line()}
      </p>
      <Show when={run()?.task?.workflow?.stop?.message}>{(message) => <p class="vxs-tasks-desc">{message()}</p>}</Show>
      <ol class="vxs-tasks-phases" data-stages="" aria-labelledby={`${props.id}-stages`}>
        <For each={stages()}>
          {(stage) => {
            const body = () => `${props.id}-s-${domKey(stage.id)}`
            return (
              <li class="vxs-tasks-phase" data-stage="" data-state={stageStatus(stage)}>
                <button
                  type="button"
                  class="vxs-tasks-stage-toggle"
                  data-component="vxs-tasks-button"
                  aria-expanded={!!open[stage.id]}
                  aria-controls={body()}
                  onClick={() => setOpen(stage.id, !open[stage.id])}
                >
                  <span class="vxs-tasks-stage-row">
                    <span data-part="name">{stage.title}</span>
                    <span data-part="count">
                      {[`${stage.done}/${stage.total ?? "?"}`, ...stageNotes(stage, t)].join(" · ")}
                    </span>
                  </span>
                  <span class="vxs-tasks-segments" aria-hidden="true">
                    <For each={segments(stage)}>
                      {(segment) => <span data-status={segment.kind} style={{ "flex-grow": segment.grow }} />}
                    </For>
                  </span>
                </button>
                <div id={body()} hidden={!open[stage.id]}>
                  <Show when={open[stage.id]}>
                    <Show when={agents(stage).length > 0} fallback={<p class="vxs-tasks-idle">{noAgents(stage)}</p>}>
                      <AgentTable name={stage.title} agents={agents(stage)} tasks={props.tasks} />
                    </Show>
                  </Show>
                </div>
              </li>
            )
          }}
        </For>
      </ol>
      <div class="vxs-tasks-card-actions">
        <Show when={run()?.task}>
          <VxsButton kind="ghost" size={24} aria-expanded={results.shown} onClick={showResults}>
            {t("backgroundTasks.workflow.results")}
          </VxsButton>
        </Show>
        <Show when={run() && props.tasks.canResumeRun(run()!)}>
          <VxsButton kind="secondary" size={24} disabled={resuming()} aria-busy={resuming()} onClick={resume}>
            {resuming() ? t("backgroundTasks.workflow.resuming") : t("backgroundTasks.workflow.resume")}
          </VxsButton>
        </Show>
      </div>
      <Show when={results.shown}>
        <div class="vector-bg-tasks-inspect" aria-busy={results.loading}>
          <Show when={results.text}>
            <pre>{results.text}</pre>
          </Show>
          <Show when={results.error}>
            <p class="vxs-tasks-notice" data-error="" role="alert">
              {results.error}
            </p>
          </Show>
        </div>
      </Show>
    </>
  )
}
