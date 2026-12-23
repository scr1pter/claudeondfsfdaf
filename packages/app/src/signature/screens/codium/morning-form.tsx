// Done by Morning's form (U32; Codium board, view=morning): the job, how the report judges it, its size and length,
// when it aims to deliver, and the most it can use of the month. The logic is today's (`useHostedStart`): the same
// checks, the same request, and the report returns to this conversation.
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
import { createUniqueId, For, onCleanup, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { useHostedStart, type HostedComputer } from "@/features/cloud/hosted/hosted-composer"
import {
  accessLine,
  canStart,
  ceilingLine,
  hoursLine,
  minuteChoices,
  minutesLabel,
  rampLine,
  SIZE_LABELS,
} from "@/features/cloud/hosted/hosted-model"
import { LIMITS, SIZES, type HostedSize } from "@/features/cloud/hosted/hosted-requests"
import { onePress, typeset } from "@/features/cloud/hosted/signature-hosted-bar"
import { useZdrStatus } from "@/features/zdr/use-zdr"
import { openDoor } from "@/signature/frame/doors"
import { showToast } from "@/utils/toast"
import { settled } from "./settled"
import { showCodiumToast } from "./toast"

export default function MorningForm(props: {
  computer: HostedComputer
  prompt?: string
  size?: HostedSize
  minutes?: number
  shut?: () => boolean
  onStarted?: (cut: boolean) => void
  close: () => void
}) {
  const language = useLanguage()
  const id = createUniqueId()
  // A job sent as the form is closed still says how it went; it must not close a form opened since.
  const life = { shown: true }
  onCleanup(() => {
    life.shown = false
  })
  // Zero data retention, read here too: a question in the chat takes the message box's place while the form is open, and
  // `props.shut` then knows only what the box knew last.
  const zdr = useZdrStatus()
  const shut = () => {
    if (props.shut?.()) return true
    const retention = zdr.status()
    if (!retention?.enabled || retention.web) return false
    showToast({ title: language.t("vxs.commands.cloud.zdr"), variant: "error" })
    return true
  }
  const job = useHostedStart(props.computer, {
    prompt: props.prompt ?? "",
    mode: "morning",
    size: props.size,
    minutes: props.minutes,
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
    shut,
    onStarted: (cut) => props.onStarted?.(cut),
    close: () => life.shown && props.close(),
  })
  const status = () => props.computer.status()
  const choices = () => minuteChoices(job.plan()?.jobMinutes)
  const estimate = () => (job.estimate.loading ? undefined : settled(job.estimate))
  const ceiling = () => {
    if (job.estimate.loading) return language.t("vxs.codium.morning.estimating")
    return typeset(ceilingLine(estimate()?.band) ?? estimate()?.error ?? "")
  }
  const problem = () => {
    const text = job.problem()
    if (!text) return
    return typeset(job.unsure() ? language.t("vxs.codium.morning.look", { problem: text }) : text)
  }
  const ready = () =>
    canStart(status()) && Boolean(job.prompt().trim()) && estimate()?.band?.share !== "more than your month"

  return (
    <VxsDialog open onOpenChange={(open) => !open && props.close()} width={520}>
      <div data-vxs-codium="morning">
        <VxsDialogHeader
          title={language.t("vxs.codium.morning.title")}
          description={language.t("vxs.codium.morning.about")}
          closeLabel={language.t("vxs.codium.close")}
          closeTitle={language.t("vxs.codium.close")}
        />
        <VxsDialogBody>
          <label for={`${id}-what`}>{language.t("vxs.codium.morning.what")}</label>
          <textarea
            id={`${id}-what`}
            rows={2}
            data-slot="what"
            // The dialog gives the keyboard to its first button (Close) a task after it opens; this comes after that.
            ref={(el) => setTimeout(() => setTimeout(() => el.focus({ preventScroll: true })))}
            value={job.prompt()}
            maxLength={LIMITS.jobPrompt}
            onInput={(event) => job.setPrompt(event.currentTarget.value)}
          />
          <label for={`${id}-criteria`}>{language.t("vxs.codium.morning.criteria")}</label>
          <textarea
            id={`${id}-criteria`}
            rows={3}
            data-slot="criteria"
            value={job.criteria()}
            onInput={(event) => job.setCriteria(event.currentTarget.value)}
          />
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
            <div data-slot="by">
              <label for={`${id}-by`}>{language.t("vxs.codium.morning.by")}</label>
              <input
                id={`${id}-by`}
                type="time"
                value={job.deliverAt()}
                onInput={(event) => job.setDeliverAt(event.currentTarget.value)}
              />
            </div>
          </div>
          <p role="status" data-slot="ceiling" title={typeset(hoursLine(status()) ?? "") || undefined}>
            {ceiling()}
          </p>
          <For each={[accessLine(status()), rampLine(job.plan())].filter((line) => line !== undefined)}>
            {(line) => <p data-slot="note">{typeset(line)}</p>}
          </For>
          <button type="button" data-slot="link" onClick={() => openDoor("cloud-jobs", { computer: props.computer })}>
            {language.t("vxs.codium.morning.jobs")}
          </button>
          <Show when={problem()}>
            {(text) => (
              <p
                role="alert"
                data-slot="problem"
                ref={(el) => queueMicrotask(() => el.scrollIntoView({ block: "nearest" }))}
              >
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
            onClick={() =>
              void job.start().then(() => {
                if (life.shown || !problem()) return
                const title = language.t(job.unsure() ? "vxs.codium.morning.unsure" : "vxs.codium.morning.refused")
                showToast({ variant: "error", title, description: problem() })
              })
            }
          >
            {language.t("vxs.codium.morning.queue")}
          </VxsButton>
        </VxsDialogFooter>
      </div>
    </VxsDialog>
  )
}
