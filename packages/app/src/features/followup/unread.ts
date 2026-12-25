import type { FollowupDraft, sendFollowupDraft } from "@/components/prompt-input/submit"

/*
 * Messages sent into a running turn. The agent reads them at its next step; when Stop comes first, nothing answers them.
 * They then go back to the queue above the message box, held, where the person can send, edit or remove them. The engine
 * marks them as stopped in the conversation too, for every window and device that did not send them.
 */

type Client = Parameters<typeof sendFollowupDraft>[0]["client"]

/** What this window sent into the turn that runs, by conversation, as it was sent. */
const sent = new Map<string, Map<string, FollowupDraft>>()

/** Notes a message that goes out. One that starts a turn of its own ends what is known of the turn before it. */
export function noteSent(draft: FollowupDraft, messageID: string, working: boolean) {
  if (!working) sent.delete(draft.sessionID)
  // A press on a plan's button is no message of the person's: it is said again on the plan.
  if (!working || (draft.plan && draft.plan.op !== "request")) return
  sent.set(draft.sessionID, new Map(sent.get(draft.sessionID)).set(messageID, draft))
}

/** A message that did not go out after all. */
export const forgetSent = (sessionID: string, messageID: string) => void sent.get(sessionID)?.delete(messageID)

/**
 * After a Stop: moves what the turn had not read from the conversation to the queue. `keep` stores the drafts and says
 * whether it could; only then do the messages leave the conversation, so none is ever in neither place.
 */
export async function takeUnread(input: {
  client: Client
  sessionID: string
  keep: (drafts: FollowupDraft[]) => Promise<boolean>
}) {
  const drafts = sent.get(input.sessionID)
  sent.delete(input.sessionID)
  if (!drafts?.size) return
  const messages = await input.client.session
    .messages({ sessionID: input.sessionID, limit: 50 })
    .then((result) => result.data ?? [])
    .catch(() => [])
  // Every step writes its reply after what it has read. An ending that holds nothing but the stop is no reply.
  const replies = messages.flatMap((message) =>
    message.info.role === "assistant" && !(message.info.error?.name === "MessageAbortedError" && !message.parts.length)
      ? [message.info.id]
      : [],
  )
  const unread = [...drafts].filter(
    ([id]) => messages.some((message) => message.info.id === id) && !replies.some((reply) => reply > id),
  )
  if (unread.length === 0 || !(await input.keep(unread.map(([, draft]) => draft)))) return
  const ids = new Set(unread.map(([id]) => id))
  // One that cannot be removed says in the conversation that it was stopped.
  for (const message of messages)
    if (ids.has(message.info.id) || (message.info.role === "assistant" && ids.has(message.info.parentID)))
      await input.client.session
        .deleteMessage({ sessionID: input.sessionID, messageID: message.info.id })
        .catch(() => undefined)
}
