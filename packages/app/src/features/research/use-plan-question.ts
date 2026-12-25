import { createMemo } from "solid-js"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import type { FollowupDraft } from "@/components/prompt-input/submit"
import { sessionQuestionRequest } from "@/pages/session/composer/session-request-tree"
import { useSignature } from "@/signature/flag"
import { CANCEL, planCard, planPart } from "./research-model"

/**
 * The research plan this session waits on, in the Signature shell, where the message box stays under the plan. A plain
 * message is the plan's reply, the same as Send reply on the card, and Stop closes the plan.
 */
export function usePlanQuestion(sessionID: () => string | undefined) {
  const sdk = useSDK()
  const sync = useSync()
  const signature = useSignature()
  const request = createMemo(() => {
    if (!signature()) return undefined
    const found = sessionQuestionRequest(sync().data.session, sync().data.question, sessionID())
    const part = planPart(sync().data.part?.[found?.tool?.messageID ?? ""], found?.tool)
    return part && "metadata" in part.state && planCard(part.state.metadata) ? found : undefined
  })
  const answer = (text: string) => {
    const waiting = request()
    if (!waiting) return Promise.resolve(false)
    return sdk()
      .client.question.reply({ requestID: waiting.id, answers: [[text]] }, { throwOnError: false })
      .then(
        (result) => !result.error,
        () => false,
      )
  }
  // Not a memo: it looks through the whole chat, which only a box set to research has a use for.
  const researched = () => {
    const id = signature() ? sessionID() : undefined
    if (!id) return false
    return (sync().data.message[id] ?? []).some((message) =>
      sync().data.part[message.id]?.some((part) => part.type === "tool" && part.tool.startsWith("research_")),
    )
  }
  return {
    waiting: () => !!request(),
    /** This chat has a research run of its own, working or finished. */
    researched,
    /** True once the plan took the message. False for one it cannot carry, or when this person may not answer. */
    send: (draft: FollowupDraft) => {
      const text = replyText(draft)
      return text ? answer(text) : Promise.resolve(false)
    },
    /** True once the plan is closed with nothing searched. */
    close: () => answer(CANCEL),
  }
}

/** The most of a reply the engine reads (engine/src/tool/research-plan.ts). */
export const REPLY_LIMIT = 2_000

/**
 * A draft as the plan's reply: its words, unless it carries a file, a comment, another agent or a command, or is longer
 * than the engine reads. Such a message waits in the queue whole.
 */
export function replyText(draft: Pick<FollowupDraft, "prompt" | "context" | "shell">) {
  if (draft.shell || draft.context.length > 0) return undefined
  if (draft.prompt.some((part) => part.type !== "text")) return undefined
  const text = draft.prompt
    .map((part) => ("content" in part ? part.content : ""))
    .join("")
    .trim()
  return text && text.length <= REPLY_LIMIT && !text.startsWith("/") ? text : undefined
}
