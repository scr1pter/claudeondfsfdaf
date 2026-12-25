// The question before the first prompt to a free model that may train on prompts, in the Signature look (Models board,
// view=training; U24B). Its words are consent text and stay the app's own (utils/free-model-policy-notice.ts). Closing
// it in any way is the same as "Don't send"; the host that opened it hears of both.

import { Dialog } from "@kobalte/core/dialog"
import { FREE_MODELS_TITLE, freeModelName, freeModelSource } from "@vectordevai/core/free-model-choice"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { Show, type ComponentProps } from "solid-js"
import type { DialogFreeModelTraining } from "@/components/dialog-free-model-training"
import { useLanguage } from "@/context/language"
import { FREE_MODEL_TRAINING_QUESTION } from "@/utils/free-model-policy-notice"
import { trainingParagraphs } from "./training-text"

export function SignatureFreeModelTraining(props: ComponentProps<typeof DialogFreeModelTraining>) {
  const language = useLanguage()
  const text = trainingParagraphs(FREE_MODEL_TRAINING_QUESTION.description)
  return (
    <Dialog.Content
      data-vxs="dialog"
      data-vxs-models="training"
      style={{ width: "440px" }}
      onOpenAutoFocus={(event) => {
        // The dialog itself takes the focus: Enter has just sent the prompt, and held a moment too long it would press
        // whichever button had it.
        event.preventDefault()
        if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
      }}
    >
      <VxsDialogHeader
        title={FREE_MODEL_TRAINING_QUESTION.title}
        closeLabel={language.t("common.close")}
        closeTitle={language.t("common.close")}
      />
      <VxsDialogBody>
        <Dialog.Description as="div" data-slot="question" data-component="free-model-training">
          <Show when={text.lead}>
            <p>{text.lead}</p>
          </Show>
          <p>
            {text.before}
            <Show when={text.command}>
              <code>{text.command}</code>
            </Show>
            {text.after}
          </p>
        </Dialog.Description>
        <div data-slot="model">
          <span data-slot="glyph" aria-hidden="true">
            <VxsIcon name="generic-provider" size={14} />
          </span>
          <span data-slot="name" title={freeModelName(props.model)}>
            {freeModelName(props.model)}
          </span>
          <span data-slot="space" />
          <span data-slot="source">
            {props.model.freeModel?.source === "openrouter" ? freeModelSource(props.model) : FREE_MODELS_TITLE}
          </span>
        </div>
      </VxsDialogBody>
      <VxsDialogFooter>
        <VxsButton kind="ghost" data-action="free-model-training-cancel" onClick={props.onCancel}>
          {FREE_MODEL_TRAINING_QUESTION.cancel}
        </VxsButton>
        <VxsButton kind="primary" data-action="free-model-training-accept" onClick={props.onAccept}>
          {FREE_MODEL_TRAINING_QUESTION.accept}
        </VxsButton>
      </VxsDialogFooter>
    </Dialog.Content>
  )
}
