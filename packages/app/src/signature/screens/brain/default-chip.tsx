// The "Learned default · Why" chip under a reply, as the Brain board draws it (tab=chat, U29B). What it says and what its
// two buttons do are today's (features/memory/workflow.ts and workflow-chip.tsx). Looks: in-session.css.

import { createEffect, createSignal, Show } from "solid-js"
import type { AssistantMessage } from "@vectordevai/sdk/v2/client"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsPopover, VxsPopoverContent, VxsPopoverTrigger } from "@vectordevai/ui/signature/recipes/popover"
import { useLanguage } from "@/context/language"
import { changed, chipLabel, WORKFLOW_CHIP } from "@/features/memory/workflow"
import { createWorkflowActions } from "@/features/memory/workflow-chip"
import { typographic } from "./format"

export function DefaultChip(props: { message: AssistantMessage }) {
  const language = useLanguage()
  const actions = createWorkflowActions(() => props.message)
  const [open, setOpen] = createSignal(false)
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
            <p data-slot="text">{typographic(changed(workflow()))}</p>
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
