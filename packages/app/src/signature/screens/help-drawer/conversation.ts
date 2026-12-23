// The conversation with the help assistant. It outlives the drawer, as today's panel keeps it: closing the drawer while
// an answer is on its way loses nothing.
import type { ZdrStatus } from "@vectordevai/sdk/v2/client"
import { batch } from "solid-js"
import { createStore } from "solid-js/store"
import { askAssistant, type HelpTurn } from "@/features/help/help-assistant"

const [conversation, setConversation] = createStore({
  turns: [] as HelpTurn[],
  draft: "",
  busy: false,
  /** Why the last question has no answer. */
  error: undefined as string | undefined,
})

export { conversation }
export const setHelpDraft = (text: string) => setConversation("draft", text)

export async function askHelp(input: { question: string; context: string; zdr?: ZdrStatus; noAnswer: string }) {
  const question = input.question.trim()
  if (!question || conversation.busy) return
  const turns = [...conversation.turns, { role: "user" as const, content: question }]
  setConversation({ turns, draft: "", busy: true, error: undefined })
  const result = await askAssistant(turns, input.context, input.zdr).catch((): { reply?: string; error?: string } => ({}))
  batch(() => {
    setConversation("busy", false)
    if (!result.reply) return setConversation("error", result.error ?? input.noAnswer)
    setConversation("turns", (items) => [...items, { role: "assistant" as const, content: result.reply! }])
  })
}
