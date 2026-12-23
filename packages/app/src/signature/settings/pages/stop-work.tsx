// The question before a save that reloads the engine while something is working (Settings-More's stop-work dialog), for
// every Settings page that saves such a setting.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { createSignal, onCleanup, Show } from "solid-js"
import { stopWorkDescription } from "@/components/settings-v2/subagent-switches"
import type { StopWorkQuestion } from "@/components/settings-v2/use-agent-switches"
import { useLanguage } from "@/context/language"
import "./stop-work.css"

/**
 * `ask` opens the question; put `dialog()` once in the page. Questions wait for each other: what is running is read
 * first, so a second change can ask before the first one is answered.
 */
export function useStopWorkQuestion() {
  const language = useLanguage()
  const [questions, setQuestions] = createSignal<StopWorkQuestion[]>([])
  let from: Element | null = null
  const next = () => {
    setQuestions((all) => all.slice(1))
    if (questions().length) return
    // A second question opens where the first one's button was, so it cannot give the focus back itself.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body && from instanceof HTMLElement) from.focus()
    })
  }
  /** The second click of a double-click must not answer a question that has only just come up. */
  const once = (answer: () => void) => (event: MouseEvent) => {
    if (event.detail < 2) answer()
  }
  let left = false
  onCleanup(() => (left = true))
  return {
    ask: (question: StopWorkQuestion) => {
      if (!left) {
        if (!questions().length) from = document.activeElement
        setQuestions((all) => [...all, question])
        return
      }
      // The page was left before the answer about running work came: nothing can ask here any more, so say so.
      showVxsToast({ title: question.title, description: language.t("vxs.settings.playbooks.left") })
    },
    dialog: () => (
      <Show when={questions()[0]} keyed>
        {(current) => (
          <VxsDialog
            open
            alert
            width={440}
            class="vxs-stop-work"
            onOpenChange={(open: boolean) => {
              if (!open) next()
            }}
          >
            <VxsDialogHeader title={current.title} description={stopWorkDescription(current.work)} />
            <VxsDialogFooter>
              <VxsButton kind="ghost" data-vxs-safe onClick={once(next)}>
                {language.t("vxs.settings.playbooks.cancel")}
              </VxsButton>
              <VxsButton
                kind="primary"
                onClick={once(() => {
                  next()
                  current.onConfirm()
                })}
              >
                {current.confirm}
              </VxsButton>
            </VxsDialogFooter>
          </VxsDialog>
        )}
      </Show>
    ),
  }
}
