import { For, Show, Suspense, createComputed, createEffect, createMemo, createRoot, createSignal, createUniqueId, on, onCleanup, type Accessor, type JSX } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import type { Part, ToolPart } from "@vectordevai/sdk/v2/client"
import { useLanguage } from "@/context/language"
import { useSync, type DirectorySync } from "@/context/sync"
import { useSignature } from "@/signature/flag"
import { planCard } from "./research-model"
import {
  count,
  elapsed,
  planNote,
  reportSummary,
  researchTasks,
  researcherLanes,
  runGroups,
  type Lane,
  type RunGroup,
  type RunTask,
} from "./research-view"
import { ActivityRow, Finished, Note, Orbit, Queued, Stopped } from "./signature-parts"
import { speakForResearch } from "./speaking"
import { stoppedHere } from "./use-research-browsers"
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

// The runs of the chats on screen, by the store they are read from: every row of a chat asks for the same ones.
type SharedRuns = { groups: Accessor<RunGroup[]>; users: number; dispose: () => void }
const shared = new WeakMap<object, Map<string, SharedRuns>>()

/** The runs of one session, read from its messages once for every row that asks, until the last of them is gone. */
export function useRunGroups(sessionID: () => string) {
  const sync = useSync()
  const groups = createMemo(() => {
    const id = sessionID()
    // `useSync` gives every row an accessor of its own; the repository's store behind them is one.
    const store = sync()
    const sessions = shared.get(store) ?? new Map<string, SharedRuns>()
    shared.set(store, sessions)
    const held = sessions.get(id) ?? createRoot((dispose) => ({ groups: readRunGroups(store, id), users: 0, dispose }))
    sessions.set(id, held)
    held.users++
    onCleanup(() => {
      held.users--
      if (held.users > 0) return
      sessions.delete(id)
      held.dispose()
    })
    return held.groups
  })
  return () => groups()()
}

function readRunGroups(store: DirectorySync, sessionID: string) {
  return createMemo(() =>
    runGroups(
      (store.data.message[sessionID] ?? []).map((message) => ({
        parts: store.data.part[message.id] ?? [],
        ...(message.role === "assistant" ? { turn: message.parentID } : { turn: message.id, sent: true }),
        ...(message.role === "assistant" && message.error
          ? { ending: message.error.name === "MessageAbortedError" ? ("stopped" as const) : ("failed" as const) }
          : {}),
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
  // A session is first read from its end only. The sources are counted in all of it, so the rest is read too.
  const asked = new Set<string>()
  const rest = (id: string): Promise<unknown> => {
    const history = sync().session.history
    if (!history.more(id) || history.loading(id)) return Promise.resolve()
    return history.loadMore(id).then(() => rest(id))
  }
  createEffect(() => {
    if (!load()) return
    const history = sync().session.history
    for (const task of group()?.tasks ?? []) {
      const id = task.kind === "researcher" ? task.session : undefined
      if (!id || !history.more(id) || history.loading(id) || asked.has(id)) continue
      asked.add(id)
      // One that could not be read stays asked, or it would be asked for ever.
      void rest(id).then(
        () => asked.delete(id),
        () => {},
      )
    }
  })
  // Reconciled by task, so one researcher's next page does not draw every row again.
  const [store, setStore] = createStore<{ lanes: Lane[] }>({ lanes: [] })
  createComputed(() =>
    setStore(
      "lanes",
      reconcile(
        researcherLanes(group()?.tasks ?? [], (id) => {
          const messages = sync().data.message[id]
          const working = sync().data.session_working(id)
          if (!messages) return working ? { parts: [], working, aborted: false, finished: false } : undefined
          const last = messages.findLast((message) => message.role === "assistant")
          return {
            parts: messages.flatMap((message) => sync().data.part[message.id] ?? []),
            working,
            aborted: last?.role === "assistant" && last.error?.name === "MessageAbortedError",
            finished: last?.role === "assistant" && !last.error && last.time.completed !== undefined,
            partial: !sync().session.history.complete(id),
          }
        }),
        { key: "key" },
      ),
    ),
  )
  return () => store.lanes
}

const SETTLE = 10_000

/**
 * True once a run has been idle for a while. A lead that has ended its turn is woken with what its background
 * researchers found up to five seconds after the last of them (HOLD in the engine's task/note-window.ts), and right
 * after a reload no session's status is known, so a run that is idle now has not ended yet.
 */
export function useSettled(idle: () => boolean) {
  const [settled, setSettled] = createSignal(false)
  createEffect(
    on(createMemo(idle), (idle) => {
      setSettled(false)
      if (!idle) return
      const timer = setTimeout(() => setSettled(true), SETTLE)
      onCleanup(() => clearTimeout(timer))
    }),
  )
  return settled
}

export const atWork = (lane: Lane) => lane.state === "reading" || lane.state === "searching" || lane.state === "queued"

// Nothing to draw. The row's own gap goes with it (signature.css).
const Folded = () => <div data-vxs-research="folded" hidden />

function PlanRow(props: { part: ToolPart; children: JSX.Element }) {
  const language = useLanguage()
  const sync = useSync()
  const groups = useRunGroups(() => props.part.sessionID)
  // With no researcher to say it under, the plan's own row says that the run broke.
  const broke = () => {
    const group = groups().find((item) => item.planID === props.part.id)
    if (!group || group.reported || group.tasks.length > 0) return false
    return group.ending === "failed" && !(group.current && sync().data.session_working(props.part.sessionID))
  }
  const metadata = () => ("metadata" in props.part.state ? (props.part.state.metadata ?? {}) : {})
  const plan = createMemo(() => planCard(metadata())?.plan)
  // The card above the message box is the plan while it waits for an answer.
  const waiting = () =>
    (props.part.state.status === "running" && !!metadata().card) || props.part.state.status === "pending"
  const started = () => metadata().approved === true && metadata().answer !== "status"
  const cancelled = () => props.part.state.status === "completed" && metadata().answer === "cancel"
  const note = () =>
    props.part.state.status === "completed" && metadata().answer === "steer"
      ? planNote(props.part.state.output)
      : undefined
  // The plan that came after the note waits above the message box.
  const revised = () =>
    (sync().data.message[props.part.sessionID] ?? [])
      .flatMap((message) => sync().data.part[message.id] ?? [])
      .some(
        (part) =>
          part.type === "tool" &&
          part.tool === "research_plan" &&
          part.id > props.part.id &&
          part.state.status === "running" &&
          !!part.state.metadata?.card,
      )
  const at = () => (props.part.state.status === "completed" ? props.part.state.time.end : undefined)
  return (
    <Show when={!waiting()} fallback={<Folded />}>
      <Show
        when={started() && plan()}
        fallback={
          <Show
            when={cancelled()}
            fallback={
              <Show when={note()} fallback={props.children}>
                {(note) => (
                  <div data-vxs-research="reply">
                    <div data-slot="note">{note()}</div>
                    <Show when={revised()}>
                      <p>{language.t("vxs.research.plan.revised")}</p>
                    </Show>
                  </div>
                )}
              </Show>
            }
          >
            <Note>{language.t("vxs.research.plan.closed")}</Note>
          </Show>
        }
      >
        {(plan) => (
          <div data-vxs-research="rows">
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
            <Show when={broke()}>
              <EndedRow />
            </Show>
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
  const here = createMemo(() => props.group.tasks.filter((task) => task.partID === props.part.id))
  const summed = createMemo(() => props.group.tasks.filter((task) => task.kind === "researcher" && task.covered))
  const judge = createMemo(() => here().find((task) => task.kind === "judge"))
  // The summary says what became of the judge. A run that Vector did alone has no summary, so the judge's row stays.
  const alone = () => !!judge() && summed().length === 0
  // Its rows fold into the summary once a report was written after it. Work done after the report keeps its own rows.
  const covered = () => here().every((task) => task.covered) && !alone()
  const lanes = useLanes(
    () => props.group,
    () => !covered() || open(),
  )
  const own = createMemo(() => lanes().filter((lane) => lane.key.startsWith(`${props.part.id}:`)))
  // The answer to another question is not this run's work.
  const working = () => !!props.group.current && sync().data.session_working(props.part.sessionID)
  const judging = () => judgeState(judge(), working())
  // The judge reads the report, so it comes after it.
  const judgeShown = () => !!judge() && (!props.group.reported || judging() === "running" || alone())
  const researchers = createMemo(() => props.group.tasks.filter((task) => task.kind === "researcher"))
  const last = () => !props.group.reported && researchers().at(-1)?.partID === props.part.id
  const ending = () => (working() ? undefined : props.group.ending)
  // A Deep plan has a judge at its end. Its row waits under the researchers until it has a session of its own.
  const live = () => lanes().some(atWork)
  const settled = useSettled(() => !working() && !live())
  const expected = () =>
    last() &&
    props.group.plan?.depth === "deep" &&
    !props.group.tasks.some((task) => task.kind === "judge") &&
    (!settled() || !!ending())
  const ended = () => last() && ending() === "failed"
  const lanesShown = () => own().length > 0 || judgeShown()
  speakForResearch(() => !covered() && lanesShown() && (working() || live()))

  return (
    <Show
      when={covered()}
      fallback={
        <Show when={lanesShown()} fallback={<Folded />}>
          <div data-vxs-research="rows" data-live={working() || live() ? "" : undefined}>
            <For each={own()}>{(lane) => <LaneRow lane={lane} />}</For>
            <Show when={judgeShown()}>
              <JudgeRow state={judging()} />
            </Show>
            <Show when={expected()}>
              <JudgeRow state={ending() ? "halted" : "waiting"} />
            </Show>
            <Show when={ended()}>
              <EndedRow />
            </Show>
          </div>
        </Show>
      }
    >
      <Show when={summed()[0]?.partID === props.part.id} fallback={<Folded />}>
        <div data-vxs-research="rows">
          <button
            type="button"
            data-vxs-research="row"
            aria-expanded={open()}
            aria-controls={open() ? listID : undefined}
            title={language.t("vxs.research.row.done.show")}
            onClick={() => setOpen((value) => !value)}
          >
            <Suspense fallback={<SummaryLine group={props.group} detail={count(summed().length, "researcher")} />}>
              <Summary sessionID={props.part.sessionID} group={props.group} lanes={summed().length} />
            </Suspense>
          </button>
          <Show when={open()}>
            <div id={listID} data-slot="lanes">
              <For each={lanes().filter((lane) => summed().some((task) => task.key === lane.key))}>
                {(lane) => <LaneRow lane={lane} />}
              </For>
            </div>
          </Show>
        </div>
      </Show>
    </Show>
  )
}

type JudgeState = "waiting" | "running" | "done" | "halted" | "failed"

function judgeState(task: RunTask | undefined, working: boolean): JudgeState {
  if (!task || task.status === "failed" || task.status === "stopped") return task?.halted ? "halted" : "failed"
  if (task.status === "done") return "done"
  if (task.halted) return "halted"
  return working ? "running" : "failed"
}

/** The run broke before its report. What was read is still in Sources. */
function EndedRow() {
  const language = useLanguage()
  return (
    <div data-vxs-research="row" role="status">
      <ActivityRow
        glyph={<Stopped size={12} />}
        name={language.t("vxs.research.pane.halted")}
        detail={language.t("vxs.research.pane.failed.text")}
      />
    </div>
  )
}

function Summary(props: { sessionID: string; group: RunGroup; lanes: number }) {
  const run = useResearchRun({ sessionID: () => props.sessionID, runID: () => props.group.runID, only: true })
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

function LaneRow(props: { lane: Lane }) {
  const language = useLanguage()
  const live = () => props.lane.state === "reading" || props.lane.state === "searching"
  const over = () => props.lane.state === "stopped" || props.lane.state === "halted" || props.lane.state === "failed"
  const detail = () => {
    if (props.lane.state === "halted") return language.t("vxs.research.row.stoppedWithRun")
    if (props.lane.state === "stopped")
      return language.t(stoppedHere(props.lane.session) ? "vxs.research.row.stopped" : "vxs.research.row.stopped.other")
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
    <div data-vxs-research="row" data-state={props.lane.state}>
      <ActivityRow
        glyph={
          <Show
            when={live()}
            fallback={
              <Show when={props.lane.state === "done"} fallback={over() ? <Stopped size={12} /> : <Queued />}>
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

function JudgeRow(props: { state: JudgeState }) {
  const language = useLanguage()
  return (
    <div data-vxs-research="row">
      <ActivityRow
        glyph={
          props.state === "running" ? (
            <Orbit size={12} />
          ) : props.state === "done" ? (
            <Finished />
          ) : props.state === "halted" || props.state === "failed" ? (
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
              : props.state === "halted"
                ? "vxs.research.row.stoppedWithRun"
                : props.state === "failed"
                  ? "vxs.research.row.failed"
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
