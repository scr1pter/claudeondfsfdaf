// The "Learned default · Why" chip under a reply, as the Brain board draws it (tab=chat, U29B). What it says and what its
// two buttons do are today's (features/memory/workflow.ts and workflow-chip.tsx). Looks: in-session.css.

import { createEffect, createSignal, Show } from "solid-js"
import type { AssistantMessage } from "@vectordevai/sdk/v2/client"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsPopover, VxsPopoverContent, VxsPopoverTrigger } from "@vectordevai/ui/signature/recipes/popover"
import { useLanguage } from "@/context/language"
import { chipLabel, WORKFLOW_CHIP, type Workflow } from "@/features/memory/workflow"
import { createWorkflowActions } from "@/features/memory/workflow-chip"
import { typographic } from "./format"

export function DefaultChip(props: { message: AssistantMessage }) {
  const language = useLanguage()
  const actions = createWorkflowActions(() => props.message)
  const [open, setOpen] = createSignal(false)
  // One sentence of what it ran with, and what that took the place of.
  const shaped = (workflow: Pick<Workflow, "effort" | "split" | "subagentModel">) => {
    const ran = [
      ...(workflow.effort ? [language.t("vxs.brainSession.default.effort")] : []),
      ...(workflow.split ? [language.t("vxs.brainSession.default.solo")] : []),
      ...(workflow.subagentModel ? [language.t("vxs.brainSession.default.small")] : []),
      ...(workflow.effort ? [language.t("vxs.brainSession.default.instead")] : []),
    ].join(", ")
    return ran.charAt(0).toUpperCase() + ran.slice(1)
  }
  let surface: HTMLElement | undefined
  createEffect(() => {
    if (actions.stopped()) surface?.focus({ preventScroll: true })
  })
  return (
    <Show when={props.message.workflow}>
      {(workflow) => (
        <VxsPopover open={open()} onOpenChange={setOpen} placement="top-start">
          <VxsPopoverTrigger
            type="button"
            data-brain-session="chip"
            title={language.t("vxs.brainSession.default.title")}
          >
            <VxsIcon name="sliders" size={12} stroke={1.5} />
            <span data-slot="label">{chipLabel(workflow())}</span>
            <span data-slot="why">{language.t("vxs.brainSession.default.why")}</span>
          </VxsPopoverTrigger>
          <VxsPopoverContent
            ref={(element: HTMLElement) => (surface = element)}
            width={360}
            flush
            data-brain-session="default"
            aria-label={language.t("vxs.brainSession.default.dialog")}
          >
            <p data-slot="text">{shaped(workflow())}</p>
            <p>{typographic(workflow().reason)}</p>
            <p>{typographic(WORKFLOW_CHIP.own)}</p>
            <div data-slot="actions">
              <VxsButton
                kind="ghost"
                size={24}
                onClick={() => {
                  setOpen(false)
                  actions.insights()
                }}
              >
                {language.t("vxs.brainSession.default.insights")}
              </VxsButton>
              <Show when={!actions.stopped()}>
                <VxsButton kind="ghost" size={24} onClick={() => void actions.stop()}>
                  {WORKFLOW_CHIP.stop}
                </VxsButton>
              </Show>
            </div>
            <Show when={actions.stopped() !== undefined}>
              <p role="status">
                {actions.stopped() ? language.t("vxs.brainSession.default.stopped") : WORKFLOW_CHIP.failed}
              </p>
            </Show>
          </VxsPopoverContent>
        </VxsPopover>
      )}
    </Show>
  )
}
