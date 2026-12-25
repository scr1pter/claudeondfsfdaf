import type { FollowupDraft, sendFollowupDraft } from "@/components/prompt-input/submit"

/*
 * Messages sent into a running turn. The agent reads them at its next step; when Stop comes first, nothing answers them.
 * They then go back to the queue above the message box, held, where the person can send, edit or remove them. The engine
 * marks them as stopped in the conversation too, for every window and device that did not send them.
 */

type Client = Parameters<typeof sendFollowupDraft>[0]["client"]

/** The queue of the conversation, which what was not read goes back to. */
export type UnreadQueue = {
  /** Stores the drafts, held, and answers the ids they have there, or nothing when it could not. */
  keep: (drafts: FollowupDraft[]) => Promise<string[] | undefined>
  drop: (id: string) => Promise<unknown>
}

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
 * Called right before a Stop is asked for, while all that was sent went into the turn it ends: a message sent after it
 * starts a turn of its own. Then one of the two answers how the Stop went.
 */
export function beforeStop(input: { client: Client; sessionID: string; queue: UnreadQueue | undefined }) {
  const queue = input.queue
  const drafts = queue && sent.get(input.sessionID)
  if (queue) sent.delete(input.sessionID)
  return {
    /** The turn goes on, and can still be stopped. */
    failed() {
      if (drafts?.size) sent.set(input.sessionID, new Map([...drafts, ...(sent.get(input.sessionID) ?? [])]))
    },
    /** Moves what the turn had not read from the conversation to the queue. */
    async stopped() {
      if (queue && drafts?.size) await takeUnread(input.client, input.sessionID, queue, drafts)
    },
  }
}

async function takeUnread(client: Client, sessionID: string, queue: UnreadQueue, drafts: Map<string, FollowupDraft>) {
  const read = () =>
    client.session.messages({ sessionID, limit: 50 }).then(
      (result) => result.data ?? [],
      () => undefined,
    )
  const remove = (messageID: string) =>
    client.session.deleteMessage({ sessionID, messageID }).then(
      () => true,
      () => false,
    )
  const messages = (await read()) ?? []
  const unread = notRead(messages, drafts)
  // Only once they are stored do the messages leave the conversation, so none is ever in neither place.
  const kept = unread.length ? await queue.keep(unread.map(([, draft]) => draft)) : undefined
  if (!kept) return
  const refused: { id: string; item: string }[] = []
  for (const [index, [id]] of unread.entries()) {
    if (!(await remove(id))) {
      refused.push({ id, item: kept[index]! })
      continue
    }
    for (const { info } of messages) if (info.role === "assistant" && info.parentID === id) await remove(info.id)
  }
  if (refused.length === 0) return
  // A conversation that works again keeps its messages, and its run reads them: Resume would send them a second time.
  // The answer to a removal can also get lost on its way, so the conversation says what is still there.
  const left = await read()
  for (const { id, item } of refused) if (left?.some((message) => message.info.id === id)) await queue.drop(item)
}

type Stored = NonNullable<Awaited<ReturnType<Client["session"]["messages"]>>["data"]>

/** The messages the stopped turn had not read, in the order they were sent. */
function notRead(messages: Stored, drafts: Map<string, FollowupDraft>) {
  // The summary of a compaction is no reply to anything.
  const answers = messages.flatMap(({ info, parts }) =>
    info.role === "assistant" && !info.summary
      ? [{ id: info.id, to: info.parentID, empty: info.error?.name === "MessageAbortedError" && !parts.length }]
      : [],
  )
  const replies = answers.filter((answer) => !answer.empty)
  // An ending that holds nothing but the stop. An engine from before Vector wrote them has none for these messages.
  const endings = answers.filter((answer) => answer.empty && drafts.has(answer.to))
  return [...drafts].filter(([id]) => {
    if (!messages.some((message) => message.info.id === id)) return false
    // A step reads all that came before the message it answers.
    if (replies.some((reply) => reply.to >= id)) return false
    if (endings.some((ending) => ending.to === id)) return true
    // The ids of two computers whose clocks differ say little, so they decide only where the engine said nothing.
    if (endings.length && !endings.some((ending) => ending.to > id)) return false
    return !replies.some((reply) => reply.id > id)
  })
}
