import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { Icon } from "@vectordevai/ui/icon"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { DialogBody, DialogFooter, DialogHeader, DialogTitleGroup, DialogV2 } from "@vectordevai/ui/v2/dialog-v2"
import { useLanguage } from "@/context/language"
import type { ImageAttachmentPart } from "@/context/prompt"
import { commandLabel, failureReport, isFailureAttachment, type FailureReport } from "./terminal-failure-model"
import "./terminal-failure.css"

/** The failed commands among a message's attachments, each a removable reference that opens what will be sent. */
export function TerminalFailureChips(props: { attachments: ImageAttachmentPart[]; onRemove: (id: string) => void }) {
  const attachments = createMemo(() => props.attachments.filter(isFailureAttachment))
  return (
    <Show when={attachments().length > 0}>
      <div data-component="terminal-failure-chips">
        <For each={attachments()}>
          {(attachment) => (
            <Show when={failureReport(attachment)}>
              {(report) => <Chip report={report()} onRemove={() => props.onRemove(attachment.id)} />}
            </Show>
          )}
        </For>
      </div>
    </Show>
  )
}

function Chip(props: { report: FailureReport; onRemove: () => void }) {
  const dialog = useDialog()
  const language = useLanguage()
  const name = () => commandLabel(props.report.command) || language.t("terminal.failure.unnamed")
  return (
    <div data-slot="terminal-failure-chip">
      <button
        type="button"
        data-action="prompt-terminal-failure"
        aria-haspopup="dialog"
        aria-label={language.t("terminal.failure.open", { command: name(), code: props.report.exitCode })}
        onClick={() =>
          // Pushed, so closing it gives the keyboard back to this button.
          dialog.push(() => <DialogTerminalFailure report={props.report} name={name()} onRemove={props.onRemove} />)
        }
      >
        <Icon name="terminal" size="small" />
        <span data-slot="terminal-failure-command">{name()}</span>
        <span data-slot="terminal-failure-code">
          {language.t("terminal.failure.code", { code: props.report.exitCode })}
        </span>
      </button>
      <button
        type="button"
        data-action="prompt-terminal-failure-remove"
        aria-label={language.t("terminal.failure.remove", { command: name() })}
        onClick={() => props.onRemove()}
      >
        <Icon name="close-small" size="small" />
      </button>
    </div>
  )
}

function DialogTerminalFailure(props: { report: FailureReport; name: string; onRemove: () => void }) {
  const dialog = useDialog()
  const language = useLanguage()
  const [removing, setRemoving] = createSignal(false)
  // Once the dialog is gone: removing moves the keyboard to the message's text, and an open dialog would keep it.
  onCleanup(() => {
    if (removing()) props.onRemove()
  })
  return (
    <DialogV2 fit class="vector-terminal-failure-dialog">
      <DialogHeader closeLabel={language.t("common.close")}>
        <DialogTitleGroup
          title={language.t("terminal.failure.title")}
          description={language.t("terminal.failure.preview.description")}
        />
      </DialogHeader>
      <DialogBody class="vector-terminal-failure-dialog__body">
        <dl>
          <dt>{language.t("terminal.failure.command")}</dt>
          <dd data-slot="terminal-failure-command">{props.report.command || props.name}</dd>
          <dt>{language.t("terminal.failure.exitCode")}</dt>
          <dd>{props.report.exitCode}</dd>
          <dt>{language.t("terminal.failure.folder")}</dt>
          <dd data-slot="terminal-failure-folder">{props.report.cwd}</dd>
        </dl>
        <Show
          when={props.report.output}
          fallback={<p data-slot="terminal-failure-empty">{language.t("terminal.failure.noOutput")}</p>}
        >
          {(output) => (
            <section aria-label={language.t("terminal.failure.output")}>
              <h3>
                {props.report.truncated
                  ? language.t("terminal.failure.outputLast", { count: output().split("\n").length })
                  : language.t("terminal.failure.output")}
              </h3>
              {/* Focusable, so the keyboard can scroll it. */}
              <pre tabIndex={0}>{output()}</pre>
            </section>
          )}
        </Show>
      </DialogBody>
      <DialogFooter>
        <ButtonV2
          variant="ghost"
          onClick={() => {
            setRemoving(true)
            dialog.close()
          }}
        >
          {language.t("terminal.failure.removeFromMessage")}
        </ButtonV2>
        <ButtonV2 variant="contrast" autofocus onClick={() => dialog.close()}>
          {language.t("common.close")}
        </ButtonV2>
      </DialogFooter>
    </DialogV2>
  )
}
