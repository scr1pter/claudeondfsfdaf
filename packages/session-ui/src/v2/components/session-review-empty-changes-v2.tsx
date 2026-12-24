import { useI18n } from "@vectordevai/ui/context/i18n"
import { Icon } from "@vectordevai/ui/v2/icon"
import "./session-review-v2.css"

/** `problem` is why the changes could not be read, which is not the same as there being none. */
export function SessionReviewEmptyChangesV2(props: { problem?: string }) {
  const i18n = useI18n()

  return (
    <div data-slot="session-review-v2-empty-changes">
      <Icon name="review" size="large" />
      <div data-slot="session-review-v2-empty-changes-title">
        {props.problem
          ? i18n.t("ui.sessionReviewV2.empty.problem.title")
          : i18n.t("ui.sessionReviewV2.empty.changes.title")}
      </div>
      <div data-slot="session-review-v2-empty-changes-description">
        {props.problem || i18n.t("ui.sessionReviewV2.empty.changes.description")}
      </div>
    </div>
  )
}
