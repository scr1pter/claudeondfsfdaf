// A comment on a step of the plan, waiting in the composer: "Plan · Step 3" and what it says. It opens the plan.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { useParams } from "@solidjs/router"
import { planComposer } from "@/components/prompt-input/plan-send"
import type { ContextItem } from "@/context/prompt"
import { useLanguage } from "@/context/language"
import { useOpenPlan } from "./plan-shown"

export function PlanChip(props: { item: ContextItem; onRemove: () => void }) {
  const language = useLanguage()
  const params = useParams()
  const open = useOpenPlan()
  const title = () => language.t("vxs.plan.comment.label", { step: props.item.plan?.number ?? 0 })
  return (
    <div data-vxs-plan="chip" title={props.item.plan?.title}>
      <button type="button" data-slot="open" onClick={open}>
        <span data-slot="glyph" aria-hidden="true">
          <VxsIcon name="checklist" size={14} />
        </span>
        <span data-slot="words">
          <span data-slot="name">{title()}</span>
          <span data-slot="comment">{props.item.comment}</span>
        </span>
      </button>
      <button
        type="button"
        data-slot="remove"
        aria-label={language.t("vxs.plan.comment.removeNamed", { label: title() })}
        title={language.t("vxs.composer.attachment.removeTip")}
        onClick={() => {
          // The button goes with the comment; the composer keeps the keyboard.
          const composer = params.id ? planComposer(params.id) : undefined
          props.onRemove()
          composer?.focus()
        }}
      >
        <svg
          width="10"
          height="10"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
        </svg>
      </button>
    </div>
  )
}
