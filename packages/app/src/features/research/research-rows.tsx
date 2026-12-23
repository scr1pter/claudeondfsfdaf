import { For, Show, Suspense, createEffect, createMemo, createSignal, createUniqueId, type JSX } from "solid-js"
import type { Part, ToolPart } from "@vectordevai/sdk/v2/client"
import { useLanguage } from "@/context/language"
import { useSync } from "@/context/sync"
import { useSignature } from "@/signature/flag"
import { planCard } from "./research-model"
import {
  RESEARCHER,
  count,
  elapsed,
  reportSummary,
  researchTasks,
  researcherLanes,
  runGroups,
  type Lane,
  type RunGroup,
} from "./research-view"
import { ActivityRow, Finished, Note, Orbit, Queued, Stopped } from "./signature-parts"
import { useResearchRun } from "./use-research-run"

/**
 * The chat's rows of a research run in the Signature shell: the plan that started it, a lane for each researcher, the
 * judge, and one line for them all once the report is written. Every other part, and the old shell, draws `children`.
 */
export function ResearchRow(props: { part: Part; children: JSX.Element }) {
  const signature = useSignature()
  const tool = createMemo(() => {
    if (!signature() || props.part.type !== "tool") return undefined
    if (props.part.tool === "research_plan" || props.part.tool === "task") return props.part
    return undefined
  })
  return (
    <Show when={tool()} fallback={props.children}>
      {(part) => (
        <Show when={part().tool === "task"} fallback={<PlanRow part={part()}>{props.children}</PlanRow>}>
          <Show when={researchTasks(part()).length > 0} fallback={props.children}>
            <TaskRows part={part()}>{props.children}</TaskRows>
          </Show>
        </Show>
      )}
    </Show>
  )
}

/** The runs of one session, read from its messages. */
export function useRunGroups(sessionID: () => string) {
  const sync = useSync()
  return createMemo(() =>
    runGroups(
      (sync().data.message[sessionID()] ?? []).map((message) => ({
        parts: sync().data.part[message.id] ?? [],
        aborted: message.role === "assistant" && message.error?.name === "MessageAbortedError",
      })),
      (metadata) => planCard(metadata)?.plan,
    ),
  )
}

/** A run's researchers as lanes. Their own sessions are loaded so their site and their count are known. */
export function useLanes(group: () => RunGroup | undefined, load: () => boolean = () => true) {
  const sync = useSync()
  createEffect(() => {
    if (!load()) return
    for (const task of group()?.tasks ?? []) {
      if (task.kind === "researcher" && task.session) void sync().session.sync(task.session)
    }
  })
  return createMemo(() =>
    researcherLanes(group()?.tasks ?? [], (id) => {
      const messages = sync().data.message[id]
      if (!messages) return undefined
      const last = messages.findLast((message) => message.role === "assistant")
      return {
        parts: messages.flatMap((message) => sync().data.part[message.id] ?? []),
        working: sync().data.session_working(id),
        aborted: last?.role === "assistant" && last.error?.name === "MessageAbortedError",
      }
    }),
  )
}

// Nothing to draw. The row's own gap goes with it (signature.css).
const Folded = () => <div data-vxs-research="folded" hidden />

function PlanRow(props: { part: ToolPart; children: JSX.Element }) {
  const language = useLanguage()
  const metadata = () => ("metadata" in props.part.state ? (props.part.state.metadata ?? {}) : {})
  const plan = createMemo(() => planCard(metadata())?.plan)
  // The card above the message box is the plan while it waits for an answer.
  const waiting = () =>
    (props.part.state.status === "running" && !!metadata().card) || props.part.state.status === "pending"
  const started = () => metadata().approved === true && metadata().answer !== "status"
  const cancelled = () => props.part.state.status === "completed" && metadata().answer === "cancel"
  const at = () => (props.part.state.status === "completed" ? props.part.state.time.end : undefined)
  return (
    <Show when={!waiting()} fallback={<Folded />}>
      <Show
        when={started() && plan()}
        fallback={
          <Show when={cancelled()} fallback={props.children}>
            <Note>{language.t("vxs.research.plan.closed")}</Note>
          </Show>
        }
      >
        {(plan) => (
          <div data-vxs-research="row" title={at() ? new Date(at()!).toLocaleString(language.intl()) : undefined}>
            <ActivityRow
              icon="report"
              name={language.t("vxs.research.plan.title")}
              detail={[
                language.t("vxs.research.row.started"),
                plan().depth === "deep" ? "Deep" : "Focused",
                language.t(
                  plan().subquestions.length === 1
                    ? "vxs.research.row.subquestions.one"
                    : "vxs.research.row.subquestions.other",
                  { count: plan().subquestions.length },
                ),
              ].join(" · ")}
              end={at() ? clock(at()!, language.intl()) : undefined}
            />
          </div>
        )}
      </Show>
    </Show>
  )
}

function TaskRows(props: { part: ToolPart; children: JSX.Element }) {
  const groups = useRunGroups(() => props.part.sessionID)
  const group = createMemo(() => groups().find((item) => item.tasks.some((task) => task.partID === props.part.id)))
  return (
    <Show when={group()} fallback={props.children}>
      {(group) => <RunRows part={props.part} group={group()} />}
    </Show>
  )
}

function RunRows(props: { part: ToolPart; group: RunGroup }) {
  const language = useLanguage()
  const sync = useSync()
  const [open, setOpen] = createSignal(false)
  const listID = createUniqueId()
  const lanes = useLanes(
    () => props.group,
    () => !props.group.reported || open(),
  )
  const researchers = createMemo(() => props.group.tasks.filter((task) => task.kind === RESEARCHER))
  const own = createMemo(() => lanes().filter((lane) => lane.key.startsWith(`${props.part.id}:`)))
  const judge = createMemo(() =>
    props.group.tasks.find((task) => task.partID === props.part.id && task.kind === "judge"),
  )
  const judging = () => {
    const task = judge()
    return !!task && (task.status === "running" || task.status === "queued")
  }
  const first = () => researchers()[0]?.partID === props.part.id
  const last = () => researchers().at(-1)?.partID === props.part.id
  // A Deep plan has a judge at its end. Its row waits under the researchers until it has a session of its own.
  const expected = () =>
    last() && props.group.plan?.depth === "deep" && !props.group.tasks.some((task) => task.kind === "judge")
  const working = () => sync().data.session_working(props.part.sessionID)

  return (
    <Show
      when={props.group.reported}
      fallback={
        <Show when={own().length > 0 || judge()} fallback={<Folded />}>
          <div data-vxs-research="rows" data-live={working() ? "" : undefined}>
            <For each={own()}>{(lane) => <LaneRow lane={lane} halted={props.group.aborted} />}</For>
            <Show when={judge()}>
              <JudgeRow state={judging() ? "running" : "done"} />
            </Show>
            <Show when={expected() && (working() || props.group.aborted)}>
              <JudgeRow state={props.group.aborted ? "stopped" : "waiting"} />
            </Show>
          </div>
        </Show>
      }
    >
      <Show
        when={first()}
        fallback={
          <Show when={judging()} fallback={<Folded />}>
            <div data-vxs-research="rows" data-live>
              <JudgeRow state="running" />
            </div>
          </Show>
        }
      >
        <div data-vxs-research="rows">
          <button
            type="button"
            data-vxs-research="row"
            aria-expanded={open()}
            aria-controls={open() ? listID : undefined}
            title={language.t("vxs.research.row.done.show")}
            onClick={() => setOpen((value) => !value)}
          >
            <Suspense fallback={<SummaryLine group={props.group} detail={count(researchers().length, "researcher")} />}>
              <Summary sessionID={props.part.sessionID} group={props.group} lanes={researchers().length} />
            </Suspense>
          </button>
          <Show when={open()}>
            <div id={listID} data-slot="lanes">
              <For each={lanes()}>{(lane) => <LaneRow lane={lane} halted={false} />}</For>
            </div>
          </Show>
        </div>
      </Show>
    </Show>
  )
}

function Summary(props: { sessionID: string; group: RunGroup; lanes: number }) {
  const run = useResearchRun({ sessionID: () => props.sessionID, runID: () => props.group.runID })
  const detail = () => {
    const found = run.detail()
    if (!found) return count(props.lanes, "researcher")
    return reportSummary({ lanes: props.lanes, sources: found.sources, notes: found.notes })
  }
  return <SummaryLine group={props.group} detail={detail()} />
}

function SummaryLine(props: { group: RunGroup; detail: string }) {
  const language = useLanguage()
  const took = () =>
    props.group.start === undefined || props.group.end === undefined
      ? undefined
      : elapsed(props.group.end - props.group.start)
  return (
    <ActivityRow
      glyph={<Finished />}
      tone="ready"
      name={language.t("vxs.research.row.done.title")}
      detail={props.detail}
      end={took()}
    />
  )
}

function LaneRow(props: { lane: Lane; halted: boolean }) {
  const language = useLanguage()
  const live = () => !props.halted && (props.lane.state === "reading" || props.lane.state === "searching")
  const stopped = () => props.lane.state === "stopped" || (props.halted && props.lane.state !== "done")
  const detail = () => {
    if (props.halted && props.lane.state !== "done") return language.t("vxs.research.row.stoppedWithRun")
    if (props.lane.state === "stopped") return language.t("vxs.research.row.stopped")
    if (props.lane.state === "done") return props.lane.subquestion
    return [
      props.lane.state === "reading" && props.lane.host
        ? language.t("vxs.research.row.reading", { host: props.lane.host })
        : props.lane.state === "queued"
          ? language.t("vxs.research.row.queued")
          : props.lane.state === "failed"
            ? language.t("vxs.research.row.failed")
            : language.t("vxs.research.row.searching"),
      props.lane.subquestion,
    ].join(" · ")
  }
  const sources = () => {
    if (props.lane.sources === 0) return undefined
    return language.t(props.lane.sources === 1 ? "vxs.research.report.sources.one" : "vxs.research.report.sources.other", {
      count: props.lane.sources,
    })
  }
  return (
    <div data-vxs-research="row" data-state={stopped() ? "stopped" : props.lane.state}>
      <ActivityRow
        glyph={
          <Show
            when={live()}
            fallback={
              <Show when={props.lane.state === "done"} fallback={stopped() || props.lane.state === "failed" ? <Stopped size={12} /> : <Queued />}>
                <Finished />
              </Show>
            }
          >
            <Orbit size={12} />
          </Show>
        }
        tone={live() ? "running" : props.lane.state === "done" ? "ready" : undefined}
        name={props.lane.name}
        detail={detail()}
        end={sources()}
      />
    </div>
  )
}

function JudgeRow(props: { state: "waiting" | "running" | "done" | "stopped" }) {
  const language = useLanguage()
  return (
    <div data-vxs-research="row">
      <ActivityRow
        glyph={
          props.state === "running" ? (
            <Orbit size={12} />
          ) : props.state === "done" ? (
            <Finished />
          ) : props.state === "stopped" ? (
            <Stopped size={12} />
          ) : (
            <Queued />
          )
        }
        tone={props.state === "running" ? "running" : props.state === "done" ? "ready" : undefined}
        name={language.t("vxs.research.row.judge")}
        detail={language.t(
          props.state === "running"
            ? "vxs.research.row.judge.running"
            : props.state === "done"
              ? "vxs.research.row.judge.done"
              : props.state === "stopped"
                ? "vxs.research.row.stoppedWithRun"
                : "vxs.research.row.judge.waiting",
        )}
      />
    </div>
  )
}

/** "11:14". The row's tooltip has the whole date and time. */
function clock(at: number, locale: string) {
  return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" })
    .formatToParts(at)
    .filter((part) => part.type !== "dayPeriod")
    .map((part) => part.value)
    .join("")
    .trim()
}
