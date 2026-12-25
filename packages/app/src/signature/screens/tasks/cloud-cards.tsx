import { createEffect, createMemo, createSignal, For, on, onCleanup, Show, type JSX, type Setter } from "solid-js"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { useLanguage } from "@/context/language"
import { PlatformProvider, usePlatform, type HostedPlatform, type Platform } from "@/context/platform"
import {
  DialogHostedJobs,
  noticeText,
  queueChanges,
  useHostedActions,
  type HostedComputer,
} from "@/features/cloud/hosted/hosted-composer"
import {
  decodeJobs,
  handoffLine,
  sessionControls,
  sessionLine,
  SIZE_LABELS,
  stateLabel,
  takeoverLine,
  type HostedSession,
} from "@/features/cloud/hosted/hosted-model"
import { openDoor } from "@/signature/frame/doors"
import { settled } from "@/features/cloud/hosted/hosted-pane-model"
import { onePress } from "@/features/cloud/hosted/signature-hosted-bar"
import { signatureSample } from "@/signature/data/sample"
import { oneClick } from "@/utils/one-press"
import { StatusGlyph } from "./glyphs"
import { From } from "./hands-card"
import { duration } from "./model"

/**
 * Dev builds only: a web build has no account bridge, so with the board's sample seeded the cloud card reads a stand-in
 * that answers the same requests. In production, and with no sample, the platform passes through as it is.
 */
export function CloudPlatform(props: { children: JSX.Element }) {
  const platform = usePlatform()
  const sample = signatureSample().tasks?.hosted
  if (!sample) return <>{props.children}</>
  const answer = <T,>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), sample.delay ?? 0))
  // A stopped computer saves its disk first: the first status after Stop says so, and the next one that it has ended.
  const stops = new Map<string, number>()
  const status = () => ({
    ...sample.status,
    sessions: (Array.isArray(sample.status.sessions) ? sample.status.sessions : []).map((session) => {
      const reads = stops.get(session.id)
      if (reads === undefined) return session
      stops.set(session.id, reads + 1)
      return { ...session, state: reads ? "ended" : "stopping" }
    }),
  })
  const cancelled = new Set<string>()
  const jobs = () => ({
    ...sample.jobs,
    jobs: (Array.isArray(sample.jobs.jobs) ? sample.jobs.jobs : []).map((job) =>
      cancelled.has(job.id) ? { ...job, state: "cancelled", reason: "cancelled" } : job,
    ),
  })
  const hosted: HostedPlatform = {
    request: (input) => {
      if (input.kind === "stop") stops.set(input.id, 0)
      if (input.kind === "cancel-job") cancelled.add(input.id)
      return answer({ ok: true, body: input.kind === "jobs" ? jobs() : input.kind === "status" ? status() : {} })
    },
    liveView: async () => ({ ok: true }),
    files: async () => ({ ok: true, ready: false }),
    open: async () => ({ ok: true }),
  }
  const plan = { signedIn: true, listed: ["computer", "overnight"], entitlements: { hosted: {}, overnight: {} } }
  const vectorAccount = {
    codium: () => answer(plan),
    status: () => answer({ authenticated: true, email: "you@example.com" }),
    onChange: () => () => undefined,
  }
  const value = { ...platform, hosted, vectorAccount } as unknown as Platform
  return <PlatformProvider value={value}>{props.children}</PlatformProvider>
}

/** A cloud computer the person stopped here, as it was when they pressed Stop. */
export type CloudStop = { session: HostedSession; at: number }

/**
 * One card per live cloud computer: today's bar above the composer (HostedBar) with its rules, as the board draws it.
 * One the person stopped here stays, and says so, once the service has ended it. The pane keeps `stops`: the cards go
 * with the last live computer.
 */
export function CloudCards(props: {
  computer: HostedComputer
  stops: readonly CloudStop[]
  onStops: Setter<CloudStop[]>
  onOpen: (sessionID: string) => void
}) {
  const language = useLanguage()
  const t = language.t
  const dialog = useDialog()
  const actions = useHostedActions(props.computer)
  // Signed out, or Vector Local on: nothing here could act on a computer, as in the bar.
  const live = () => (settled(props.computer.failure()) ? [] : props.computer.live())
  // The same computer, started again, has its own card.
  const over = () =>
    settled(props.computer.failure())
      ? []
      : props.stops.filter((stop) => !live().some((session) => session.computer === stop.session.computer))
  const ids = () => [...live().map((session) => session.id), ...over().map((stop) => stop.session.id)]
  const stop = async (session: HostedSession) => {
    const others = (all: CloudStop[]) => all.filter((item) => item.session.computer !== session.computer)
    if (session.mode !== "download") props.onStops((all) => [...others(all), { session, at: Date.now() }])
    await actions.stop(session)
    if (actions.notice(session.id)?.error) props.onStops(others)
  }
  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 1000)
  onCleanup(() => clearInterval(timer))

  // A plain signal, not a resource: a resource still loading would suspend the page's Suspense with the conversation.
  const [jobs, setJobs] = createSignal<NonNullable<ReturnType<typeof decodeJobs>>["jobs"]>([])
  const sessions = createMemo(() =>
    props.computer.overnight()
      ? [...live().map((session) => session.id + session.state), ...over().map((stop) => stop.session.id)].join()
      : "",
  )
  // The status is read again every few seconds while a computer runs; the queue follows it when a job starts or ends, and
  // what is queued or cancelled here.
  createEffect(
    on([sessions, queueChanges], ([running]) => {
      if (!running) return setJobs([])
      const read = { stale: false }
      onCleanup(() => (read.stale = true))
      void props.computer.request({ kind: "jobs" }).then((answer) => {
        if (read.stale) return
        setJobs((answer.ok && decodeJobs(answer.body)?.jobs.filter((job) => job.state === "queued")) || [])
      })
    }),
  )
  const queued = createMemo(() => {
    const list = jobs().toSorted((a, b) => a.deliverBy - b.deliverBy)
    const first = list[0]
    if (!first) return
    const at = new Date(first.deliverBy)
    return t(list.length === 1 ? "vxs.tasks.cloud.job" : "vxs.tasks.cloud.jobs", {
      count: list.length,
      time: `${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`,
    })
  })

  const tone = (session: HostedSession) => {
    if (session.handoff) return "waiting" as const
    if (session.state === "takeover") return "paused" as const
    return session.state === "stopping" || session.state === "ended" ? ("stopped" as const) : ("running" as const)
  }
  const word = (session: HostedSession) => {
    if (session.handoff) return t("vxs.tasks.needsYou")
    if (session.state === "starting") return t("vxs.tasks.cloud.starting")
    if (session.state === "stopping") return t("vxs.tasks.cloud.stopping")
    if (session.state === "wrapping") return t("vxs.tasks.cloud.saving")
    return session.mode === "download" ? t("computer.status.working") : stateLabel(session)
  }
  const meta = (session: HostedSession) => {
    const used = props.computer.status()?.hoursUsed
    return [
      ...(session.runningAt ? [duration(now() - session.runningAt)] : []),
      SIZE_LABELS[session.size],
      ...(used === undefined ? [] : [t("vxs.tasks.cloud.hours", { percent: Math.round(used * 100) })]),
    ].join(" · ")
  }

  const from = (session: HostedSession) => {
    const link = () => signatureSample().tasks?.hosted?.links?.[session.id]
    return (
      <Show when={session.title}>
        {(title) => <From title={title()} onOpen={link() ? () => props.onOpen(link()!) : undefined} />}
      </Show>
    )
  }
  const morning = () => (
    <Show when={queued()}>
      {(line) => (
        <button
          type="button"
          class="vxs-tasks-computer-jobs"
          data-component="vxs-tasks-button"
          onClick={() =>
            openDoor("cloud-jobs", { computer: props.computer }, () =>
              dialog.show(() => <DialogHostedJobs computer={props.computer} />),
            )
          }
        >
          {line()}
        </button>
      )}
    </Show>
  )

  return (
    <For each={ids()}>
      {(id, index) => (
        <Show
          when={live().find((session) => session.id === id)}
          fallback={
            <Show when={over().find((stop) => stop.session.id === id)}>
              {(stop) => {
                const title = () => t("vxs.tasks.cloud.title", { number: stop().session.computer })
                return (
                  <article
                    class="vxs-tasks-computer"
                    data-component="vxs-tasks-cloud"
                    data-tone="stopped"
                    aria-label={`${title()}, ${t("computer.status.stopped")}`}
                  >
                    <div class="vxs-tasks-computer-head">
                      <VxsIcon name="monitor" size={14} />
                      <h3>{title()}</h3>
                      <span class="vxs-tasks-computer-status" role="status">
                        <StatusGlyph status="stopped" />
                        {t("computer.status.stopped")}
                      </span>
                    </div>
                    {from(stop().session)}
                    <p class="vxs-tasks-computer-line">{t("vxs.tasks.cloud.stopped")}</p>
                    <p class="vxs-tasks-computer-meta">
                      {[
                        ...(stop().session.runningAt ? [duration(stop().at - stop().session.runningAt!)] : []),
                        SIZE_LABELS[stop().session.size],
                        t("vxs.tasks.cloud.stoppedByYou"),
                      ].join(" · ")}
                    </p>
                    <Show when={index() === 0}>{morning()}</Show>
                  </article>
                )
              }}
            </Show>
          }
        >
          {(session) => {
            const can = () => sessionControls(session())
            const armed = () => actions.confirming() === id
            const title = () => t("vxs.tasks.cloud.title", { number: session().computer })
            return (
              <article
                class="vxs-tasks-computer"
                data-component="vxs-tasks-cloud"
                data-tone={tone(session())}
                aria-label={`${title()}, ${word(session())}`}
              >
                <div class="vxs-tasks-computer-head">
                  <VxsIcon name="monitor" size={14} />
                  <h3>{title()}</h3>
                  <span class="vxs-tasks-computer-status" role="status">
                    <StatusGlyph status={tone(session())} />
                    {word(session())}
                  </span>
                </div>
                {/* A cloud session does not say which conversation started it yet, so the way there shows only when known. */}
                {from(session())}
                <p class="vxs-tasks-computer-line">{sessionLine(session())}</p>
                <Show
                  when={takeoverLine(session(), now())}
                  fallback={<p class="vxs-tasks-computer-meta">{meta(session())}</p>}
                >
                  {(line) => <p class="vxs-tasks-computer-second">{line()}</p>}
                </Show>
                <Show when={can().control ? actions.held(id) : undefined}>
                  {(line) => <p class="vxs-tasks-computer-second">{line()}</p>}
                </Show>
                <Show when={handoffLine(session().handoff)}>
                  {(line) => (
                    <p class="vxs-tasks-computer-alert" role="alert">
                      <StatusGlyph status="waiting" />
                      <span>{line()}</span>
                    </p>
                  )}
                </Show>
                <div class="vxs-tasks-computer-actions">
                  <Show when={can().watch}>
                    <VxsButton
                      kind="ghost"
                      size={24}
                      disabled={actions.busy(id)}
                      onKeyDown={onePress}
                      onClick={() => void actions.watch(session(), "view")}
                    >
                      {t("vxs.tasks.cloud.watch")}
                    </VxsButton>
                  </Show>
                  <Show when={can().takeover}>
                    <VxsButton
                      kind="primary"
                      size={24}
                      disabled={actions.busy(id)}
                      onKeyDown={onePress}
                      onClick={oneClick(() => void actions.takeover(session()))}
                    >
                      {t("vxs.tasks.cloud.takeOver")}
                    </VxsButton>
                  </Show>
                  <Show when={can().control}>
                    <VxsButton
                      kind="ghost"
                      size={24}
                      disabled={actions.busy(id)}
                      onKeyDown={onePress}
                      onClick={() => void actions.watch(session(), "control")}
                    >
                      {t(actions.held(id) ? "vxs.tasks.cloud.watch" : "vxs.tasks.cloud.openControl")}
                    </VxsButton>
                  </Show>
                  <Show when={can().release}>
                    <VxsButton
                      kind="primary"
                      size={24}
                      disabled={actions.busy(id)}
                      onKeyDown={onePress}
                      onClick={oneClick(() => void actions.release(session()))}
                    >
                      {t("vxs.tasks.cloud.giveBack")}
                    </VxsButton>
                  </Show>
                  <Show when={can().files}>
                    <VxsButton
                      kind="ghost"
                      size={24}
                      disabled={actions.busy(id)}
                      onKeyDown={onePress}
                      onClick={() => void actions.files(id)}
                    >
                      {t("vxs.tasks.cloud.files")}
                    </VxsButton>
                  </Show>
                  <Show when={can().stop}>
                    {/* One button for both presses, so the second lands on the element that has focus. */}
                    <VxsButton
                      kind={armed() ? "danger" : "ghost"}
                      size={24}
                      disabled={actions.stopping(id)}
                      onBlur={() => armed() && !actions.stopping(id) && actions.setConfirming(undefined)}
                      onKeyDown={onePress}
                      onClick={(event: MouseEvent) => {
                        if (!armed()) return actions.setConfirming(id)
                        // The second click of a double click is no answer: nobody has read the question yet.
                        if (event.detail > 1) return
                        void stop(session())
                      }}
                    >
                      {t(armed() ? "vxs.tasks.cloud.stopNow" : "vxs.tasks.stop")}
                    </VxsButton>
                  </Show>
                </div>
                <Show when={actions.notice(id)}>
                  {(shown) => (
                    <p class="vxs-tasks-notice" role="status" data-error={shown().error ? "" : undefined}>
                      {noticeText(shown())}
                    </p>
                  )}
                </Show>
                <Show when={index() === 0}>{morning()}</Show>
              </article>
            )
          }}
        </Show>
      )}
    </For>
  )
}
