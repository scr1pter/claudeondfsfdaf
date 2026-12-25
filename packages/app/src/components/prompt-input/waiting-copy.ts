import { Option, Schema } from "effect"
import type { ContextItem, Prompt } from "@/context/prompt"
import type { FollowupBackend, FollowupLocks } from "@/features/followup/followup-store"

/*
 * A message that waits for its worktree or its file map has left its box, and stands only in memory. Until it is with the
 * engine, or back in its box, a copy stands on disk beside the follow-up queue, for an app that ends without a word.
 * Whoever waits with a message holds its Web Lock, so no page mistakes a message on its way for one that was left behind.
 */

export type WaitingCopy = { messageID: string; prompt: Prompt; context: ContextItem[] }

const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        messageID: Schema.String,
        prompt: Schema.Array(Schema.Unknown),
        context: Schema.Array(Schema.Unknown),
      }),
    ),
  ),
)

export const waitingKey = (server: string, session: string) =>
  `waiting:${encodeURIComponent(server)}:${encodeURIComponent(session)}`

/** The copies of one session's messages. */
export function waitingCopies(input: { backend: FollowupBackend; locks: FollowupLocks; key: string }) {
  const read = async () =>
    Option.getOrElse(decode(await input.backend.getItem(input.key)), () => []) as unknown as WaitingCopy[]
  const change = (edit: (list: WaitingCopy[]) => WaitingCopy[]) =>
    input.locks.request("vector.waiting.write", async () => {
      const list = edit(await read())
      if (list.length) return input.backend.setItem(input.key, JSON.stringify(list))
      return input.backend.removeItem(input.key)
    })
  const without = (messageID: string) => change((list) => list.filter((item) => item.messageID !== messageID))
  const lockOf = (messageID: string) => `vector.waiting:${messageID}`

  return {
    /** Call what it returns once the message is with the engine or back in its box. A full disk keeps no copy. */
    keep(message: WaitingCopy) {
      const over = Promise.withResolvers<void>()
      const state = { over: false }
      void input.locks
        .request(lockOf(message.messageID), async () => {
          if (state.over) return
          await change((list) => [...list, message])
          await over.promise
          await without(message.messageID)
        })
        .catch(() => undefined)
      return () => {
        state.over = true
        over.resolve()
      }
    },
    /** Hands out what was left behind, the newest first. `done` resolves true once the copy is no longer needed. */
    async left(done: (message: WaitingCopy) => Promise<boolean>) {
      for (const message of (await read()).toReversed())
        await input.locks.request(lockOf(message.messageID), { ifAvailable: true }, async (lock) => {
          // Another page may have had it since the copies were read.
          if (!lock || !(await read()).some((item) => item.messageID === message.messageID)) return
          if (await done(message)) await without(message.messageID)
        })
    },
  }
}
