// The conversation with the help assistant. It outlives the drawer, as today's panel keeps it: closing the drawer while
// an answer is on its way loses nothing.
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import type { VectorClient } from "@vectordevai/sdk/v2/client"
import { batch } from "solid-js"
import { createStore } from "solid-js/store"
import { askAssistant, type HelpTurn } from "@/features/help/help-assistant"
import { readPolicy, type ZdrPolicy } from "@/features/zdr/zdr-hold"

const [conversation, setConversation] = createStore({
  turns: [] as HelpTurn[],
  draft: "",
  busy: false,
  /** Why the last question has no answer. */
  error: undefined as string | undefined,
})

export { conversation }

/** An engine to ask; undefined for one that cannot be asked. */
type Engine = VectorClient | undefined

// The engines beside whose session the text in the box was written. They are asked wherever it is sent from, until it
// goes out or the box is empty. One that cannot be asked has no session to write beside.
const beside = new Set<VectorClient>()

export function setHelpDraft(text: string, engines: Engine[]) {
  if (!text.trim()) beside.clear()
  if (text.trim()) engines.forEach((engine) => engine && beside.add(engine))
  setConversation("draft", text)
}

export async function askHelp(input: {
  question: string
  context: string
  /** Asked right before the question goes out: why it is held, in words, or undefined to send it. */
  hold: (typed: boolean) => Promise<string | undefined>
  noAnswer: string
}) {
  const question = input.question.trim()
  if (!question || conversation.busy) return
  const before = conversation.turns
  const turns = [...before, { role: "user" as const, content: question }]
  // A suggestion leaves the box alone: a question that was held may stand there.
  const typed = conversation.draft.trim() === question
  // The box is empty now, and what is typed and erased meanwhile forgets whose session this was written beside.
  const written = [...beside]
  setConversation({ turns, draft: typed ? "" : conversation.draft, busy: true, error: undefined })
  // A question that was never sent leaves the conversation, or the next one would take it along. It goes back to the
  // box, before whatever was typed since.
  const keep = (why: string) => {
    if (typed) written.forEach((engine) => beside.add(engine))
    setConversation({
      turns: before,
      draft: typed ? [question, conversation.draft].filter(Boolean).join("\n") : conversation.draft || question,
      busy: false,
      error: why,
    })
  }
  const held = await input.hold(typed)
  if (held) return keep(held)
  // Every engine it concerns was asked just now. The desktop app's main process asks its own once more.
  const result: Partial<Awaited<ReturnType<typeof askAssistant>>> = await askAssistant(
    turns,
    input.context,
    async () => undefined,
  ).catch(() => ({}))
  if (result.held) return keep(result.error ?? input.noAnswer)
  batch(() => {
    setConversation("busy", false)
    // The desktop's words for an outage end in an email address, which this design shows nowhere.
    if (!result.reply)
      return setConversation("error", result.error?.replace(/ Email \S+@\S+ [^.]*\.$/, "") ?? input.noAnswer)
    setConversation("turns", (items) => [...items, { role: "assistant" as const, content: result.reply! }])
  })
}

/**
 * Holds a question while zero data retention is on, or while an engine does not say (`unread`), which counts as on: the
 * assistant is a model no agreement covers. `engines` are those of zdr/on-screen.ts. Each is read at the moment of every
 * question, and all again when another one came on screen meanwhile. `elsewhere` is said when only the servers that the
 * question was written beside hold it.
 */
export const retentionHold = (engines: () => Engine[], words: { unread: string; elsewhere: string }) => {
  const hold = async (typed: boolean): Promise<string | undefined> => {
    const shown = engines()
    const answers = new Map<Engine, ZdrPolicy>(
      await Promise.all(
        [...new Set([...shown, ...(typed ? beside : [])])].map(
          async (engine) => [engine, await readPolicy(engine)] as const,
        ),
      ),
    )
    const here = shown.map((engine) => answers.get(engine))
    if (here.includes("on")) return ZdrCopy.outside("help-assistant", "on")
    if (here.includes("unknown")) return words.unread
    if ([...answers.values()].some((policy) => policy !== "off")) return words.elsewhere
    if (!engines().every((engine) => answers.has(engine))) return hold(typed)
    // Another question can stand there by now, or while a suggestion goes out.
    if (!conversation.draft.trim()) beside.clear()
    return undefined
  }
  return hold
}
