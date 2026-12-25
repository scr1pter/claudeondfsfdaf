// Done by Morning's form (U32; Codium board, view=morning): the job, how the report judges it, its size and length,
// when it aims to deliver, and the most it can use of the month. The logic is today's (`useHostedStart`): the same
// checks, the same request, and the report returns to this conversation. `/cloud` and the host menu open it to start a
// job now (`mode: "now"`), which no board draws: the same form without what only the morning needs.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { VxsSegmented, VxsSegmentedItem } from "@vectordevai/ui/signature/recipes/segmented"
import { useLocation } from "@solidjs/router"
import { createUniqueId, For, onCleanup, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { useHostedStart, type HostedComputer } from "@/features/cloud/hosted/hosted-composer"
import {
  accessLine,
  canStart,
  ceilingLine,
  COMPOSER_ACTION,
  HOSTED_LINE,
  hoursLine,
  minuteChoices,
  minutesLabel,
  rampLine,
  SIZE_LABELS,
} from "@/features/cloud/hosted/hosted-model"
import { LIMITS, SIZES } from "@/features/cloud/hosted/hosted-requests"
import { onePress, typeset } from "@/features/cloud/hosted/signature-hosted-bar"
import { openDoor } from "@/signature/frame/doors"
import { showToast } from "@/utils/toast"
import { held } from "@/utils/resource"
import { dropRepeats } from "./modal"
import { showCodiumToast } from "./toast"

/**
 * What was written for a job that has not started, by conversation and by the words the form opened with. One Escape or
 * a press beside the form closes it: opened again, it is all there. It lives as long as the window.
 */
const drafts = new Map<string, { prompt: string; criteria: string }>()

export default function MorningForm(props: {
  computer: HostedComputer
  prompt?: string
  /** Default: "morning". */
  mode?: "now" | "morning"
  shut?: (again: () => void) => Promise<boolean>
  onStarted?: (cut: boolean) => void
  close: () => void
}) {
  const language = useLanguage()
  const id = createUniqueId()
  // A job sent as the form is closed still says how it went; it must not close a form opened since.
  const life = { shown: true }
  const box: { what?: HTMLTextAreaElement } = {}
  const draft = `${useLocation().pathname}\n${props.prompt ?? ""}`
  onCleanup(() => {
    life.shown = false
  })
  const job = useHostedStart(props.computer, {
    prompt: props.prompt ?? "",
    mode: props.mode ?? "morning",
    time: (at) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }),
    toast: (options) =>
      typeof options === "string" || options.variant === "error"
        ? showToast(options)
        : showCodiumToast({
            mark: "check",
            title: options.title ?? "",
            description: options.description,
            dismiss: language.t("vxs.codium.dismiss"),
          }),
    shut: props.shut,
    onStarted: (cut) => {
      drafts.delete(draft)
      props.onStarted?.(cut)
    },
    onLate: () => {
      const refused = now() ? "vxs.commands.cloud.refused" : "vxs.codium.morning.refused"
      showToast({ variant: "error", title: job.unsure() ? unsure() : language.t(refused), description: problem() })
    },
    close: () => life.shown && props.close(),
  })
  const left = drafts.get(draft)
  if (left) {
    job.setPrompt(left.prompt)
    job.setCriteria(left.criteria)
  }
  const keep = () => void drafts.set(draft, { prompt: job.prompt(), criteria: job.criteria() })
  const now = () => job.mode() === "now"
  const unsure = () => language.t(now() ? "vxs.commands.cloud.unsure" : "vxs.codium.morning.unsure")
  const status = () => props.computer.status()
  const choices = () => minuteChoices(job.plan()?.jobMinutes)
  const estimate = () => (job.estimate.loading ? undefined : held(job.estimate))
  const ceiling = () => {
    if (job.estimate.loading) return language.t("vxs.codium.morning.estimating")
    return typeset(ceilingLine(estimate()?.band) ?? estimate()?.error ?? "")
  }
  const problem = () => {
    const text = job.problem()
    if (!text) return
    return typeset(job.unsure() && !now() ? language.t("vxs.codium.morning.look", { problem: text }) : text)
  }
  const ready = () =>
    canStart(status()) && Boolean(job.prompt().trim()) && estimate()?.band?.share !== "more than your month"

  return (
    <VxsDialog open onOpenChange={(open) => !open && props.close()} width={520}>
      <div data-vxs-codium="morning" data-mode={job.mode()}>
        <VxsDialogHeader
          title={now() ? COMPOSER_ACTION : language.t("vxs.codium.morning.title")}
          description={now() ? typeset(HOSTED_LINE) : language.t("vxs.codium.morning.about")}
          closeLabel={language.t("vxs.codium.close")}
          closeTitle={language.t("vxs.codium.close")}
        />
        <VxsDialogBody>
          <Show when={now() && props.computer.overnight()}>
            <VxsSegmented
              aria-label={language.t("vxs.codium.start.when")}
              value="now"
              onChange={(value) => {
                if (value !== "morning") return
                // The button goes, so the keyboard goes on first, without the rest of a key held down on it.
                dropRepeats()
                box.what?.focus({ preventScroll: true })
                job.setMode("morning")
              }}
            >
              <VxsSegmentedItem value="now">{language.t("vxs.codium.start.now")}</VxsSegmentedItem>
              <VxsSegmentedItem value="morning">{language.t("vxs.codium.morning.title")}</VxsSegmentedItem>
            </VxsSegmented>
          </Show>
          <label for={`${id}-what`}>{language.t("vxs.codium.morning.what")}</label>
          <textarea
            id={`${id}-what`}
            rows={2}
            data-slot="what"
            ref={(el) => {
              box.what = el
              // The dialog gives the keyboard to its first button (Close) a task after it opens; this comes after that.
              setTimeout(() => setTimeout(() => el.focus({ preventScroll: true })))
            }}
            value={job.prompt()}
            maxLength={now() ? LIMITS.prompt : LIMITS.jobPrompt}
            onInput={(event) => {
              job.setPrompt(event.currentTarget.value)
              keep()
            }}
          />
          <Show when={!now()}>
            <label for={`${id}-criteria`}>{language.t("vxs.codium.morning.criteria")}</label>
            <textarea
              id={`${id}-criteria`}
              rows={3}
              data-slot="criteria"
              value={job.criteria()}
              onInput={(event) => {
                job.setCriteria(event.currentTarget.value)
                keep()
              }}
            />
          </Show>
          <div data-slot="row">
            <div>
              <div data-slot="label">{language.t("vxs.codium.morning.size")}</div>
              <VxsSegmented
                aria-label={language.t("vxs.codium.morning.size")}
                value={job.size()}
                onChange={(value) => {
                  const size = SIZES.find((item) => item === value)
                  if (size) job.setSize(size)
                }}
              >
                <For each={job.plan()?.sizes ?? [job.size()]}>
                  {(size) => <VxsSegmentedItem value={size}>{SIZE_LABELS[size]}</VxsSegmentedItem>}
                </For>
              </VxsSegmented>
            </div>
            <div>
              <div data-slot="label">{language.t("vxs.codium.morning.longest")}</div>
              <VxsMenu placement="bottom-start">
                <VxsMenuTrigger
                  type="button"
                  data-slot="longest"
                  aria-label={language.t("vxs.codium.morning.longest.aria", { time: minutesLabel(job.minutes()) })}
                  disabled={choices().length === 0}
                >
                  <span>{minutesLabel(job.minutes())}</span>
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.75"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M6.67 8.33L10 11.67L13.33 8.33" />
                  </svg>
                </VxsMenuTrigger>
                <VxsMenuContent data-vxs-codium="longest" width={180} label={language.t("vxs.codium.morning.longest")}>
                  <VxsMenuRadioGroup value={String(job.minutes())} onChange={(value) => job.setMinutes(Number(value))}>
                    <For each={choices()}>
                      {(minutes) => (
                        <VxsMenuRadioItem value={String(minutes)}>{minutesLabel(minutes)}</VxsMenuRadioItem>
                      )}
                    </For>
                  </VxsMenuRadioGroup>
                </VxsMenuContent>
              </VxsMenu>
            </div>
            <Show when={!now()}>
              <div data-slot="by">
                <label for={`${id}-by`}>{language.t("vxs.codium.morning.by")}</label>
                <input
                  id={`${id}-by`}
                  type="time"
                  value={job.deliverAt()}
                  onInput={(event) => job.setDeliverAt(event.currentTarget.value)}
                />
              </div>
            </Show>
          </div>
          <p role="status" data-slot="ceiling" title={typeset(hoursLine(status()) ?? "") || undefined}>
            {ceiling()}
          </p>
          <For each={[accessLine(status()), rampLine(job.plan())].filter((line) => line !== undefined)}>
            {(line) => <p data-slot="note">{typeset(line)}</p>}
          </For>
          <Show when={!now()}>
            <button type="button" data-slot="link" onClick={() => openDoor("cloud-jobs", { computer: props.computer })}>
              {language.t("vxs.codium.morning.jobs")}
            </button>
          </Show>
          <Show when={problem()}>
            {(text) => (
              <p
                role="alert"
                data-slot="problem"
                ref={(el) => queueMicrotask(() => el.scrollIntoView({ block: "nearest" }))}
              >
                <Show when={now() && job.unsure()}>
                  {unsure()}
                  <br />
                </Show>
                {text()}
              </p>
            )}
          </Show>
        </VxsDialogBody>
        <VxsDialogFooter>
          <VxsButton kind="ghost" onClick={() => props.close()}>
            {language.t("vxs.codium.morning.cancel")}
          </VxsButton>
          <VxsButton
            kind="primary"
            disabled={!ready() && !job.busy()}
            aria-disabled={job.busy() || undefined}
            onKeyDown={onePress}
            onClick={() => void job.start()}
          >
            {language.t(now() ? "vxs.codium.start.start" : "vxs.codium.morning.queue")}
          </VxsButton>
        </VxsDialogFooter>
      </div>
    </VxsDialog>
  )
}
