// The question before a save that reloads the engine while something is working (Settings-More's stop-work dialog), for
// every Settings page that saves such a setting.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { createSignal, Show } from "solid-js"
import { stopWorkDescription } from "@/components/settings-v2/subagent-switches"
import type { StopWorkQuestion } from "@/components/settings-v2/use-agent-switches"
import { useLanguage } from "@/context/language"
import "./stop-work.css"

/** `ask` opens the question; put `dialog()` once in the page. */
export function useStopWorkQuestion() {
  const language = useLanguage()
  const [question, setQuestion] = createSignal<StopWorkQuestion>()
  return {
    ask: (next: StopWorkQuestion) => void setQuestion(next),
    dialog: () => (
      <Show when={question()}>
        {(current) => (
          <VxsDialog
            open
            alert
            width={440}
            class="vxs-stop-work"
            onOpenChange={(open: boolean) => {
              if (!open) setQuestion(undefined)
            }}
          >
            <VxsDialogHeader title={current().title} description={stopWorkDescription(current().work)} />
            <VxsDialogFooter>
              <VxsButton kind="ghost" data-vxs-safe onClick={() => setQuestion(undefined)}>
                {language.t("vxs.settings.playbooks.cancel")}
              </VxsButton>
              <VxsButton
                kind="primary"
                onClick={() => {
                  const apply = current().onConfirm
                  setQuestion(undefined)
                  apply()
                }}
              >
                {current().confirm}
              </VxsButton>
            </VxsDialogFooter>
          </VxsDialog>
        )}
      </Show>
    ),
  }
}
