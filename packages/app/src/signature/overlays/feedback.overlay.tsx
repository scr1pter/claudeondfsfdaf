// Send feedback (More board, menu=feedback): "Report a bug", sent the way today's dialog sends it
// (components/dialog-report-bug.tsx). The words before and after sending say only what this build does: the desktop app
// adds its version, platform and account and keeps the report's number, a web build sends the text alone.
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { createSignal, Show } from "solid-js"
import { submitReport } from "@/components/dialog-report-bug"
import { useFrameContext } from "../frame/frame-context"
import { defineOverlay, type OverlayProps } from "../registry/overlays"
import { BoardDialog, BoardDialogFooter } from "../screens/dialogs/board-dialog"

const LIMIT = 8_000
// A report half written is still there the next time: one Escape or a click beside the dialog closes it.
const [message, setMessage] = createSignal("")

function Feedback(props: OverlayProps) {
  const ctx = useFrameContext()
  const dialog = useDialog()
  // What opens by itself waits until this is closed. What cannot wait, a sign-in whose page the browser has just opened,
  // is alone on the screen, and then this is back as it was: its words, and a report on its way.
  dialog.hold(() => undefined)
  const covered = () => typeof dialog.active === "object"
  const origin = {}
  const desktop = Boolean(window.api && "reportBug" in window.api)
  const [sending, setSending] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const [sent, setSent] = createSignal<{ tracked: boolean }>()
  let field: HTMLTextAreaElement | undefined
  let done: HTMLButtonElement | undefined

  const ready = () => Boolean(message().trim()) && message().length <= LIMIT && !sending()
  const send = async () => {
    if (!ready()) return
    // The button goes off until the answer is there, and the focus must not fall to the message box behind the dialog.
    field?.focus()
    setSending(true)
    setError(undefined)
    const result = await submitReport({ message: message().trim() })
    setSending(false)
    if (!result.delivered) {
      setError(result.error ?? ctx.t("vxs.feedback.failed"))
      field?.focus()
      return
    }
    setMessage("")
    setSent({ tracked: result.tracked === true })
    done?.focus()
  }

  return (
    <Show when={!covered()}>
      <BoardDialog
        name="feedback"
        width={520}
        focus={() => (sent() ? done : field)}
        origin={origin}
        // A report on its way is not left behind without its answer.
        onClose={() => (sending() ? undefined : props.close())}
      >
        <VxsDialogHeader
          title={ctx.t(sent() ? "vxs.feedback.sent" : "vxs.feedback.title")}
          description={
            sent()
              ? ctx.t(sent()!.tracked ? "vxs.feedback.sent.follow" : "vxs.feedback.sent.detail")
              : ctx.t(desktop ? "vxs.feedback.description.desktop" : "vxs.feedback.description")
          }
          closeLabel={ctx.t("vxs.feedback.close")}
          closeTitle={ctx.t("vxs.feedback.closeTip")}
        />
        <Show
          when={!sent()}
          fallback={
            <BoardDialogFooter>
              <VxsButton ref={done} kind="primary" onClick={() => props.close()}>
                {ctx.t("vxs.feedback.done")}
              </VxsButton>
            </BoardDialogFooter>
          }
        >
          <VxsDialogBody>
            <textarea
              ref={field}
              rows={7}
              aria-label={ctx.t("vxs.feedback.field")}
              placeholder={ctx.t("vxs.feedback.placeholder")}
              maxLength={LIMIT}
              readOnly={sending()}
              value={message()}
              onInput={(event) => setMessage(event.currentTarget.value)}
            />
            <Show when={desktop}>
              <p data-part="note">{ctx.t("vxs.feedback.follow")}</p>
            </Show>
            <Show when={error()}>
              {(text) => (
                <p data-part="error" role="alert">
                  {text()}
                </p>
              )}
            </Show>
          </VxsDialogBody>
          <BoardDialogFooter>
            <VxsButton kind="ghost" disabled={sending()} onClick={() => props.close()}>
              {ctx.t("vxs.feedback.cancel")}
            </VxsButton>
            <button type="button" data-part="send" disabled={!ready()} onClick={() => void send()}>
              {ctx.t(sending() ? "vxs.feedback.sending" : "vxs.feedback.send")}
            </button>
          </BoardDialogFooter>
        </Show>
      </BoardDialog>
    </Show>
  )
}

export default defineOverlay({ id: "feedback", component: Feedback })
