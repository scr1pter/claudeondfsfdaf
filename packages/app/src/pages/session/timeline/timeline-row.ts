import type { FreeModelsLimitNotice } from "@vectordevai/core/free-model-choice"
import type { BudgetStopNotice } from "@/components/budget-stop-copy"
import type { SnapshotFileDiff } from "@vectordevai/sdk/v2"
import type { PartGroup } from "@vectordevai/session-ui/message-part"
import type { SessionReview } from "@/features/vectorscope/session-reviews-model"
import { Data, Equal } from "effect"

export type SummaryDiff = SnapshotFileDiff & { file: string }

export namespace TimelineRow {
  export class TurnGap extends Data.TaggedClass("TurnGap")<{
    userMessageID: string
  }> {}
  export class CommentStrip extends Data.TaggedClass("CommentStrip")<{
    userMessageID: string
  }> {}
  export class UserMessage extends Data.TaggedClass("UserMessage")<{
    userMessageID: string
    anchor: boolean
  }> {}
  export class TurnDivider extends Data.TaggedClass("TurnDivider")<{
    userMessageID: string
    label: "compaction" | "interrupted"
  }> {}
  export class AssistantPart extends Data.TaggedClass("AssistantPart")<{
    userMessageID: string
    group: PartGroup
    previousAssistantPart: boolean
  }> {}
  export class Thinking extends Data.TaggedClass("Thinking")<{
    userMessageID: string
    reasoningHeading?: string
  }> {}
  export class DiffSummary extends Data.TaggedClass("DiffSummary")<{
    userMessageID: string
    diffs: SummaryDiff[]
  }> {}
  /** The turn's "Used from memory" footer: what recall put in its request. */
  export class MemoryUsed extends Data.TaggedClass("MemoryUsed")<{
    userMessageID: string
  }> {}
  export class Error extends Data.TaggedClass("Error")<{
    userMessageID: string
    text: string
    freeLimit?: FreeModelsLimitNotice & { messageID: string; modelID: string }
    codium?: "credits" | "sign-in" | "unavailable"
    budgetStop?: BudgetStopNotice
  }> {}
  /** Signature: a Vectorscope review started from this conversation, where it started. */
  export class Review extends Data.TaggedClass("Review")<
    {
      userMessageID: string
    } & SessionReview
  > {}
  export class Retry extends Data.TaggedClass("Retry")<{
    userMessageID: string
  }> {}

  export type TimelineRow =
    | TurnGap
    | CommentStrip
    | UserMessage
    | TurnDivider
    | AssistantPart
    | Thinking
    | DiffSummary
    | MemoryUsed
    | Error
    | Review
    | Retry

  export const key = (row: TimelineRow) => {
    switch (row._tag) {
      case "TurnGap":
        return `turn-gap:${row.userMessageID}`
      case "CommentStrip":
        return `comment-strip:${row.userMessageID}`
      case "UserMessage":
        return `user-message:${row.userMessageID}`
      case "TurnDivider":
        return `turn-divider:${row.userMessageID}:${row.label}`
      case "AssistantPart":
        return `assistant-part:${row.userMessageID}:${row.group.key}`
      case "Thinking":
        return `thinking:${row.userMessageID}`
      case "DiffSummary":
        return `diff-summary:${row.userMessageID}`
      case "MemoryUsed":
        return `memory-used:${row.userMessageID}`
      case "Error":
        return `error:${row.userMessageID}`
      case "Review":
        return `review:${row.runID}`
      case "Retry":
        return `retry:${row.userMessageID}`
    }
  }

  export function equals(a: TimelineRow, b: TimelineRow) {
    return Equal.equals(a, b)
  }
}
