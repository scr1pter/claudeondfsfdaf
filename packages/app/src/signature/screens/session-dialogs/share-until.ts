// Where a public copy that ends early may end: at a message of the user's, with its whole answer.
import type { Message, Part, UserMessage } from "@vectordevai/sdk/v2/client"

// What the engine writes for the person when they run a command line (packages/engine/src/session/prompt.ts).
const SHELL = "The following tool was executed by the user"

// The files the engine takes out of a question it asks again (its util/media.ts).
const isMedia = (mime: string) => mime.startsWith("image/") || mime === "application/pdf"

type Place = { id: string; created: number }
const place = (message: Message): Place => ({ id: message.id, created: message.time.created })

export function shareEnds(input: {
  data: { message: Record<string, Message[] | undefined>; part: Record<string, Part[] | undefined> }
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
  const line = (text: string) => text.replace(/\n/g, " ").slice(0, 200)
  const shell = (part: Part) => part.type === "text" && !!part.synthetic && part.text === SHELL
  // The engine's own word to continue after a summary, when it does not ask the question again.
  const goesOn = (id: string) => parts(id).some((part) => part.type === "text" && !!part.metadata?.compaction_continue)
  const name = (message: UserMessage) => {
    // The first text can be empty: a question with a picture, asked again after an overflow, says so in the next one.
    const text = parts(message.id)
      .flatMap((part) => (part.type === "text" && !part.synthetic && !part.ignored ? [part.text] : []))
      .find((item) => item.trim())
    if (text) return line(text)
    if (parts(message.id).some((part) => part.type === "file")) return input.attachment
    const task = parts(message.id).find((part) => part.type === "subtask")
    if (task) return task.command ? `/${task.command}` : task.description
    if (!parts(message.id).some(shell)) return
    // A command line of the person's own has no turn of a model: its answer is the command and nothing else.
    const answer = kept.find((reply) => reply.role === "assistant" && reply.parentID === message.id)
    const run = answer && parts(answer.id)
    if (!run?.length || !run.every((part) => part.type === "tool" && part.tool === "bash")) return
    const command = run.flatMap((part) => (part.type === "tool" ? [part.state.input.command] : []))[0]
    return typeof command === "string" ? `$ ${line(command)}` : undefined
  }
  // What the person put into a message, as the engine writes it down when it asks again: a picture becomes a line.
  const written = (id: string) =>
    parts(id).flatMap((part) => {
      if (part.type === "text") return part.synthetic ? [] : [part.text]
      if (part.type === "subtask") return [part.prompt]
      if (part.type !== "file") return []
      return [isMedia(part.mime) ? `[Attached ${part.mime}: ${part.filename ?? "file"}]` : part.url]
    })
  const summary = (id: string) => parts(id).find((part) => part.type === "compaction")
  // A question too long to answer is asked once more by the engine, behind the summary that made room for it
  // (packages/engine/src/session/compaction.ts). The person asked it once, so it is listed once, with that answer.
  const repeated = new Set(
    kept.flatMap((message, index) => {
      if (!summary(message.id)?.overflow) return []
      const made = kept.some(
        (reply) => reply.role === "assistant" && reply.parentID === message.id && reply.summary && !reply.error,
      )
      const asked = kept.slice(0, index).findLast((other) => other.role === "user" && !summary(other.id))
      const question = made && asked ? written(asked.id) : []
      if (!question.length) return []
      const again = kept
        .slice(index + 1)
        .find(
          (other) =>
            other.role === "user" &&
            (summary(other.id) || written(other.id).join("\0") === question.join("\0") || goesOn(other.id)),
        )
      return again && !summary(again.id) && !goesOn(again.id) ? [again.id] : []
    }),
  )
  const questions = kept.flatMap((message) => {
    const text = message.role === "user" && !repeated.has(message.id) && name(message)
    return text ? [{ id: message.id, text, created: message.time.created }] : []
  })
  const named = new Set(questions.map((question) => question.id))
  // Written by the engine to go on with the same answer: an automatic summary, its word to continue or the question once
  // more, a judge's verdict, a background agent's report. A summary the person asked for is theirs. Any other message without a name is
  // not known to be the engine's, so an answer stops before it.
  const automatic = (message: Message) =>
    repeated.has(message.id) ||
    (!named.has(message.id) &&
      parts(message.id).length > 0 &&
      parts(message.id).every(
        (part) =>
          (part.type === "compaction" && part.auto) || (part.type === "text" && !!part.synthetic && !shell(part)),
      ))
  // Read out of the store once: the search below goes through them for every answer.
  const own = kept.flatMap((message) => (message.role === "user" && !automatic(message) ? [place(message)] : []))
  // The sender's clock makes the id of the person's messages, the engine's clock their time. A question can reach the
  // engine late with an old id: from a second device, or because its picture was still being sent.
  const later = (a: Place, b: Place) => a.created - b.created || (a.id === b.id ? 0 : a.id < b.id ? -1 : 1)
  /**
   * The person's message that an answer with this parent belongs to: the newest before it by id, if nothing else of the
   * person's reached the engine after that one, unless the answer was begun without it. Else the answer may be to
   * either, and belongs to none.
   */
  const owner = (message: Place, parentID: string) => {
    const before = own.filter((other) => later(other, message) <= 0)
    const asked = before.findLast((other) => other.id <= parentID)
    if (!asked) return
    // The engine answers the newest id, so one with a newer id than the parent had not reached it yet.
    const unseen = (other: Place) => asked.id === parentID && other.id > parentID
    return before.some((other) => later(other, asked) > 0 && !unseen(other)) ? undefined : asked.id
  }
  return {
    /** Oldest first. */
    questions,
    /** The question being read: a message of the engine's own belongs to the one before it. */
    reading: (id: string | undefined) => {
      const message = kept.find((item) => item.id === id)
      const at = (message && owner(place(message), message.id)) ?? id
      return questions.findLast((question) => !at || question.id <= at) ?? questions[0]
    },
    /** The last message of the answer, also of the part that goes on after an automatic summary. */
    end: (id: string) =>
      kept
        .flatMap((message) => (message.role === "assistant" ? [{ ...place(message), parentID: message.parentID }] : []))
        .toSorted(later)
        .findLast((answer) => owner(answer, answer.parentID) === id)?.id ?? id,
  }
}
