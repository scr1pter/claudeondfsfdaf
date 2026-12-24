import { createEffect, createMemo, createSignal, For, on, onCleanup, Show, type JSX } from "solid-js"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { useLanguage } from "@/context/language"
import { PlatformProvider, usePlatform, type HostedPlatform, type Platform } from "@/context/platform"
import {
  DialogHostedJobs,
  noticeText,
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
  const hosted: HostedPlatform = {
    request: (input) => answer({ ok: true, body: input.kind === "jobs" ? sample.jobs : sample.status }),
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

/** One card per live cloud computer: today's bar above the composer (HostedBar) with its rules, as the board draws it. */
export function CloudCards(props: { computer: HostedComputer; onOpen: (sessionID: string) => void }) {
  const language = useLanguage()
  const t = language.t
  const dialog = useDialog()
  const actions = useHostedActions(props.computer)
  // Signed out, or Vector Local on: nothing here could act on a computer, as in the bar.
  const live = () => (settled(props.computer.failure()) ? [] : props.computer.live())
  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 1000)
  onCleanup(() => clearInterval(timer))

  // A plain signal, not a resource: a resource still loading would suspend the page's Suspense with the conversation.
  const [jobs, setJobs] = createSignal<NonNullable<ReturnType<typeof decodeJobs>>["jobs"]>([])
  const sessions = createMemo(() =>
    props.computer.overnight()
      ? live()
          .map((session) => session.id + session.state)
          .join()
      : "",
  )
  // The status is read again every few seconds while a computer runs; the queue follows it when a job starts or ends.
  createEffect(
    on(sessions, (running) => {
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

  return (
    <For each={live().map((session) => session.id)}>
      {(id, index) => (
        <Show when={live().find((session) => session.id === id)}>
          {(session) => {
            const can = () => sessionControls(session())
            const armed = () => actions.confirming() === id
            const link = () => signatureSample().tasks?.hosted?.links?.[id]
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
                <Show when={session().title}>
                  {(from) => <From title={from()} onOpen={link() ? () => props.onOpen(link()!) : undefined} />}
                </Show>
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
                        void actions.stop(session())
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
                <Show when={index() === 0 && queued()}>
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
              </article>
            )
          }}
        </Show>
      )}
    </For>
  )
}
