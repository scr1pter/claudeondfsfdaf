// Where a public copy that ends early may end: at a message of the user's, with its whole answer.
import type { Message, UserMessage } from "@vectordevai/sdk/v2/client"
import { userMessages } from "@/components/session/user-messages"

// What the engine writes for the person when they run a command line (packages/engine/src/session/prompt.ts).
const SHELL = "The following tool was executed by the user"

export function shareEnds(input: {
  data: Parameters<typeof userMessages>[0]
  sessionID: string
  /** The first message an undo took back. The chat hides it and what follows, so no copy ends there. */
  undone?: string
  /** What a message that holds only files is called. */
  attachment: string
}) {
  const kept = (input.data.message[input.sessionID] ?? []).filter(
    (message) => !input.undone || message.id < input.undone,
  )
  const parts = (id: string) => input.data.part[id] ?? []
  const words = new Map(userMessages(input.data, input.sessionID).map((message) => [message.id, message.text]))
  const name = (message: UserMessage) => {
    const text = words.get(message.id)
    if (text?.trim()) return text
    if (parts(message.id).some((part) => part.type === "file")) return input.attachment
    const task = parts(message.id).find((part) => part.type === "subtask")
    if (task) return task.command ? `/${task.command}` : task.description
    // A command line of the person's own has no turn of a model: its answer is the command and nothing else.
    const answer = kept.find((reply) => reply.role === "assistant" && reply.parentID === message.id)
    const run = answer && parts(answer.id)
    if (!run?.length || !run.every((part) => part.type === "tool" && part.tool === "bash")) return
    const command = run.flatMap((part) => (part.type === "tool" ? [part.state.input.command] : []))[0]
    return typeof command === "string" ? `$ ${command.replace(/\n/g, " ").slice(0, 200)}` : undefined
  }
  const questions = kept.flatMap((message) => {
    const text = message.role === "user" && name(message)
    return text ? [{ id: message.id, text, created: message.time.created }] : []
  })
  const named = new Set(questions.map((question) => question.id))
  // Written by the engine to go on with the same answer: an automatic summary, and its word to continue. Any other
  // message without a name is not known to be one, so an answer stops before it.
  const automatic = (message: Message) =>
    message.role === "user" &&
    !named.has(message.id) &&
    parts(message.id).length > 0 &&
    parts(message.id).every(
      (part) => part.type === "compaction" || (part.type === "text" && !!part.synthetic && part.text !== SHELL),
    )
  /** The person's message that each of the engine's own stands behind, in the order given. */
  const behind = (list: Message[]) =>
    new Map(
      list
        .filter((message) => message.role === "user")
        .flatMap((message, index, users) =>
          automatic(message)
            ? [[message.id, users.slice(0, index).findLast((other) => !automatic(other))?.id] as const]
            : [],
        ),
    )
  // The sender's clock makes the id of the person's messages, the engine's clock their time. When the two orders do not
  // agree, a message of the engine's belongs to no question, so no copy takes along what stands behind a later one.
  const written = kept.toSorted((a, b) => a.time.created - b.time.created || (a.id < b.id ? -1 : 1))
  const byID = behind(kept)
  const byTime = behind(written)
  const owner = (id: string) => (byID.has(id) && byID.get(id) === byTime.get(id) ? byID.get(id) : undefined)
  return {
    /** Oldest first. */
    questions,
    /** The question being read: a message of the engine's own belongs to the one before it. */
    reading: (id: string | undefined) => {
      const at = id && (owner(id) ?? id)
      return questions.findLast((question) => !at || question.id <= at) ?? questions[0]
    },
    /** The last message of the answer, also of the part that goes on after an automatic summary. */
    end: (id: string) =>
      written.findLast(
        (message) => message.role === "assistant" && (message.parentID === id || owner(message.parentID) === id),
      )?.id ?? id,
  }
}
