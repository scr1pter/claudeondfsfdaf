// A finding of a review that was started from the conversation, under the review's row (Chat board, FRAME 6.6). What can
// be done with it is what the review itself offers (features/pull-requests/finding-actions).
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { REMEMBER_COPY, type ReviewFindingView } from "@/features/pull-requests/ai-review"
import { REMEMBER, REMEMBERED, type FindingActions } from "@/features/pull-requests/finding-actions"
import { oneKey } from "@/utils/one-press"
import { Check, Lens } from "./icons"
import { FindingActionRow, followFinding, Suggestion, Ticked } from "./review/finding-parts"

export function ChatFinding(props: {
  finding: ReviewFindingView
  actions: FindingActions
  onOpen?: (file: string) => void
  onAsk: () => void
  onWorkspace: (() => void) | undefined
  /** "Don't flag this again" can save its rule. */
  remember: boolean
}) {
  const language = useLanguage()
  const finding = () => props.finding
  const reason = () => props.actions.dismissed()[finding().id]
  const severity = () => language.t(`vxs.vectorscope.finding.${finding().severity}`)
  const why = () => {
    if (reason() === REMEMBER) return REMEMBER_COPY.saving
    if (reason() === REMEMBERED || reason() === "Dismissed") return reason()
    return language.t("vxs.vectorscope.finding.dismissedFor", { reason: reason() ?? "" })
  }
  let card: HTMLElement | undefined
  const follow = (part: string) => followFinding(() => card, part)

  return (
    <article
      ref={(el) => (card = el)}
      aria-label={language.t(reason() ? "vxs.vectorscope.finding.dismissed" : "vxs.vectorscope.finding", {
        severity: severity(),
        title: finding().title.replaceAll("`", ""),
      })}
      data-vxs-part="vr-finding"
      data-chat=""
      data-severity={finding().severity}
      data-dismissed={reason() ? "" : undefined}
    >
      <div data-vxs-part="vr-finding-head">
        <span data-vxs-part="vr-by" aria-hidden="true">
          <Lens size={14} />
        </span>
        <span data-vxs-part="vr-by-name">{language.t("vxs.vectorscope")}</span>
        <span data-vxs-part="vs-strip-dot" aria-hidden="true">
          ·
        </span>
        <span data-vxs-part="vr-word">
          <span data-vxs-part="vr-severity" aria-hidden="true" />
          {severity()}
        </span>
        <Show when={!reason()}>
          <span data-vxs-part="vs-gap" />
          <span data-vxs-part="vr-category">{finding().category}</span>
          <Show when={finding().verified}>
            <span data-vxs-part="vr-tag" title={language.t("vxs.vectorscope.finding.double.tip")}>
              <Check size={10} stroke={2.5} />
              {language.t("vxs.vectorscope.finding.checked")}
            </span>
          </Show>
        </Show>
      </div>
      <h5 data-vxs-part={reason() ? "vr-struck" : "vr-title"}>
        <Ticked text={finding().title} />
      </h5>
      <Show
        when={!reason()}
        fallback={
          <div data-vxs-part="vr-reason">
            <span>{why()}</span>
            {/* A rule from before its number was kept with the finding. */}
            <Show
              when={props.actions.canRestore(finding().id)}
              fallback={<span data-vxs-part="vs-note">{language.t("vxs.vectorscope.finding.rule")}</span>}
            >
              <VxsButton
                kind="ghost"
                size={24}
                data-vxs-part="vr-undo"
                onKeyDown={oneKey}
                onClick={() => {
                  props.actions.restore(finding())
                  follow("vr-dismiss")
                }}
              >
                {language.t("vxs.vectorscope.finding.undo")}
              </VxsButton>
            </Show>
          </div>
        }
      >
        <div data-vxs-part="vr-place">
          <button
            type="button"
            data-vxs-part="vr-location"
            title={language.t("vxs.vectorscope.finding.changes")}
            onClick={() => props.onOpen?.(finding().path)}
          >
            {`${finding().path}:${finding().line}`}
          </button>
          <Show when={finding().place !== "changed"}>
            <span data-vxs-part="vs-note">
              {language.t(
                finding().place === "outside"
                  ? "vxs.vectorscope.finding.outside"
                  : "vxs.vectorscope.finding.elsewhere.changes",
              )}
            </span>
          </Show>
        </div>
        <Show when={finding().body}>
          <p data-vxs-part="vr-body">
            <Ticked text={finding().body} />
          </p>
        </Show>
        <Show when={finding().fix}>{(fix) => <Suggestion fix={fix()} />}</Show>
        <FindingActionRow
          changes
          chat
          apply={finding().apply && (props.actions.applied()[finding().id] ?? "idle")}
          onApply={() => void props.actions.applyFix(finding())}
          ask="on"
          onAsk={props.onAsk}
          onWorkspace={props.onWorkspace}
          remember={props.remember}
          onDismiss={(value) => {
            void props.actions.dismiss(finding(), value)
            follow("vr-undo")
          }}
        />
      </Show>
    </article>
  )
}
