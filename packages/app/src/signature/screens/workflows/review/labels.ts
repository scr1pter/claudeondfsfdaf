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
