// "Something went wrong", the error page. pages/error.tsx owns what the buttons do and hands it over; this draws it. It
// can stand where nearly every provider has failed, so it reads only the language, which wraps the error boundary.
import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { useLanguage } from "@/context/language"
import { focusIsFree, StartupScreen } from "./startup-screen"
import type { updateButton } from "./startup-model"

export function StartupCrash(props: {
  description: string
  details: string
  version?: string
  /** What went wrong with the last button. */
  problem?: string
  /** Asks once more for what failed, without a restart. */
  onRetry?: () => void
  onRestart: () => void
  onExportLogs?: () => void
  /** Sends the error to the crash reports. Left out while those are off. */
  onReport?: () => void
  update?: ReturnType<typeof updateButton>
  onUpdate: () => void
  /** `true` when Report this issue opens a dialog here, not another window. */
  issueDialog: boolean
  onIssue: () => void
}) {
  const language = useLanguage()
  const [copied, setCopied] = createSignal(false)
  const [reported, setReported] = createSignal(false)
  const refs: { title?: HTMLHeadingElement; details?: HTMLTextAreaElement } = {}
  const timer: { id?: ReturnType<typeof setTimeout> } = {}
  onCleanup(() => clearTimeout(timer.id))

  // The part that failed usually took the focus with it. Put it on the title, so a screen reader says what happened.
  // When the person was elsewhere, in the sidebar beside a session, leave it there and announce the page instead.
  const [announce, setAnnounce] = createSignal(false)
  onMount(() => {
    if (!focusIsFree()) return setAnnounce(true)
    refs.title?.focus({ preventScroll: true })
  })

  const copy = async () => {
    const done = await Promise.resolve()
      .then(() => navigator.clipboard.writeText(props.details))
      .then(
        () => true,
        () => false,
      )
    if (!done) {
      // No clipboard: select the text, ready to copy by hand.
      refs.details?.focus()
      refs.details?.select()
      return
    }
    setCopied(true)
    clearTimeout(timer.id)
    timer.id = setTimeout(() => setCopied(false), 2000)
  }

  const updateLabel = () => {
    if (props.update?.run === "install")
      return language.t("error.page.action.updateTo", { version: props.update.version })
    return language.t(props.update?.run === "wait" ? props.update.label : "error.page.action.checkUpdates")
  }
  const updateBusy = () => props.update?.run === "wait"
  // Only an answer to the button here, not one from before the crash.
  const [checked, setChecked] = createSignal(false)
  const latest = () => checked() && props.update?.run === "check" && props.update.latest

  return (
    <StartupScreen name="crash">
      <h1 ref={refs.title} tabIndex={-1}>
        {language.t("error.page.title")}
      </h1>
      {/* An alert is spoken when it enters the page, so it goes in as a new line. */}
      <Show when={announce()} fallback={<p data-part="description">{props.description}</p>}>
        <p data-part="description" role="alert">
          {props.description}
        </p>
      </Show>
      <div data-part="details">
        <textarea
          ref={refs.details}
          aria-label={language.t("error.page.details.label")}
          readOnly
          rows={8}
          spellcheck={false}
          value={props.details}
        />
        <VxsButton
          size={24}
          aria-label={language.t(copied() ? "vxs.startup.copied" : "vxs.startup.copyDetails")}
          onClick={() => void copy()}
        >
          {language.t(copied() ? "vxs.startup.copied" : "vxs.startup.copy")}
        </VxsButton>
      </div>
      <div data-part="actions">
        <Show when={props.onRetry}>
          {(run) => (
            <VxsButton kind="primary" onClick={() => run()()}>
              {language.t("vxs.notFound.again")}
            </VxsButton>
          )}
        </Show>
        <VxsButton kind={props.onRetry ? "secondary" : "primary"} onClick={() => props.onRestart()}>
          {language.t("error.page.action.restart")}
        </VxsButton>
        <Show when={props.onExportLogs}>
          {(run) => (
            <VxsButton kind="ghost" onClick={() => run()()}>
              {language.t("error.page.action.exportLogs")}
            </VxsButton>
          )}
        </Show>
        {/* aria-disabled, not disabled: a button that turns itself off keeps the keyboard's place. */}
        <Show when={props.onReport}>
          {(run) => (
            <VxsButton
              aria-disabled={reported() || undefined}
              onClick={() => {
                if (reported()) return
                run()()
                setReported(true)
              }}
            >
              {language.t(reported() ? "error.page.action.reported" : "error.page.action.report")}
            </VxsButton>
          )}
        </Show>
        <Show when={props.update}>
          <VxsButton
            kind={props.update?.run === "install" ? "secondary" : "ghost"}
            aria-disabled={updateBusy() || undefined}
            onClick={() => {
              if (updateBusy()) return
              setChecked(true)
              props.onUpdate()
            }}
          >
            {updateLabel()}
          </VxsButton>
        </Show>
      </div>
      {/* Always there and empty, without room of its own, so its words are spoken when they come. */}
      <p data-part="answer" role="status">
        {latest() ? language.t("settings.updates.toast.latest.description") : ""}
      </p>
      <Show when={props.problem}>
        {(problem) => (
          <p data-part="problem" role="alert">
            {problem()}
          </p>
        )}
      </Show>
      <div data-part="issue">
        {language.t("vxs.startup.report")}
        <button
          type="button"
          data-component="vxs-startup-issue"
          aria-haspopup={props.issueDialog ? "dialog" : undefined}
          onClick={() => props.onIssue()}
        >
          {language.t("vxs.startup.issue")}
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-7l-4.5 3.5v-3.5H5A1.5 1.5 0 0 1 3.5 15V7A1.5 1.5 0 0 1 5 5.5z" />
          </svg>
        </button>
      </div>
      <Show when={props.version}>
        {(version) => <p data-part="version">{language.t("error.page.version", { version: version() })}</p>}
      </Show>
    </StartupScreen>
  )
}
