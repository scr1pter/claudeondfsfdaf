// Done by Morning's jobs and their reports (U32; Codium board, view=jobs). The logic is today's (`useHostedJobs`):
// cancel, return the report to this conversation, approve (which opens the pull request; nothing is merged) and the
// recording's minutes.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogBody, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { useHostedJobs, type HostedComputer } from "@/features/cloud/hosted/hosted-composer"
import {
  jobReasonLine,
  jobStateLabel,
  queueLine,
  verdictLine,
  type HostedJob,
  type HostedReport,
} from "@/features/cloud/hosted/hosted-model"
import { onePress, typeset, useNow } from "@/features/cloud/hosted/signature-hosted-bar"
import { aim, moment } from "./codium-model"
import { held } from "@/utils/resource"

export default function Jobs(props: { computer: HostedComputer; close: () => void }) {
  const language = useLanguage()
  const work = useHostedJobs(props.computer)
  const answer = () => held(work.jobs)
  const list = createMemo(() => answer()?.jobs?.jobs ?? [])
  // Rows keep their place, and the keyboard its button, when an action reads the jobs again.
  const ids = createMemo(() => list().map((job) => job.id), [], {
    equals: (a, b) => a.length === b.length && a.every((id, index) => id === b[index]),
  })
  const line = () => {
    const value = answer()
    if (!value) return language.t("vxs.codium.jobs.loading")
    if (value.error) return typeset(value.error)
    if (!value.jobs) return language.t("vxs.codium.jobs.unreadable")
    const queue = queueLine(value.jobs)
    if (queue) return typeset(queue)
    return list().length === 0 ? language.t("vxs.codium.jobs.empty") : undefined
  }

  return (
    <VxsDialog open onOpenChange={(open) => !open && props.close()} width={560}>
      <div data-vxs-codium="jobs">
        <VxsDialogHeader
          title={language.t("vxs.codium.morning.title")}
          description={language.t("vxs.codium.jobs.about")}
          closeLabel={language.t("vxs.codium.close")}
          closeTitle={language.t("vxs.codium.close")}
        />
        <VxsDialogBody>
          <Show when={line()}>
            {(text) => (
              <p role="status" data-slot="note">
                {text()}
              </p>
            )}
          </Show>
          <Show when={ids().length > 0}>
            <ul data-slot="jobs">
              <For each={ids()}>
                {(id) => <JobCard computer={props.computer} work={work} job={list().find((job) => job.id === id)} />}
              </For>
            </ul>
          </Show>
        </VxsDialogBody>
      </div>
    </VxsDialog>
  )
}

function JobCard(props: {
  computer: HostedComputer
  work: ReturnType<typeof useHostedJobs>
  job: HostedJob | undefined
}) {
  const language = useLanguage()
  const now = useNow()
  let card: HTMLLIElement | undefined
  const [open, setOpen] = createSignal(false)
  // A job that left the list is drawn as it was until its card goes.
  const job = createMemo<HostedJob>((last) => props.job ?? last, props.job!)
  const connected = () =>
    props.computer.returned(job().id) || (held(props.computer.linked)?.some((item) => item.id === job().id) ?? false)
  const waiting = () => job().state === "queued" || job().state === "running"
  // A waiting or cancelled job already connected needs no button; one that is not (its queue answer was lost) can be
  // connected here.
  const returns = () =>
    Boolean(props.computer.sessionID()) &&
    ((!waiting() && job().state !== "cancelled") || (props.computer.linked.state !== "pending" && !connected()))
  const recorded = () => (job().recording?.until ?? 0) > now()
  const busy = () => props.work.busy(job().id) || undefined
  const minutes = () => (open() ? (props.work.recordings()[job().id] ?? []) : [])
  const problem = () => props.work.problems().find((item) => item.job === job().id)?.text

  // Cancelling takes the pressed button away: the keyboard stays with the job, not at the top of the page.
  createEffect(
    on([waiting, returns], () => document.activeElement === document.body && card?.focus({ preventScroll: true }), {
      defer: true,
    }),
  )

  const aims = () => {
    const at = aim(job(), now())
    return language.t("vxs.codium.jobs.aims", {
      time: at.date ? language.t("vxs.codium.jobs.on", { date: at.date, time: at.time }) : at.time,
    })
  }
  const line = () => {
    const report = job().report
    // The state already says it for a job the person cancelled.
    if (!report)
      return [jobStateLabel(job()), aims(), job().reason === "cancelled" ? undefined : jobReasonLine(job())]
        .filter(Boolean)
        .map((part) => typeset(part!))
        .join(" · ")
    const at = moment(report.submittedAt, now())
    return [
      jobStateLabel(job()),
      at.day === "other"
        ? language.t("vxs.codium.jobs.on", { date: at.date, time: at.time })
        : language.t(at.day === "today" ? "vxs.codium.jobs.today" : "vxs.codium.jobs.yesterday", { time: at.time }),
      ...(jobReasonLine(job()) ? [typeset(jobReasonLine(job())!)] : []),
    ].join(" · ")
  }

  return (
    <li ref={card} tabindex={-1} data-slot="job" data-state={job().state}>
      <div data-slot="head">
        <div>
          <div data-slot="title">{job().title ?? job().prompt.split("\n")[0]}</div>
          <div data-slot="line" title={job().report ? aims() : undefined}>
            {line()}
          </div>
        </div>
        <Show when={waiting()}>
          <VxsButton
            size={24}
            kind="ghost"
            title={language.t("vxs.codium.jobs.cancel.tip")}
            aria-disabled={busy()}
            onKeyDown={onePress}
            onClick={() => void props.work.cancel(job())}
          >
            {language.t("vxs.codium.jobs.cancel")}
          </VxsButton>
        </Show>
      </div>
      <Show when={job().report}>{(report) => <Report computer={props.computer} report={report()} />}</Show>
      <Show when={returns() || job().report?.pullRequest || recorded()}>
        <div data-slot="actions">
          <Show when={returns()}>
            <VxsButton
              size={24}
              kind="ghost"
              title={connected() ? undefined : language.t("vxs.codium.jobs.return.tip")}
              data-connected={connected() ? "" : undefined}
              aria-disabled={connected() || busy()}
              onKeyDown={onePress}
              onClick={() => !connected() && void props.work.returnHere(job())}
            >
              {language.t(connected() ? "vxs.codium.jobs.returned" : "vxs.codium.jobs.return")}
            </VxsButton>
          </Show>
          <Show when={job().report?.pullRequest}>
            <VxsButton
              size={24}
              kind="secondary"
              aria-disabled={busy()}
              onKeyDown={onePress}
              onClick={() => void props.work.approve(job())}
            >
              {language.t(job().approvedAt ? "vxs.codium.jobs.approved" : "vxs.codium.jobs.approve")}
            </VxsButton>
          </Show>
          <Show when={recorded()}>
            <VxsButton
              size={24}
              kind="ghost"
              title={language.t("vxs.codium.jobs.recording.tip")}
              aria-expanded={minutes().length > 0}
              aria-disabled={busy()}
              onKeyDown={onePress}
              onClick={() => {
                // The minutes' links end after a while, so opening them asks for new ones.
                if (minutes().length > 0) return setOpen(false)
                void props.work.recording(job()).then(() => setOpen(true))
              }}
            >
              {language.t("vxs.codium.jobs.recording")}
            </VxsButton>
          </Show>
        </div>
      </Show>
      <Show when={minutes().length > 0}>
        <div data-slot="minutes">
          <For each={minutes()}>
            {(segment) => (
              <button
                type="button"
                data-slot="link"
                title={language.t("vxs.codium.jobs.minute.tip")}
                onKeyDown={onePress}
                onClick={() => void props.computer.platform.hosted?.open({ kind: "recording", url: segment.url })}
              >
                {language.t("vxs.codium.jobs.minute", { n: segment.n })}
              </button>
            )}
          </For>
        </div>
      </Show>
      <Show when={problem()}>
        {(text) => (
          <p role="alert" data-slot="problem">
            {typeset(text())}
          </p>
        )}
      </Show>
    </li>
  )
}

function Report(props: { computer: HostedComputer; report: HostedReport }) {
  const language = useLanguage()
  return (
    <>
      <p data-slot="summary">{props.report.summary}</p>
      <div data-slot="verdict">{verdictLine(props.report)}</div>
      <Show when={props.report.results.length > 0}>
        <ul data-slot="results" aria-label={language.t("vxs.codium.jobs.criteria")}>
          <For each={props.report.results}>
            {(result) => (
              <li data-pass={result.pass ? "" : undefined}>
                <Mark pass={result.pass} />
                <span>
                  {language.t(result.pass ? "vxs.codium.jobs.met" : "vxs.codium.jobs.notMet", {
                    text: result.note ? `${result.criterion} (${result.note})` : result.criterion,
                  })}
                </span>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={props.report.links.length > 0}>
        <div data-slot="links">
          <For each={props.report.links}>
            {(link) => (
              <button
                type="button"
                data-slot="link"
                title={link.url}
                onKeyDown={onePress}
                onClick={() => props.computer.platform.openLink(link.url)}
              >
                {link.title ?? link.url}
              </button>
            )}
          </For>
        </div>
      </Show>
    </>
  )
}

function Mark(props: { pass: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <Show
        when={props.pass}
        fallback={
          <>
            <circle cx="6" cy="6" r="5.5" fill="currentColor" fill-opacity="0.18" />
            <path
              d="M3.6 3.6l4.8 4.8M8.4 3.6L3.6 8.4"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
            />
          </>
        }
      >
        <circle cx="6" cy="6" r="4.75" fill="none" stroke="currentColor" stroke-width="1.5" />
        <path
          d="M3.9 6.1l1.4 1.4 2.8-2.9"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </Show>
    </svg>
  )
}
