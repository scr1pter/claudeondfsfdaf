import type { FrameContext } from "@/signature/registry/context"
import type { approvalCount } from "./model"

export function approvedLabel(t: FrameContext["t"], count: ReturnType<typeof approvalCount>) {
  const key =
    count.unit === "changes"
      ? "vxs.review.approved.changes"
      : count.total === 1
        ? "vxs.review.approved.filesOne"
        : "vxs.review.approved.files"
  return t(key, { count: count.approved, total: count.total })
}

/** Where a merge goes, said before it happens. `path` is the repository's folder. */
export function intoLabel(t: FrameContext["t"], path: string, branch?: string) {
  const repository = path.split(/[\\/]/).filter(Boolean).at(-1) ?? ""
  return branch ? t("vxs.review.into", { branch, repository }) : t("vxs.review.intoNoBranch", { repository })
}
