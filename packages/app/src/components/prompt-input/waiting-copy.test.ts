import { describe, expect, test } from "bun:test"
import type { FollowupLocks } from "@/features/followup/followup-store"
import { memoryBackend } from "@/features/followup/followup-store"
import { waitingCopies, waitingKey, type WaitingCopy } from "./waiting-copy"

const key = waitingKey("local", "ses_1")
const message = (messageID: string, content: string): WaitingCopy => ({
  messageID,
  prompt: [{ type: "text", content, start: 0, end: content.length }],
  context: [],
})
const words = (item: WaitingCopy) => item.prompt.map((part) => ("content" in part ? part.content : "")).join("")
const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

/** Exclusive Web Locks shared by the pages of a test. `crash` lets go of what a page holds, as when it is killed. */
function browser() {
  const tails = new Map<string, Promise<void>>()
  return () => {
    const killed = Promise.withResolvers<void>()
    const request = async (name: string, ...rest: unknown[]) => {
      const callback = rest.at(-1) as (lock: { name: string } | null) => unknown
      const options = (rest.length > 1 ? rest[0] : {}) as { ifAvailable?: boolean }
      if (options.ifAvailable && tails.has(name)) return callback(null)
      const mine = Promise.withResolvers<void>()
      const previous = tails.get(name)
      const tail = (previous ?? Promise.resolve()).then(() => mine.promise)
      tails.set(name, tail)
      await previous
      return Promise.race([Promise.resolve(callback({ name })), killed.promise]).finally(() => {
        if (tails.get(name) === tail) tails.delete(name)
        mine.resolve()
      })
    }
    return { locks: { request } as unknown as FollowupLocks, crash: () => killed.resolve() }
  }
}

describe("the copy of a message that waits", () => {
  test("stands on disk from the wait's start to its end", async () => {
    const backend = memoryBackend()
    const over = waitingCopies({ backend, locks: browser()().locks, key }).keep(message("msg_1", "Name the file"))
    await settle()
    expect(backend.entries.get(key)).toContain("Name the file")
    over()
    await settle()
    expect(backend.entries.size).toBe(0)
  })

  test("is none for a wait that was over before the copy was made", async () => {
    const backend = memoryBackend()
    const writes: string[] = []
    const over = waitingCopies({
      backend: { ...backend, setItem: (...entry) => void writes.push(entry[1]) },
      locks: browser()().locks,
      key,
    }).keep(message("msg_1", "Name the file"))
    over()
    await settle()
    expect(writes).toEqual([])
  })

  test("is not handed out while its page waits, and once after that page is gone", async () => {
    const backend = memoryBackend()
    const page = browser()
    const first = page()
    waitingCopies({ backend, locks: first.locks, key }).keep(message("msg_1", "Name the file"))
    await settle()
    const got: string[] = []
    const take = () =>
      waitingCopies({ backend, locks: page().locks, key }).left(async (item) => {
        await settle()
        return !!got.push(words(item))
      })
    await take()
    expect(got).toEqual([])
    first.crash()
    await settle()
    await Promise.all([take(), take()])
    expect(got).toEqual(["Name the file"])
    expect(backend.entries.size).toBe(0)
  })

  test("the newest is handed out first, as each goes in front of what is in the box", async () => {
    const backend = memoryBackend()
    const page = browser()
    const first = page()
    const copies = waitingCopies({ backend, locks: first.locks, key })
    copies.keep(message("msg_1", "Name the file"))
    copies.keep(message("msg_2", "Then test it"))
    await settle()
    first.crash()
    await settle()
    const got: string[] = []
    await waitingCopies({ backend, locks: page().locks, key }).left(async (item) => !!got.push(words(item)))
    expect(got).toEqual(["Then test it", "Name the file"])
  })

  test("stays where nobody could say whether the engine has the message", async () => {
    const backend = memoryBackend()
    const page = browser()
    const first = page()
    waitingCopies({ backend, locks: first.locks, key }).keep(message("msg_1", "Name the file"))
    await settle()
    first.crash()
    await settle()
    await waitingCopies({ backend, locks: page().locks, key }).left(async () => false)
    expect(backend.entries.get(key)).toContain("Name the file")
  })

  test("a full disk or a broken entry holds nothing up", async () => {
    const full = {
      ...memoryBackend(),
      setItem: () => {
        throw new Error("QuotaExceededError")
      },
    }
    waitingCopies({ backend: full, locks: browser()().locks, key }).keep(message("msg_1", "Name the file"))()
    waitingCopies({ backend: full, locks: browser()().locks, key }).keep(message("msg_2", "Name the file"))
    await settle()
    const backend = memoryBackend()
    backend.entries.set(key, '[{"messageID":')
    const got: string[] = []
    await waitingCopies({ backend, locks: browser()().locks, key }).left(async (item) => !!got.push(words(item)))
    expect(got).toEqual([])
  })
})
