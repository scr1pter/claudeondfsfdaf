// Saving a review setting reloads the engine, which stops its background commands, so it asks first while something is
// working (the question today's Agents page asks).
import { VxsDialog, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { createSignal, Show } from "solid-js"
import { nothingRunning, stopWorkDescription, type RunningWork } from "@/components/settings-v2/subagent-switches"
import type { Translate } from "./connections-model"
import { FocusAfter } from "./mcp-dialog"

type Question = { title: string; work: RunningWork; asked?: HTMLElement; apply: () => void; cancel: () => void }

export function createStopWork(currentWork: () => Promise<RunningWork>) {
  const [question, setQuestion] = createSignal<Question>()
  const [open, setOpen] = createSignal(false)
  return {
    question,
    open,
    /** Applies at once when nothing is working; otherwise the dialog decides. */
    ask: (title: string, apply: () => void, cancel: () => void) => {
      const asked = control()
      void currentWork().then((work) => {
        if (nothingRunning(work)) return apply()
        setQuestion({ title, work, asked, apply, cancel })
        setOpen(true)
      })
    },
    answer: (yes: boolean) => {
      if (!open()) return
      setOpen(false)
      if (yes) return question()?.apply()
      question()?.cancel()
    },
  }
}

/** What the person used: the control itself, or the button of the menu that is closing. */
function control() {
  const at = document.activeElement
  const menu = at?.closest('[role="menu"]')
  const used = menu ? document.querySelector(`[aria-controls="${menu.id}"]`) : at
  return used instanceof HTMLElement ? used : undefined
}

export function StopWorkDialog(props: { state: ReturnType<typeof createStopWork>; t: Translate }) {
  return (
    <VxsDialog alert width={480} open={props.state.open()} onOpenChange={(open) => !open && props.state.answer(false)}>
      <Show when={props.state.question()}>
        {(question) => (
          <div data-vxs-connections="dialog">
            <FocusAfter target={() => question().asked} />
            <VxsDialogHeader title={question().title} description={stopWorkDescription(question().work)} />
            <VxsDialogFooter>
              <button
                type="button"
                data-vxs-safe
                data-ct="button"
                data-h=""
                data-wide=""
                onClick={() => props.state.answer(false)}
              >
                {props.t("vxs.connections.confirm.cancel")}
              </button>
              <button type="button" data-ct="button" data-kind="primary" onClick={() => props.state.answer(true)}>
                {props.t("vxs.connections.confirm.save")}
              </button>
            </VxsDialogFooter>
          </div>
        )}
      </Show>
    </VxsDialog>
  )
}
