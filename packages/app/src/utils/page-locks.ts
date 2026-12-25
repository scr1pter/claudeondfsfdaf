import type { FollowupLocks } from "@/features/followup/followup-store"
import { uuid } from "./uuid"

/*
 * Web Locks for a page that has none, as over plain http on a network. Within the page they are the same. Between pages
 * only `ifAvailable` is: the page asks the others whether one of them holds the lock, and one that is gone gives no answer.
 */

/** `to`: the answer that this lock is held, to whoever asked as `by`. */
type Message = { name: string; by: string } | { name: string; to: string }

export type PageChannel = { post: (message: Message) => void; listen: (listener: (message: Message) => void) => void }

/** A page in the background answers too: its timers are slowed down, its messages are not. */
const ANSWER_MS = 1_000

export function pageLocks(channel?: PageChannel, answerMs = ANSWER_MS): FollowupLocks {
  const tails = new Map<string, Promise<void>>()
  const asking = new Map<string, { by: string; held: () => void }>()

  channel?.listen((message) => {
    const mine = asking.get(message.name)
    if ("to" in message) {
      if (mine?.by === message.to) mine.held()
      return
    }
    // Of two pages that ask at once, one gets it.
    if (tails.has(message.name) && (!mine || mine.by < message.by)) channel.post({ name: message.name, to: message.by })
  })

  const free = (name: string) => {
    if (!channel) return true
    const answer = Promise.withResolvers<boolean>()
    const by = uuid()
    const timer = setTimeout(() => answer.resolve(true), answerMs)
    asking.set(name, { by, held: () => answer.resolve(false) })
    channel.post({ name, by })
    return answer.promise.finally(() => {
      clearTimeout(timer)
      asking.delete(name)
    })
  }

  const request = async (
    name: string,
    ...rest: [LockGrantedCallback<unknown>] | [LockOptions, LockGrantedCallback<unknown>]
  ) => {
    const run = rest.length === 1 ? rest[0] : rest[1]
    const ifAvailable = rest.length === 2 && rest[0].ifAvailable
    const previous = tails.get(name)
    if (ifAvailable && previous) return run(null)
    const over = Promise.withResolvers<void>()
    const tail = (previous ?? Promise.resolve()).then(() => over.promise)
    tails.set(name, tail)
    await previous
    return Promise.resolve(ifAvailable ? free(name) : true)
      .then((mine) => run(mine ? { name, mode: "exclusive" } : null))
      .finally(() => {
        if (tails.get(name) === tail) tails.delete(name)
        over.resolve()
      })
  }
  return { request: request as FollowupLocks["request"] }
}

const shared: { locks?: FollowupLocks } = {}

/** Those of this page. */
export function sharedPageLocks() {
  if (shared.locks) return shared.locks
  const pages = typeof BroadcastChannel === "function" ? new BroadcastChannel("vector.page-locks") : undefined
  return (shared.locks = pageLocks(
    pages && {
      post: (message) => pages.postMessage(message),
      listen: (listener) => pages.addEventListener("message", (event) => listener(event.data)),
    },
  ))
}
