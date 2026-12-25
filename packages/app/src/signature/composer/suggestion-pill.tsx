// The two suggestions over the message box (SessionTools board, view=docks and docks2): hand a list of tasks to
// parallel workspaces, or use the model that did best on work like this. When they show, what the buttons do and what
// "Not now" remembers is components/prompt-input.tsx, as in the old shell; these only draw. Their look is in
// docks-session.css.

import { Show, type JSX } from "solid-js"
import { useLanguage } from "@/context/language"
import { modelVariantLabel } from "@/context/model-variant"
import type { TaskCategory } from "@/features/economics/economics-types"
import { keepKeyboard } from "./keep-keyboard"

function Pill(props: {
  kind: "delegate" | "model"
  glyph: JSX.Element
  /** The whole sentence, for a window too narrow to show it, and what it rests on. */
  title: string
  action: string
  /** What must be known before the action, in the yellow of the model picker's label. */
  caution?: string
  onUse: () => void
  onDismiss: () => void
  children: JSX.Element
}) {
  const language = useLanguage()
  return (
    <div ref={keepKeyboard} role="status" data-vxs-composer="suggestion" data-kind={props.kind}>
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        {props.glyph}
      </svg>
      <span data-slot="text" title={props.title}>
        {props.children}
      </span>
      <Show when={props.caution}>{(caution) => <span data-slot="caution">{caution()}</span>}</Show>
      <button type="button" data-action="suggestion-use" onClick={() => props.onUse()}>
        {props.action}
      </button>
      <button type="button" data-action="suggestion-dismiss" onClick={() => props.onDismiss()}>
        {language.t("vxs.composer.suggestion.dismiss")}
      </button>
    </div>
  )
}

/** "Looks like 3 independent tasks. Delegate to parallel workspaces?" */
export function SignatureDelegatePill(props: { count: number; onUse: () => void; onDismiss: () => void }) {
  const language = useLanguage()
  const text = () =>
    language.t(props.count === 1 ? "vxs.composer.suggestion.delegate.one" : "vxs.composer.suggestion.delegate.other", {
      count: props.count,
    })
  return (
    <Pill
      kind="delegate"
      title={text()}
      action={language.t("vxs.composer.suggestion.delegate.use")}
      onUse={props.onUse}
      onDismiss={props.onDismiss}
      glyph={
        <>
          <circle cx="6.5" cy="5.5" r="2" />
          <circle cx="17.5" cy="5.5" r="2" />
          <circle cx="12" cy="19" r="2" />
          <path d="M6.5 7.5v1a3 3 0 0 0 3 3h5a3 3 0 0 0 3-3v-1M12 11.5V17" />
        </>
      }
    >
      {text()}
    </Pill>
  )
}

/** "Suggested for bug fixes: a model and its effort". What it rests on is in the tooltip. */
export function SignatureModelPill(props: {
  category: TaskCategory
  model: string
  variant: string
  evidence: string
  /** The label of a free model that may train on prompts. */
  training?: string
  onUse: () => void
  onDismiss: () => void
}) {
  const language = useLanguage()
  const lead = () =>
    language.t("vxs.composer.suggestion.model", { work: language.t(`vxs.composer.suggestion.work.${props.category}`) })
  const choice = () =>
    language.t("vxs.composer.suggestion.choice", { model: props.model, effort: modelVariantLabel(props.variant) })
  return (
    <Pill
      kind="model"
      title={`${lead()} ${choice()}. ${props.evidence}`}
      action={language.t("vxs.composer.suggestion.model.use")}
      caution={props.training}
      onUse={props.onUse}
      onDismiss={props.onDismiss}
      glyph={<path d="M12 4l1.9 5.1L19 11l-5.1 1.9L12 18l-1.9-5.1L5 11l5.1-1.9z" />}
    >
      {lead()} <span data-slot="choice">{choice()}</span>
    </Pill>
  )
}
