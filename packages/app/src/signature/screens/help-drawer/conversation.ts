// The conversation with the help assistant. It outlives the drawer, as today's panel keeps it: closing the drawer while
// an answer is on its way loses nothing.
import type { VectorClient } from "@vectordevai/sdk/v2/client"
import { batch } from "solid-js"
import { createStore } from "solid-js/store"
import { parseCapabilities } from "@/features/background-tasks/engine-capabilities"
import { askAssistant, ZDR_REFUSAL, type HelpTurn } from "@/features/help/help-assistant"
import { zdrChange } from "@/features/zdr/use-zdr"

const [conversation, setConversation] = createStore({
  turns: [] as HelpTurn[],
  draft: "",
  busy: false,
  /** Why the last question has no answer. */
  error: undefined as string | undefined,
})

export { conversation }
export const setHelpDraft = (text: string) => setConversation("draft", text)

export async function askHelp(input: {
  question: string
  context: string
  /** The engine whose zero data retention counts. */
  engine: VectorClient
  words: { noAnswer: string; unread: string }
}) {
  const question = input.question.trim()
  if (!question || conversation.busy) return
  const before = conversation.turns
  const turns = [...before, { role: "user" as const, content: question }]
  setConversation({ turns, draft: "", busy: true, error: undefined })
  const zdr = await readRetention(input.engine)
  // A question that was never sent leaves the conversation, or the next one would take it along. It goes back to the
  // box, before whatever was typed since.
  if (!zdr || zdr.enabled)
    return setConversation({
      turns: before,
      draft: [question, conversation.draft].filter(Boolean).join("\n"),
      busy: false,
      error: zdr ? ZDR_REFUSAL : input.words.unread,
    })
  const result = await askAssistant(turns, input.context, undefined).catch(
    (): { reply?: string; error?: string } => ({}),
  )
  batch(() => {
    setConversation("busy", false)
    if (!result.reply) return setConversation("error", result.error ?? input.words.noAnswer)
    setConversation("turns", (items) => [...items, { role: "assistant" as const, content: result.reply! }])
  })
}

/**
 * Whether zero data retention is on, read from the engine at the moment of every question: the assistant is a model no
 * agreement covers. Undefined when the engine cannot be asked or does not say, which counts as on. Only an engine that
 * has none to be on, one from before it, answers for its flags without it or has no such route.
 */
async function readRetention(engine: VectorClient) {
  const options = () => ({ throwOnError: false as const, signal: AbortSignal.timeout(30_000) })
  const flags = await engine.experimental.capabilities.get(undefined, options()).catch(() => undefined)
  if (flags?.response?.status === 404) return { enabled: false }
  if (!flags?.response?.ok) return undefined
  if (!parseCapabilities(flags.data).zeroDataRetention) return { enabled: false }
  const outcome = await zdrChange(() => engine.zdr.get(undefined, options()))
  return "status" in outcome ? outcome.status : undefined
}
