import { Binary } from "@vectordevai/core/util/binary"
import type { AssistantMessage, Message, Part, SessionStatus, UserMessage } from "@vectordevai/sdk/v2"
import { Equal } from "effect"
import { createMemo, mapArray, type Accessor } from "solid-js"
import { runPartIDs } from "@vectordevai/session-ui/message-part"
import type { SessionReview } from "@/features/vectorscope/session-reviews-model"
import { same } from "@/utils/same"
import { reuseTimelineRows } from "./row-reconciliation"
import { Timeline, TimelineRow } from "./rows"

export { reuseTimelineRows } from "./row-reconciliation"

const emptyAssistantMessages: AssistantMessage[] = []

export function createTimelineProjection(input: {
  messages: Accessor<Message[]>
  userMessages: Accessor<UserMessage[]>
  parts: (messageID: string) => Part[]
  status: Accessor<SessionStatus>
  showReasoningSummaries: Accessor<boolean>
  /** The Signature design: the reviews started from this session, oldest first, and a file's path in the repository. */
  signature?: Accessor<{ reviews: readonly SessionReview[]; path: (file: string) => string } | undefined>
}) {
  const messageByID = createMemo(() => new Map(input.messages().map((message) => [message.id, message] as const)))
  const assistantMessagesByParent = createMemo(() => {
    const result = new Map<string, AssistantMessage[]>()
    input.messages().forEach((message) => {
      if (message.role !== "assistant") return
      const messages = result.get(message.parentID)
      if (messages) {
        messages.push(message)
        return
      }
      result.set(message.parentID, [message])
    })
    return result
  })
  const activeMessageID = createMemo(() => {
    const parentID = input
      .messages()
      .findLast(
        (message): message is AssistantMessage =>
          message.role === "assistant" && typeof message.time.completed !== "number",
      )?.parentID
    if (parentID) {
      const messages = input.messages()
      const result = Binary.search(messages, parentID, (message) => message.id)
      const message = result.found ? messages[result.index] : messages.find((item) => item.id === parentID)
      if (message?.role === "user") return message.id
    }

    if (input.status().type === "idle") return
    return input.messages().findLast((message) => message.role === "user")?.id
  })
  const signaturePath = createMemo(() => input.signature?.()?.path)
  // When the message after each of the user's was sent, looked up once for all turns.
  const nextSent = createMemo(() => {
    if (!signaturePath()) return
    // Every message counts here, those a rewind hides too: their reviews go with them.
    const messages = input.messages().filter((message) => message.role === "user")
    return new Map(
      messages.map((message, index) => [message.id, messages[index + 1]?.time.created ?? Infinity] as const),
    )
  })
  const messageRowMemos = createMemo(
    mapArray(input.userMessages, (userMessage, indexAccessor) => {
      // A message or a review of another turn leaves both lists as they were, and with them this turn's rows.
      const assistantMessages = createMemo(
        () => assistantMessagesByParent().get(userMessage.id) ?? emptyAssistantMessages,
        undefined,
        { equals: same },
      )
      // A turn owns the reviews that started before the next message was sent.
      const reviews = createMemo(
        () => {
          const next = nextSent()?.get(userMessage.id) ?? Infinity
          return input
            .signature?.()
            ?.reviews.filter((review) => review.startedAt >= userMessage.time.created && review.startedAt < next)
        },
        undefined,
        { equals: (a, b) => Equal.equals(a, b) },
      )
      return createMemo((previous: TimelineRow.TimelineRow[] | undefined) => {
        const path = signaturePath()
        return reuseTimelineRows(
          previous,
          Timeline.constructMessageRows(
            userMessage,
            input.parts,
            assistantMessages(),
            indexAccessor(),
            input.showReasoningSummaries(),
            input.status().type,
            activeMessageID() === userMessage.id,
            path && { path, reviews: reviews() ?? [] },
          ),
        )
      })
    }),
  )
  const rows = createMemo((previous: TimelineRow.TimelineRow[] | undefined) =>
    reuseTimelineRows(
      previous,
      messageRowMemos().flatMap((memo) => memo()),
    ),
  )
  const rowByKey = createMemo(() => new Map(rows().map((row) => [TimelineRow.key(row), row] as const)))
  const messageRowIndex = createMemo(() => {
    const result = new Map<string, number>()
    rows().forEach((row, index) => {
      if (!("userMessageID" in row) || result.has(row.userMessageID)) return
      result.set(row.userMessageID, index)
    })
    return result
  })
  const messageLastRowIndex = createMemo(() => {
    const result = new Map<string, number>()
    rows().forEach((row, index) => {
      if ("userMessageID" in row) result.set(row.userMessageID, index)
    })
    return result
  })
  const lastAssistantGroupKey = createMemo(() => {
    const result = new Map<string, string>()
    rows().forEach((row) => {
      if (row._tag === "AssistantPart") result.set(row.userMessageID, row.group.key)
    })
    return result
  })
  // Parts a Hands run card holds render inside it, never as a row of their own (D8).
  const runParts = createMemo(() =>
    runPartIDs(rows().flatMap((row) => (row._tag === "AssistantPart" ? [row.group] : []))),
  )

  return {
    activeMessageID,
    assistantMessagesByParent,
    lastAssistantGroupKey,
    messageByID,
    messageRowIndex,
    messageLastRowIndex,
    rowByKey,
    rows,
    runParts,
  }
}
