import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsEmpty } from "@vectordevai/ui/signature/recipes/empty"
import { useLanguage } from "@/context/language"

/** The Changes pane's empty state when the folder has no repository (U56.13). Nothing starts git without a click. */
export function GitOffer(props: { pending: boolean; onCreate: () => void }) {
  const language = useLanguage()
  return (
    <VxsEmpty
      title={language.t("session.review.noVcs.createGit.title")}
      description={language.t("session.review.noVcs.createGit.description")}
    >
      <VxsButton kind="secondary" disabled={props.pending} onClick={props.onCreate}>
        {props.pending
          ? language.t("session.review.noVcs.createGit.actionLoading")
          : language.t("session.review.noVcs.createGit.action")}
      </VxsButton>
    </VxsEmpty>
  )
}
