// Where a public copy that ends early may end: at a question of the user's, with its whole answer.
import { userMessages } from "@/components/session/user-messages"

export function shareEnds(input: {
  data: Parameters<typeof userMessages>[0]
  sessionID: string
  /** The first message an undo took back. The chat hides it and what follows, so no copy ends there. */
  undone?: string
  /** What a message that holds only files is called. */
  attachment: string
}) {
  const kept = (id: string) => !input.undone || id < input.undone
  /** Oldest first. */
  const questions = userMessages(input.data, input.sessionID, input.attachment)
    .filter((message) => kept(message.id))
    .toReversed()
  return {
    questions,
    /** The question being read: a message without words of the user's own belongs to the one before it. */
    reading: (id: string | undefined) => questions.findLast((message) => !id || message.id <= id) ?? questions[0],
    /**
     * The last message of the answer. After an automatic summary the engine links the rest of an answer to a hidden
     * message of its own, which stands between this question and the next.
     */
    end: (id: string) => {
      const next = questions.find((message) => message.id > id)?.id
      return (
        input.data.message[input.sessionID]?.findLast(
          (message) =>
            message.role === "assistant" &&
            kept(message.id) &&
            message.parentID >= id &&
            (!next || message.parentID < next),
        )?.id ?? id
      )
    },
  }
}
