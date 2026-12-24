import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { onePress } from "@/features/cloud/hosted/signature-hosted-bar"
import type { UsedMonth } from "@/signature/screens/codium/codium-model"

/** Signature turn error: the diagnostics block (BLEND 4.7). The legacy `Card variant="error"` stays for the flag off. */
export function TurnErrorCard(props: { text: string; label?: string }) {
  return (
    <div role="alert" data-component="vxs-turn-error">
      <Show when={props.label}>
        <div data-slot="vxs-turn-error-label">{props.label}</div>
      </Show>
      <div data-slot="vxs-turn-error-text">{props.text}</div>
    </div>
  )
}

/**
 * A turn Codium did not run because this month's usage is gone (U32; Codium board, view=limit): when the plan renews or
 * ends, and the two ways on. Its look is in signature/screens/codium/codium.css.
 */
export function CodiumLimitCard(props: { month: UsedMonth; changePlan: () => void; chooseModel: () => void }) {
  const language = useLanguage()
  return (
    <section aria-label={language.t("vxs.codium.limit.label")} data-vxs-codium="limit">
      <div data-slot="title">
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <rect x="2" y="2" width="8" height="8" rx="1.5" transform="rotate(45 6 6)" fill="currentColor" />
        </svg>
        <span>{language.t("vxs.codium.limit.title")}</span>
      </div>
      <div data-slot="text">
        {language.t(
          props.month.next
            ? "vxs.codium.limit.switches"
            : props.month.ends
              ? "vxs.codium.limit.ends"
              : "vxs.codium.limit.renews",
          { plan: props.month.plan, date: props.month.date, next: props.month.next ?? "" },
        )}
      </div>
      <div data-slot="actions">
        <VxsButton
          kind="primary"
          title={language.t("vxs.codium.limit.change.tip")}
          onKeyDown={onePress}
          onClick={() => props.changePlan()}
        >
          {language.t("vxs.codium.limit.change")}
        </VxsButton>
        <VxsButton kind="secondary" aria-haspopup="menu" onKeyDown={onePress} onClick={() => props.chooseModel()}>
          {language.t("vxs.codium.limit.choose")}
        </VxsButton>
      </div>
    </section>
  )
}
