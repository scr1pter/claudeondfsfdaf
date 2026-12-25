import {
  freeModelsLimitNotice,
  freeModelsLimitTitle,
  type FreeModelsLimitNotice,
} from "@vectordevai/core/free-model-choice"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { parseCommentNote, readCommentMetadata } from "@/utils/comment-note"
import { budgetStopNotice, type BudgetStopNotice } from "@/components/budget-stop-copy"
import { AssistantMessage, Part, SessionStatus, SnapshotFileDiff, UserMessage } from "@vectordevai/sdk/v2"
import { groupParts, renderable, runOpen, type PartGroup } from "@vectordevai/session-ui/message-part"
import { runningTool } from "@/pages/session/running-tool"
import type { SessionReview } from "@/features/vectorscope/session-reviews-model"
import { recallOf } from "@vectordevai/session-ui/knowledge-citations"
import { editedFiles } from "./edited-files"
import { TimelineRow, type SummaryDiff } from "./timeline-row"

export { TimelineRow, type SummaryDiff } from "./timeline-row"

export type TimelineRowMap = {
  TurnGap: { userMessageID: string }
  CommentStrip: {
    userMessageID: string
  }
  UserMessage: {
    userMessageID: string
    anchor: boolean
  }
  TurnDivider: {
    userMessageID: string
    label: "compaction" | "interrupted"
  }
  AssistantPart: {
    userMessageID: string
    group: PartGroup
    previousAssistantPart: boolean
  }
  Thinking: { userMessageID: string; reasoningHeading?: string }
  Review: { userMessageID: string } & SessionReview
  Retry: { userMessageID: string }
  DiffSummary: { userMessageID: string; diffs: SummaryDiff[] }
  MemoryUsed: { userMessageID: string }
  Error: {
    userMessageID: string
    text: string
    freeLimit?: FreeModelsLimitNotice & { messageID: string; modelID: string }
    codium?: "credits" | "sign-in" | "unavailable"
    budgetStop?: BudgetStopNotice
  }
}

export namespace Timeline {
  export function constructMessageRows(
    userMessage: UserMessage,
    getMessageParts: (messageID: string) => Part[],
    assistantMessages: AssistantMessage[],
    index: number,
    showReasoning: boolean,
    status: SessionStatus["type"],
    isActive: boolean,
    // The Signature design, with the Vectorscope reviews started during this turn, oldest first.
    signature?: { reviews: readonly SessionReview[]; path: (file: string) => string },
  ) {
    const rows: TimelineRow.TimelineRow[] = []

    const previousUserMessage = index > 0
    const userParts = getMessageParts(userMessage.id)
    const comments = userParts.flatMap((p) => MessageComment.fromPart(p) ?? [])
    const interruptedMessageIndex = assistantMessages.findIndex((m) => m.error?.name === "MessageAbortedError")
    const interrupted = interruptedMessageIndex !== -1
    const failed = assistantMessages.find((m) => m.error && m.error.name !== "MessageAbortedError")
    const error = failed?.error
    // Until its summary is written, a compaction has replaced nothing, nor has one that failed or was stopped: the model
    // still gets the whole conversation.
    const compacted =
      !failed &&
      !interrupted &&
      userParts.some((p) => p.type === "compaction") &&
      assistantMessages.some((m) => m.summary && m.finish)

    const assistantPartRefs = assistantMessages.flatMap((message, messageIndex) =>
      getMessageParts(message.id)
        .filter((part) => renderable(part, showReasoning))
        .map((part) => ({ messageID: message.id, messageIndex, part })),
    )
    // While this turn works, notes after its latest computer step stay in the run card, unless it waits on a
    // question (see groupParts and runOpen).
    const working = runOpen(
      isActive && status !== "idle",
      assistantMessages.map((message) => getMessageParts(message.id)),
    )
    const assistantItems = interrupted
      ? [
          ...groupParts(
            assistantPartRefs.filter((ref) => ref.messageIndex <= interruptedMessageIndex),
            false,
            !!signature,
          ).map((group) => ({
            type: "part" as const,
            group,
          })),
          { type: "interrupted" as const },
          ...groupParts(
            assistantPartRefs.filter((ref) => ref.messageIndex > interruptedMessageIndex),
            working,
            !!signature,
          ).map((group) => ({
            type: "part" as const,
            group,
          })),
        ]
      : groupParts(assistantPartRefs, working, !!signature).map((group) => ({ type: "part" as const, group }))
    if (previousUserMessage) rows.push(new TimelineRow.TurnGap({ userMessageID: userMessage.id }))

    if (comments.length > 0)
      rows.push(
        new TimelineRow.CommentStrip({
          userMessageID: userMessage.id,
        }),
      )

    rows.push(
      new TimelineRow.UserMessage({
        userMessageID: userMessage.id,
        anchor: comments.length === 0,
      }),
    )

    if (compacted) {
      rows.push(
        new TimelineRow.TurnDivider({
          userMessageID: userMessage.id,
          label: "compaction",
        }),
      )
    }

    // A review stands where it started: above the first row whose work began after it, else under the whole turn.
    const reviews = [...(signature?.reviews ?? [])]
    const review = (item: SessionReview) => new TimelineRow.Review({ userMessageID: userMessage.id, ...item })
    const startOf = reviews.length > 0 ? partStarts(assistantMessages, assistantPartRefs) : undefined

    let assistantGroupIndex = 0
    assistantItems.forEach((item) => {
      if (startOf && item.type === "part") {
        const first = item.group.type === "part" ? item.group.ref : item.group.refs[0]
        const start = first && startOf.get(first.partID)
        while (start !== undefined && reviews[0] && reviews[0].startedAt < start) rows.push(review(reviews.shift()!))
      }
      if (item.type === "interrupted") {
        rows.push(
          new TimelineRow.TurnDivider({
            userMessageID: userMessage.id,
            label: "interrupted",
          }),
        )
        return
      }

      rows.push(
        new TimelineRow.AssistantPart({
          userMessageID: userMessage.id,
          group: item.group,
          previousAssistantPart: assistantGroupIndex > 0,
        }),
      )
      assistantGroupIndex += 1
    })

    // Signature: the running tool's own row says what happens, so "Thinking" shows only while no tool runs.
    const tool = signature && runningTool(assistantMessages.flatMap((message) => getMessageParts(message.id)))
    if (isActive && status === "busy" && !error && !tool && (showReasoning ? assistantPartRefs.length === 0 : true)) {
      const heading = assistantMessages
        .flatMap((message) => getMessageParts(message.id))
        .map((part) => (part.type === "reasoning" && part.text ? reasoningHeading(part.text) : undefined))
        .find((value): value is string => !!value)

      rows.push(
        new TimelineRow.Thinking({
          userMessageID: userMessage.id,
          reasoningHeading: heading,
        }),
      )
    }

    if (isActive && status === "retry") rows.push(new TimelineRow.Retry({ userMessageID: userMessage.id }))

    const diffs = (userMessage.summary?.diffs ?? [])
      .reduceRight<SummaryDiff[]>((result, diff) => {
        if (!isSummaryDiff(diff)) return result
        if (result.some((item) => item.file === diff.file)) return result
        result.push(diff)
        return result
      }, [])
      .reverse()
    // Signature: a card inside the turn that already names every file is not repeated under it.
    const shown = () => {
      if (!signature) return false
      const parts = new Map(assistantPartRefs.map((ref) => [ref.part.id, ref.part] as const))
      return assistantItems.some((item) => {
        if (item.type !== "part" || item.group.type !== "edits") return false
        const files = new Set(
          item.group.refs.flatMap((ref) => {
            const part = parts.get(ref.partID)
            return part?.type === "tool" ? editedFiles(part, signature.path).map((file) => file.file) : []
          }),
        )
        return diffs.every((diff) => files.has(diff.file))
      })
    }
    // The turn has to be over first: looking through its files is work that no streamed word may repeat.
    if (diffs.length > 0 && (status === "idle" || !isActive) && !shown()) {
      rows.push(
        new TimelineRow.DiffSummary({
          userMessageID: userMessage.id,
          diffs,
        }),
      )
    }

    // What Vector brought in from memory, once the turn is done.
    if ((status === "idle" || !isActive) && userParts.some((part) => (recallOf(part)?.ids.length ?? 0) > 0))
      rows.push(new TimelineRow.MemoryUsed({ userMessageID: userMessage.id }))

    rows.push(...reviews.map(review))

    if (error) {
      const data = error.data?.message
      const freeLimit = freeModelsLimitNotice(error)
      const codium = ModelPlanStatus.failureAction(error)
      const budgetStop = budgetStopNotice(failed)
      rows.push(
        new TimelineRow.Error({
          userMessageID: userMessage.id,
          ...(codium ? { codium } : {}),
          ...(freeLimit && failed
            ? { freeLimit: { ...freeLimit, messageID: failed.id, modelID: failed.modelID } }
            : {}),
          ...(budgetStop ? { budgetStop } : {}),
          text: freeLimit
            ? freeModelsLimitTitle(freeLimit)
            : unwrapErrorMessage(
                typeof data === "string" ? data : data === undefined || data === null ? "" : String(data),
              ),
        }),
      )
    }

    return rows
  }

  /** When each part began, as the engine stamps it; a part without a stamp began with its message. */
  function partStarts(messages: AssistantMessage[], refs: { messageID: string; part: Part }[]) {
    const created = new Map(messages.map((message) => [message.id, message.time.created] as const))
    return new Map(
      refs.map((ref) => {
        const part = ref.part
        const time =
          part.type === "tool"
            ? "time" in part.state
              ? part.state.time.start
              : undefined
            : part.type === "text" || part.type === "reasoning"
              ? part.time?.start
              : undefined
        return [part.id, time ?? created.get(ref.messageID) ?? 0] as const
      }),
    )
  }

  function isSummaryDiff(value: SnapshotFileDiff): value is SummaryDiff {
    return typeof value.file === "string"
  }

  function reasoningHeading(text: string) {
    const markdown = text.replace(/\r\n?/g, "\n")
    const html = markdown.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i)
    if (html?.[1]) {
      const value = cleanHeading(html[1].replace(/<[^>]+>/g, " "))
      if (value) return value
    }

    const atx = markdown.match(/^\s{0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/m)
    if (atx?.[1]) {
      const value = cleanHeading(atx[1])
      if (value) return value
    }

    const setext = markdown.match(/^([^\n]+)\n(?:=+|-+)\s*$/m)
    if (setext?.[1]) {
      const value = cleanHeading(setext[1])
      if (value) return value
    }

    const strong = markdown.match(/^\s*(?:\*\*|__)(.+?)(?:\*\*|__)\s*$/m)
    if (strong?.[1]) {
      const value = cleanHeading(strong[1])
      if (value) return value
    }
  }

  function cleanHeading(value: string) {
    return value
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[*_~]+/g, "")
      .trim()
  }

  function unwrapErrorMessage(message: string) {
    const text = message.replace(/^Error:\s*/, "").trim()

    const parse = (value: string) => {
      try {
        return JSON.parse(value) as unknown
      } catch {
        return undefined
      }
    }

    const read = (value: string) => {
      const first = parse(value)
      if (typeof first !== "string") return first
      return parse(first.trim())
    }

    let json = read(text)

    if (json === undefined) {
      const start = text.indexOf("{")
      const end = text.lastIndexOf("}")
      if (start !== -1 && end > start) json = read(text.slice(start, end + 1))
    }

    if (!record(json)) return message

    const err = record(json.error) ? json.error : undefined
    if (err) {
      const type = typeof err.type === "string" ? err.type : undefined
      const msg = typeof err.message === "string" ? err.message : undefined
      if (type && msg) return `${type}: ${msg}`
      if (msg) return msg
      if (type) return type
      const code = typeof err.code === "string" ? err.code : undefined
      if (code) return code
    }

    const msg = typeof json.message === "string" ? json.message : undefined
    if (msg) return msg

    const reason = typeof json.error === "string" ? json.error : undefined
    if (reason) return reason

    return message
  }

  function record(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === "object" && !Array.isArray(value)
  }
}

export namespace MessageComment {
  export type MessageComment = {
    path: string
    comment: string
    /** On a step of the plan, not on a file. */
    plan?: true
    selection?: {
      startLine: number
      endLine: number
    }
  }

  export const fromPart = (part: Part): MessageComment | undefined => {
    if (part.type !== "text" || !part.synthetic) return
    const next = readCommentMetadata(part.metadata) ?? parseCommentNote(part.text)
    if (!next) return
    return {
      path: next.path,
      comment: next.comment,
      ...("plan" in next && next.plan ? { plan: true as const } : {}),
      selection: next.selection
        ? {
            startLine: next.selection.startLine,
            endLine: next.selection.endLine,
          }
        : undefined,
    }
  }
}
