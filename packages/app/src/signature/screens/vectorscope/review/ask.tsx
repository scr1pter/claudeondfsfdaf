// The box behind "Ask the agent" (U28, board Vectorscope-Review): the message that goes with a finding to the task the
// person has open. Attaching, dictating and the task's own settings are in that task's message box, which sends it.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { createEffect, on, Show } from "solid-js"
import { getFilename } from "@vectordevai/core/util/path"
import { useLanguage } from "@/context/language"
import { CheckRing, Cross, FileIcon, Orbit, Workspace } from "../icons"
import type { VectorscopeState } from "../state"

export const ASK_BOX = "vectorscope-ask"

export function AskBox(props: { state: VectorscopeState }) {
  return (
    <Show when={props.state.ask.open()}>
      {(ask) => <Box state={props.state} finding={ask().finding} draft={ask().draft} context={ask().context} />}
    </Show>
  )
}

function Box(props: { state: VectorscopeState } & NonNullable<ReturnType<VectorscopeState["ask"]["open"]>>) {
  const language = useLanguage()
  const task = props.state.ask.task
  const ready = () => Boolean(props.draft.trim())
  const title = () => task()?.title ?? language.t("vxs.vectorscope.ask.newTask")
  let field: HTMLTextAreaElement | undefined
  // The keyboard goes back to the button that opened it.
  const close = () => {
    const opener = document.querySelector<HTMLElement>(`[data-vxs-vectorscope] [aria-controls="${ASK_BOX}"]`)
    props.state.ask.close()
    opener?.focus({ preventScroll: true })
  }
  createEffect(
    on(
      () => props.finding.id,
      () => {
        field?.focus({ preventScroll: true })
        field?.setSelectionRange(field.value.length, field.value.length)
      },
    ),
  )
  return (
    <form
      id={ASK_BOX}
      role="region"
      aria-label={language.t("vxs.vectorscope.finding.ask")}
      data-vxs-part="vr-ask-box"
      onSubmit={(event) => {
        event.preventDefault()
        if (ready()) props.state.ask.send()
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.isComposing) return
        event.preventDefault()
        event.stopPropagation()
        close()
      }}
    >
      <div>
        <div data-vxs-part="vr-ask-head">
          <span>{language.t("vxs.vectorscope.finding.ask")}</span>
          <span>{language.t("vxs.vectorscope.ask.in")}</span>
          <span
            data-vxs-part="vr-ask-task"
            title={task() ? language.t("vxs.vectorscope.ask.task.tip") : language.t("vxs.vectorscope.ask.newTask.tip")}
          >
            <span data-working={task()?.working ? "" : undefined} aria-hidden="true">
              <Show when={task()} fallback={<Workspace />}>
                {(open) => (
                  <Show when={open().working} fallback={<CheckRing size={12} />}>
                    <Orbit />
                  </Show>
                )}
              </Show>
            </span>
            <span>{title()}</span>
          </span>
          <span data-vxs-part="vs-gap" />
          <button
            type="button"
            data-vxs-part="vs-icon-button"
            aria-label={language.t("vxs.vectorscope.ask.close")}
            title={language.t("vxs.vectorscope.ask.close.tip")}
            onClick={close}
          >
            <Cross size={14} />
          </button>
        </div>
        <div data-vxs-part="vr-ask-message">
          <Show when={props.context}>
            <div data-vxs-part="vr-ask-context" title={`${props.finding.path}:${props.finding.line}`}>
              <div>
                <span aria-hidden="true">
                  <FileIcon />
                </span>
                <span>
                  {getFilename(props.finding.path)}
                  <span>:{props.finding.line}</span>
                </span>
                <button
                  type="button"
                  aria-label={language.t("vxs.vectorscope.ask.context.remove")}
                  title={language.t("vxs.vectorscope.ask.context.remove.tip")}
                  onClick={() => {
                    props.state.ask.write({ context: false })
                    field?.focus({ preventScroll: true })
                  }}
                >
                  <Cross size={10} />
                </button>
              </div>
              <div>
                {language.t(`vxs.vectorscope.finding.${props.finding.severity}`)} ·{" "}
                {props.finding.title.replaceAll("`", "")}
              </div>
            </div>
          </Show>
          <div data-vxs-part="vr-ask-row">
            <textarea
              ref={(el) => (field = el)}
              rows={2}
              aria-label={language.t("vxs.vectorscope.ask.message")}
              placeholder={language.t("vxs.vectorscope.ask.placeholder")}
              value={props.draft}
              onInput={(event) => props.state.ask.write({ draft: event.currentTarget.value })}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey || event.altKey || event.isComposing) return
                event.preventDefault()
                // The press that opened the box may still be held.
                if (ready() && !event.repeat) props.state.ask.send()
              }}
            />
            <button
              type="submit"
              data-vxs-part="vr-ask-send"
              disabled={!ready()}
              aria-label={language.t("prompt.action.send")}
              title={language.t("vxs.vectorscope.ask.send.tip")}
            >
              <VxsIcon name="arrow-up" size={14} />
            </button>
          </div>
        </div>
      </div>
    </form>
  )
}
