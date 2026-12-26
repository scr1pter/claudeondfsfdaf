import { describe, expect, test } from "bun:test"
import type { retry } from "@vectordevai/core/util/retry"
import type { Message, VectorClient, Part, Session } from "@vectordevai/sdk/v2/client"
import { SIGNATURE_MIRROR_KEY } from "@/signature/flag"
import { Identifier } from "@/utils/id"
import { stopSignal } from "@/utils/stop-signal"
import { createServerSession } from "./server-session"

const session = (id: string, parentID?: string): Session => ({
  id,
  slug: id,
  projectID: "project",
  directory: "/repo",
  title: id,
  version: "1",
  parentID,
  time: { created: 1, updated: 1 },
})

type UserMessage = Extract<Message, { role: "user" }>
type TextPart = Extract<Part, { type: "text" }>
type MessageResponse = {
  data: { info: Message; parts: Part[] }[]
  response: { headers: Headers }
}

const userMessage = (id: string, input: Partial<UserMessage> = {}): UserMessage => ({
  id,
  sessionID: "child",
  role: "user",
  time: { created: 1 },
  agent: "build",
  model: { providerID: "provider", modelID: "model" },
  ...input,
})

const textPart = (messageID: string, input: Partial<TextPart> = {}): TextPart => ({
  id: "part",
  sessionID: "child",
  messageID,
  type: "text",
  text: "text",
  ...input,
})

const response = (data: MessageResponse["data"] = [], cursor?: string): MessageResponse => ({
  data,
  response: { headers: new Headers(cursor ? { "x-next-cursor": cursor } : undefined) },
})

const deferredResponse = () => Promise.withResolvers<MessageResponse>()

function messageClient(...responses: Array<MessageResponse | Promise<MessageResponse>>) {
  let index = 0
  const requests: unknown[] = []
  const waiting = new Map<number, () => void>()
  const client = {
    session: {
      get: async () => ({ data: session("child", "root") }),
      messages: (input: unknown) => {
        requests.push(input)
        waiting.get(requests.length)?.()
        waiting.delete(requests.length)
        return responses[index++]
      },
    },
  } as unknown as VectorClient
  return Object.assign(client, {
    requests,
    requested(count: number) {
      if (requests.length >= count) return Promise.resolve()
      return new Promise<void>((resolve) => waiting.set(count, resolve))
    },
  })
}

const retryImmediately: typeof retry = async (task, options = {}) => {
  const attempts = options.attempts ?? 3
  for (let attempt = 0; ; attempt++) {
    try {
      return await task()
    } catch (error) {
      if (attempt === attempts - 1) throw error
    }
  }
}

function setup(sessions: Record<string, Session>) {
  const get: unknown[] = []
  const messages: unknown[] = []
  const client = {
    session: {
      get: async (input: unknown) => {
        get.push(input)
        const id = (input as { sessionID: string }).sessionID
        return { data: sessions[id] }
      },
      messages: async (input: unknown) => {
        messages.push(input)
        return response()
      },
      diff: async () => ({ data: [] }),
      todo: async () => ({ data: [] }),
    },
  } as unknown as VectorClient
  return { get, messages, store: createServerSession(client) }
}

describe("server session", () => {
  test("re-reads every held session above a helper or subagent when its spend settles", async () => {
    const ctx = setup({})
    ctx.store.remember(session("root"))
    ctx.store.remember(session("child", "root"))
    ctx.store.remember({ ...session("review", "child"), internal: "vectorscope.review" })
    const step = { id: "part", sessionID: "review", messageID: "message", type: "step-finish", cost: 0.1 }
    ctx.store.apply({ type: "message.part.updated", properties: { part: step } })
    ctx.store.apply({ type: "message.part.updated", properties: { part: { ...step, id: "part-2" } } })
    // A text part is not spend, and a session with no parent has nothing above it to refresh.
    ctx.store.apply({ type: "message.part.updated", properties: { part: { ...step, type: "text" } } })
    ctx.store.apply({ type: "session.next.step.ended", properties: { sessionID: "root" } })
    await new Promise((resolve) => setTimeout(resolve, 600))
    // One read per ancestor for the burst of steps.
    expect(ctx.get.toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual([
      { sessionID: "child" },
      { sessionID: "root" },
    ])
  })

  test("the first spend event for an unseen helper refreshes its parent after metadata arrives", async () => {
    const pending = Promise.withResolvers<{ data: Session }>()
    const calls: string[] = []
    const client = {
      session: {
        get: ({ sessionID }: { sessionID: string }) => {
          calls.push(sessionID)
          return sessionID === "helper"
            ? pending.promise
            : Promise.resolve({ data: { ...session("root"), subagentCost: 0.25 } })
        },
      },
    } as unknown as VectorClient
    const store = createServerSession(client)
    store.remember({ ...session("root"), subagentCost: 0 })
    store.apply({ type: "session.next.step.ended", properties: { sessionID: "helper" } })
    expect(calls).toEqual(["helper"])
    pending.resolve({ data: { ...session("helper", "root"), internal: "vectorscope.review" } })
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(calls).toEqual(["helper", "root"])
    expect(store.get("root")?.subagentCost).toBe(0.25)
  })

  test("events for a session being deleted do not read it again", async () => {
    const ctx = setup({ root: session("root"), child: session("child", "root") })
    const announce = (sessionID: string) => {
      ctx.store.apply({ type: "session.status", properties: { sessionID, status: { type: "idle" } } })
      ctx.store.apply({ type: "session.idle", properties: { sessionID } })
      ctx.store.apply({ type: "session.next.step.ended", properties: { sessionID } })
    }

    // Deleted from here: marked before the engine is asked, so its last events are already ignored.
    ctx.store.markDeleted("root")
    announce("root")
    // Deleted elsewhere: the engine says so.
    ctx.store.apply({ type: "session.deleted", properties: { info: session("child", "root") } })
    announce("child")
    await Promise.resolve()
    expect(ctx.get).toEqual([])
    expect(ctx.store.deleted("root")).toBe(true)
    expect(ctx.store.deleted("child")).toBe(true)

    // A refused delete, and a session made again under its ID, are read like any other.
    ctx.store.markDeleted("root", false)
    announce("root")
    ctx.store.apply({ type: "session.created", properties: { info: session("child", "root") } })
    await Promise.resolve()
    expect(ctx.get).toEqual([{ sessionID: "root" }])
    expect(ctx.store.deleted("child")).toBe(false)
  })

  test("resolves lineage by session ID without directory", async () => {
    const ctx = setup({ child: session("child", "root"), root: session("root") })

    const result = await ctx.store.lineage.resolve("child")

    expect(result.root.id).toBe("root")
    expect(ctx.get).toEqual([{ sessionID: "child" }, { sessionID: "root" }])
    expect(ctx.store.lineage.peek("child")).toEqual(result)
  })

  test("a chat's page asks again after a moment without its server, and not for a folder that is not there", async () => {
    const answers: (() => Promise<unknown>)[] = []
    const asked: string[] = []
    const store = createServerSession({
      session: {
        get: async (input: { sessionID: string }) => {
          asked.push(input.sessionID)
          return answers.shift()?.() ?? { data: session(input.sessionID) }
        },
      },
    } as unknown as VectorClient)
    localStorage.setItem(SIGNATURE_MIRROR_KEY, "1")
    try {
      answers.push(() => Promise.reject(new Error("The server is away", { cause: { status: 503 } })))
      expect((await store.lineage.resolve("away")).session.id).toBe("away")
      expect(asked).toEqual(["away", "away"])

      const gone = { name: "DirectoryUnavailableError", data: { message: "The requested directory is unavailable." } }
      answers.push(() => Promise.reject(gone))
      expect(await store.lineage.resolve("gone").catch((error: unknown) => error)).toBe(gone)
      expect(asked).toEqual(["away", "away", "gone"])

      // Today's design asks once and says it at once.
      localStorage.setItem(SIGNATURE_MIRROR_KEY, "0")
      const away = new Error("The server is away", { cause: { status: 503 } })
      answers.push(() => Promise.reject(away))
      expect(await store.lineage.resolve("today").catch((error: unknown) => error)).toBe(away)
      expect(asked).toEqual(["away", "away", "gone", "today"])
    } finally {
      localStorage.removeItem(SIGNATURE_MIRROR_KEY)
    }
  })

  // The V2 engine runs the agents the desktop launches, and sends no message.updated for them.
  test("reads an open conversation again as the V2 engine records its steps", async () => {
    const prompt = { info: userMessage("msg_1"), parts: [textPart("msg_1")] }
    const answer = { info: userMessage("msg_2"), parts: [textPart("msg_2", { text: "Done" })] }
    const pending = deferredResponse()
    const client = messageClient(response([prompt]), pending.promise, response([prompt, answer]))
    const store = createServerSession(client)
    const step = { type: "session.next.step.ended", properties: { sessionID: "child" } }
    store.apply(step)
    await store.sync("child")
    expect(client.requests).toHaveLength(1)

    store.apply({ type: "session.next.prompted", properties: { sessionID: "child" } })
    store.apply({ type: "session.next.tool.called", properties: { sessionID: "child" } })
    await client.requested(2)
    // Steps recorded while that read is under way are in the next one, however many they are.
    store.apply(step)
    store.apply(step)
    pending.resolve(response([prompt]))
    await client.requested(3)
    await store.sync("child")
    expect(client.requests).toHaveLength(3)
    expect(store.data.message.child?.map((message) => message.id)).toEqual(["msg_1", "msg_2"])
  })

  test("a long conversation is not read in ever larger pages, step after step", async () => {
    const history = Array.from({ length: 100 }, (_, index) => ({ info: userMessage(`msg_${100 + index}`), parts: [] }))
    const limits: number[] = []
    const store = createServerSession({
      session: {
        get: async () => ({ data: session("child") }),
        messages: async (input: { limit: number }) => {
          limits.push(input.limit)
          return response(history.slice(-input.limit), "cursor")
        },
      },
    } as unknown as VectorClient)
    await store.sync("child")
    for (const read of [2, 3, 4]) {
      store.apply({ type: "session.next.tool.called", properties: { sessionID: "child" } })
      while (limits.length < read) await Promise.resolve()
      await store.sync("child")
    }
    expect(limits).toEqual([2, 22, 22, 22])
  })

  test.each([
    ["a step the V2 engine records", 22, { type: "session.next.step.ended", properties: { sessionID: "child" } }],
    ["a reconnect", 2, undefined],
  ])("what came while an older page loads is read after it: %s", async (_, limit, step) => {
    const [first, second, third] = ["msg_1", "msg_2", "msg_3"].map((id) => ({ info: userMessage(id), parts: [] }))
    const older = deferredResponse()
    const client = messageClient(response([second], "cursor"), older.promise, response([first, second, third]))
    const store = createServerSession(client)
    await store.sync("child")
    const loading = store.history.loadMore("child")
    await client.requested(2)

    const synced = step ? store.apply(step) : store.sync("child", { force: true })
    older.resolve(response([first]))
    await loading
    await client.requested(3)
    await synced
    await store.sync("child")
    // The newest page, with room for all that is loaded by now.
    expect(client.requests).toHaveLength(3)
    expect(client.requests[2]).toMatchObject({ before: undefined, limit })
    expect(store.data.message.child?.map((message) => message.id)).toEqual(["msg_1", "msg_2", "msg_3"])
  })

  test("a read of a session ends once all who wait for it gave it up, and the next one starts anew", async () => {
    const reads: { signal?: AbortSignal; answer: (value: { data: Session }) => void }[] = []
    const store = createServerSession({
      session: {
        get: (_: unknown, options?: { signal?: AbortSignal }) =>
          new Promise((resolve, reject) => {
            reads.push({ signal: options?.signal, answer: resolve })
            options?.signal?.addEventListener("abort", () => reject(options.signal?.reason))
          }),
      },
    } as unknown as VectorClient)
    const [first, second] = [new AbortController(), new AbortController()]
    const alone = store.resolve("root", { signal: first.signal }).catch(() => "ended")
    first.abort()
    expect(await alone).toBe("ended")
    expect(await store.resolve("root", { signal: first.signal }).catch(() => "ended")).toBe("ended")
    expect(reads).toHaveLength(1)

    // Another one waits for this read too, so it goes on.
    void store.resolve("root", { signal: second.signal }).catch(() => undefined)
    const other = store.resolve("root")
    second.abort()
    expect(reads.map((read) => read.signal?.aborted)).toEqual([true, false])
    reads[1].answer({ data: session("root") })
    expect((await other).id).toBe("root")
  })

  test("ancillary spend re-reads only that session's metadata", async () => {
    const sessions = { root: session("root") }
    const ctx = setup(sessions)
    await ctx.store.resolve("root")
    sessions.root = { ...session("root"), cost: 0.0003, time: { created: 1, updated: 2 } }

    ctx.store.apply({ type: "session.next.ancillary.usage", properties: { sessionID: "root", cost: 0.0003 } })
    await Promise.resolve()
    await Promise.resolve()

    expect(ctx.get).toEqual([{ sessionID: "root" }, { sessionID: "root" }])
    expect(ctx.messages).toEqual([])
    expect(ctx.store.get("root")?.cost).toBe(0.0003)
  })

  test("a session read answered after a newer session.updated keeps the newer session", async () => {
    const answers: ((value: { data: Session }) => void)[] = []
    const client = {
      session: { get: () => new Promise((resolve) => answers.push(resolve)) },
    } as unknown as VectorClient
    const store = createServerSession(client)
    store.apply({ type: "session.created", properties: { info: session("root") } })

    // The title's spend lands first and starts a read; the title itself arrives before the read is answered.
    store.apply({ type: "session.next.ancillary.usage", properties: { sessionID: "root", cost: 0.0003 } })
    const titled = {
      ...session("root"),
      title: "Refactor the request module",
      cost: 0.0003,
      time: { created: 1, updated: 2 },
    }
    store.apply({ type: "session.updated", properties: { info: titled } })
    answers[0]!({ data: { ...session("root"), cost: 0.0003, time: { created: 1, updated: 2 } } })
    await Promise.resolve()
    await Promise.resolve()

    expect(answers).toHaveLength(1)
    expect(store.get("root")?.title).toBe("Refactor the request module")
    expect(store.get("root")?.time.updated).toBe(2)
  })

  test("an undo in another window ends what waits to go to the conversation, and nothing else does", () => {
    const store = createServerSession({ session: {} } as unknown as VectorClient)
    const say = (messageID?: string) =>
      store.apply({
        type: "session.updated",
        properties: { info: { ...session("root"), ...(messageID ? { revert: { messageID } } : {}) } },
      })
    say()
    const first = stopSignal("root")
    say()
    expect(first.aborted).toBe(false)
    say("message-2")
    expect(first.aborted).toBe(true)
    // What is sent from here on was written knowing it, until more is taken back.
    const next = stopSignal("root")
    say("message-2")
    say()
    expect(next.aborted).toBe(false)
    say("message-2")
    expect(next.aborted).toBe(true)
  })

  test("loads session content through the server client", async () => {
    const ctx = setup({ root: session("root") })

    await ctx.store.sync("root")

    expect(ctx.get).toEqual([{ sessionID: "root" }])
    expect(ctx.messages).toEqual([{ sessionID: "root", limit: 2, before: undefined }])
    expect(ctx.store.data.message.root).toEqual([])
  })

  test("merges live events into the initial page", async () => {
    const pending = deferredResponse()
    const user = userMessage("message-1")
    const live = userMessage("message-2", { time: { created: 2 } })
    const livePart = textPart(live.id, { text: "live" })
    const store = createServerSession(messageClient(pending.promise))
    const loading = store.sync("child")

    store.apply({ type: "message.updated", properties: { info: live } })
    store.apply({ type: "message.part.updated", properties: { sessionID: "child", part: livePart, time: 2 } })
    pending.resolve(response([{ info: user, parts: [] }]))
    await loading

    expect(store.data.message.child).toEqual([user, live])
    expect(store.data.part[live.id]).toEqual([livePart])
  })

  test("preserves same-ID live updates over the initial page", async () => {
    const pending = deferredResponse()
    const fetched = userMessage("message")
    const fetchedPart = textPart(fetched.id, { text: "fetched" })
    const live = { ...fetched, time: { created: 2 } }
    const livePart = { ...fetchedPart, text: "live" }
    const store = createServerSession(messageClient(pending.promise))
    const loading = store.sync("child")

    store.apply({ type: "message.updated", properties: { info: live } })
    store.apply({ type: "message.part.updated", properties: { sessionID: "child", part: livePart, time: 2 } })
    pending.resolve(response([{ info: fetched, parts: [fetchedPart] }]))
    await loading

    expect(store.data.message.child).toEqual([live])
    expect(store.data.part[live.id]).toEqual([livePart])
  })

  test("preserves removals received during the initial load", async () => {
    const pending = deferredResponse()
    const removed = userMessage("message-1")
    const kept = { ...removed, id: "message-2" }
    const part = textPart(kept.id, { text: "removed" })
    const store = createServerSession(messageClient(pending.promise))
    const loading = store.sync("child")

    store.apply({ type: "message.removed", properties: { sessionID: "child", messageID: removed.id } })
    store.apply({
      type: "message.part.removed",
      properties: { sessionID: "child", messageID: kept.id, partID: part.id },
    })
    pending.resolve(
      response([
        { info: removed, parts: [] },
        { info: kept, parts: [part] },
      ]),
    )
    await loading

    expect(store.data.message.child).toEqual([kept])
    expect(store.data.part[kept.id]).toBeUndefined()
  })

  test("keeps removal tracking isolated across load generations", async () => {
    const firstResponse = deferredResponse()
    const secondResponse = deferredResponse()
    const message = userMessage("message")
    const store = createServerSession(messageClient(firstResponse.promise, secondResponse.promise))
    const first = store.sync("child")

    store.apply({ type: "message.removed", properties: { sessionID: "child", messageID: message.id } })
    store.apply({
      type: "session.deleted",
      properties: { sessionID: "child", info: session("child", "root") },
    })
    const second = store.sync("child")

    firstResponse.resolve(response())
    await first
    secondResponse.resolve(response([{ info: message, parts: [] }]))
    await second

    expect(store.data.message.child).toEqual([message])
  })

  test("tracks removals in a replacement load generation", async () => {
    const firstResponse = deferredResponse()
    const secondResponse = deferredResponse()
    const message = userMessage("message")
    const store = createServerSession(messageClient(firstResponse.promise, secondResponse.promise))
    const first = store.sync("child")
    store.apply({
      type: "session.deleted",
      properties: { sessionID: "child", info: session("child", "root") },
    })
    const second = store.sync("child")

    store.apply({ type: "message.removed", properties: { sessionID: "child", messageID: message.id } })
    firstResponse.resolve(response())
    await first
    secondResponse.resolve(response([{ info: message, parts: [] }]))
    await second

    expect(store.data.message.child).toEqual([])
  })

  test("one message an event brings is not the conversation, until its messages are read", async () => {
    const pending = deferredResponse()
    const message = userMessage("message")
    const store = createServerSession(messageClient(pending.promise))
    expect(store.whole("child")).toBe(false)
    store.apply({ type: "message.updated", properties: { info: userMessage("newest") } })
    expect(store.data.message.child).toHaveLength(1)
    expect(store.whole("child")).toBe(false)

    const reading = store.sync("child")
    expect(store.whole("child")).toBe(false)
    pending.resolve(response([{ info: message, parts: [] }]))
    await reading
    expect(store.whole("child")).toBe(true)
  })

  test("an empty conversation that was read is whole, and so is a new one with only its first message", async () => {
    const store = createServerSession(messageClient(response()))
    await store.sync("child")
    expect(store.data.message.child).toEqual([])
    expect(store.whole("child")).toBe(true)

    const message = userMessage("first", { sessionID: "new" })
    store.optimistic.add({ sessionID: "new", message, parts: [textPart(message.id, { sessionID: "new" })] })
    expect(store.whole("new")).toBe(true)
    store.apply({ type: "message.updated", properties: { info: userMessage("other", { sessionID: "new" }) } })
    expect(store.whole("new")).toBe(false)
  })

  test("a session made here is whole before its first message, until one comes that was not written here", async () => {
    const store = createServerSession(messageClient(response()))
    expect(store.whole("child")).toBe(false)
    store.begin(session("child"))
    expect(store.whole("child")).toBe(true)
    store.apply({ type: "message.updated", properties: { info: userMessage("other") } })
    expect(store.whole("child")).toBe(false)
  })

  test("a new message's ID waits for a conversation that is still being read, and sorts after all of it", async () => {
    const pending = deferredResponse()
    const last = "msg_f7cd28800001aaaaaaaaaaaaaa"
    const client = messageClient(pending.promise)
    const store = createServerSession(client)
    void store.sync("child")
    const ready = store.readLastID("child")
    pending.resolve(response([{ info: userMessage(last), parts: [] }]))
    await ready
    const first = store.nextID("child")
    const second = store.nextID("child")
    expect([second, first, last].toSorted()).toEqual([last, first, second])
    expect(client.requests).toHaveLength(1)
  })

  test("the last ID is found behind messages from after the time in an ID started over", async () => {
    const last = "msg_f7cd28800001aaaaaaaaaaaaaa"
    const time = { created: Date.now() }
    const lost = [
      userMessage(Identifier.ascending("message"), { time }),
      userMessage(Identifier.ascending("message"), { time }),
    ]
    const client = messageClient(
      response(
        lost.map((info) => ({ info, parts: [] })),
        "older",
      ),
      response([{ info: userMessage(last), parts: [] }]),
    )
    const store = createServerSession(client)
    await store.readLastID("child")
    expect(store.nextID("child") > last).toBe(true)
    // It is asked for once.
    await store.readLastID("child")
    expect(client.requests).toHaveLength(2)
  })

  test("older messages are asked for only as far back as the day the time in an ID started over", async () => {
    const lost = userMessage(Identifier.ascending("message"), { time: { created: Date.now() } })
    const client = messageClient(
      response([{ info: lost, parts: [] }], "older"),
      // From so long ago that the clock's own IDs sort after it.
      response([{ info: userMessage("msg_000000000001aaaaaaaaaaaaaa"), parts: [] }], "oldest"),
    )
    const store = createServerSession(client)
    await store.readLastID("child")
    expect(client.requests).toHaveLength(2)
    expect(store.nextID("child") > lost.id).toBe(true)
  })

  test("a conversation that cannot be read gives the clock's ID", async () => {
    const store = createServerSession(messageClient(), { retry: retryImmediately })
    await store.readLastID("child")
    expect(store.nextID("child").slice(0, 12)).toBe(Identifier.ascending("message").slice(0, 12))
  })

  test("preserves remove then re-add when a refresh omits the message", async () => {
    const pending = deferredResponse()
    const message = userMessage("message")
    const store = createServerSession(messageClient(response([{ info: message, parts: [] }]), pending.promise))
    await store.sync("child")
    const refreshing = store.sync("child", { force: true })

    store.apply({ type: "message.removed", properties: { sessionID: "child", messageID: message.id } })
    store.apply({ type: "message.updated", properties: { info: message } })
    pending.resolve(response())
    await refreshing

    expect(store.data.message.child).toEqual([message])
  })

  test("preserves a re-added message without restoring removed parts", async () => {
    const pending = deferredResponse()
    const message = userMessage("message")
    const part = textPart(message.id, { text: "stale" })
    const store = createServerSession(messageClient(response([{ info: message, parts: [] }]), pending.promise))
    await store.sync("child")
    const refreshing = store.sync("child", { force: true })

    store.apply({ type: "message.removed", properties: { sessionID: "child", messageID: message.id } })
    store.apply({ type: "message.updated", properties: { info: message } })
    pending.resolve(response([{ info: message, parts: [part] }]))
    await refreshing

    expect(store.data.message.child).toEqual([message])
    expect(store.data.part[message.id]).toBeUndefined()
  })

  test("preserves optimistic parts re-added after removal during a refresh", async () => {
    const pending = deferredResponse()
    const message = userMessage("message")
    const stale = textPart(message.id, { id: "stale", text: "stale" })
    const part = textPart(message.id, { id: "optimistic", text: "optimistic" })
    const store = createServerSession(
      messageClient(response([{ info: message, parts: [] }]), pending.promise, response()),
    )
    await store.sync("child")
    const refreshing = store.sync("child", { force: true })

    store.apply({ type: "message.removed", properties: { sessionID: "child", messageID: message.id } })
    store.optimistic.add({ sessionID: "child", message, parts: [part] })
    pending.resolve(response([{ info: message, parts: [stale] }]))
    await refreshing

    expect(store.data.message.child).toEqual([message])
    expect(store.data.part[message.id]).toEqual([part])

    await store.sync("child", { force: true })
    expect(store.data.message.child).toEqual([message])
    expect(store.data.part[message.id]).toEqual([part])
  })

  test("drops stale event content omitted by a complete initial page", async () => {
    const stale = userMessage("stale")
    const store = createServerSession(messageClient(response()))
    store.apply({ type: "message.updated", properties: { info: stale } })

    await store.sync("child")

    expect(store.data.message.child).toEqual([])
  })

  test("preserves event content outside an incomplete initial page", async () => {
    const live = userMessage("message-1")
    const fetched = userMessage("message-2", { time: { created: 2 } })
    const store = createServerSession(messageClient(response([{ info: fetched, parts: [] }], "older")))
    store.apply({ type: "message.updated", properties: { info: live } })

    await store.sync("child")

    expect(store.data.message.child).toEqual([live, fetched])
  })

  test("does not restore removed optimistic content on refresh", async () => {
    const message = userMessage("message")
    const part = textPart(message.id, { text: "removed" })
    const kept = { ...message, id: "kept" }
    const keptPart = { ...part, id: "kept-part", messageID: kept.id }
    const store = createServerSession(messageClient(response([{ info: kept, parts: [] }])))
    store.optimistic.add({ sessionID: "child", message, parts: [part] })
    store.optimistic.add({ sessionID: "child", message: kept, parts: [keptPart] })

    store.apply({ type: "message.removed", properties: { sessionID: "child", messageID: message.id } })
    store.apply({
      type: "message.part.removed",
      properties: { sessionID: "child", messageID: kept.id, partID: keptPart.id },
    })
    await store.sync("child", { force: true })

    expect(store.data.message.child).toEqual([kept])
    expect(store.data.part[message.id]).toBeUndefined()
    expect(store.data.part[kept.id]).toBeUndefined()
  })

  test("replaces confirmed optimistic content with the initial page", async () => {
    const optimistic = userMessage("message")
    const fetched = { ...optimistic, time: { created: 2 } }
    const store = createServerSession(messageClient(response([{ info: fetched, parts: [] }])))
    store.optimistic.add({ sessionID: "child", message: optimistic, parts: [] })

    await store.sync("child")

    expect(store.data.message.child).toEqual([fetched])
  })

  test("replaces a confirmed optimistic part with fetched content", async () => {
    const pending = deferredResponse()
    const message = userMessage("message")
    const optimistic = textPart(message.id, { text: "optimistic" })
    const fetched = { ...optimistic, text: "fetched" }
    const store = createServerSession(messageClient(pending.promise))
    const loading = store.sync("child")

    store.optimistic.add({ sessionID: "child", message, parts: [optimistic] })
    pending.resolve(response([{ info: message, parts: [fetched] }]))
    await loading

    expect(store.data.part[message.id]).toEqual([fetched])
  })

  test("rolls back only unconfirmed optimistic parts", async () => {
    const pending = deferredResponse()
    const message = userMessage("message")
    const confirmed = textPart(message.id, { id: "confirmed", text: "confirmed" })
    const pendingPart = textPart(message.id, { id: "pending", text: "pending" })
    const store = createServerSession(messageClient(pending.promise))
    const loading = store.sync("child")
    store.optimistic.add({ sessionID: "child", message, parts: [confirmed, pendingPart] })

    pending.resolve(response([{ info: message, parts: [confirmed] }]))
    await loading
    store.optimistic.remove({ sessionID: "child", messageID: message.id })

    expect(store.data.message.child).toEqual([message])
    expect(store.data.part[message.id]).toEqual([confirmed])
  })

  test("updates confirmed optimistic parts from later pages", async () => {
    const message = userMessage("message")
    const confirmed = textPart(message.id, { id: "confirmed", text: "first" })
    const updated = { ...confirmed, text: "updated" }
    const pendingPart = textPart(message.id, { id: "pending", text: "pending" })
    const store = createServerSession(
      messageClient(response([{ info: message, parts: [confirmed] }]), response([{ info: message, parts: [updated] }])),
    )
    store.optimistic.add({ sessionID: "child", message, parts: [confirmed, pendingPart] })
    await store.sync("child")

    await store.sync("child", { force: true })
    store.optimistic.remove({ sessionID: "child", messageID: message.id })

    expect(store.data.part[message.id]).toEqual([updated])
  })

  test("does not restore a confirmed optimistic part after its removal event", async () => {
    const message = userMessage("message")
    const confirmed = textPart(message.id, { id: "confirmed", text: "confirmed" })
    const pendingPart = textPart(message.id, { id: "pending", text: "pending" })
    const store = createServerSession(
      messageClient(response([{ info: message, parts: [confirmed] }]), response([{ info: message, parts: [] }])),
    )
    store.optimistic.add({ sessionID: "child", message, parts: [confirmed, pendingPart] })
    await store.sync("child")
    store.apply({
      type: "message.part.removed",
      properties: { sessionID: "child", messageID: message.id, partID: confirmed.id },
    })

    await store.sync("child", { force: true })

    expect(store.data.part[message.id]).toEqual([pendingPart])
  })

  test("clears delta buffers when removing optimistic content", () => {
    const message = userMessage("message")
    const part = textPart(message.id, { text: "optimistic" })
    const store = setup({ child: session("child") }).store
    store.optimistic.add({ sessionID: "child", message, parts: [part] })
    store.apply({
      type: "message.part.delta",
      properties: { sessionID: "child", messageID: message.id, partID: part.id, field: "text", delta: " delta" },
    })

    store.optimistic.remove({ sessionID: "child", messageID: message.id })

    expect(store.data.part[message.id]).toBeUndefined()
    expect(store.data.part_text_accum_delta[part.id]).toBeUndefined()
  })

  test("does not remove content confirmed by a message event", () => {
    const message = userMessage("message")
    const part = textPart(message.id)
    const store = setup({ child: session("child") }).store
    store.optimistic.add({ sessionID: "child", message, parts: [part] })
    store.apply({ type: "message.updated", properties: { sessionID: "child", info: message } })

    store.optimistic.remove({ sessionID: "child", messageID: message.id })

    expect(store.data.message.child).toEqual([message])
    expect(store.data.part[message.id]).toBeUndefined()
  })

  test("does not remove parts confirmed by part events", () => {
    const message = userMessage("message")
    const part = textPart(message.id)
    const store = setup({ child: session("child") }).store
    store.optimistic.add({ sessionID: "child", message, parts: [part] })
    store.apply({ type: "message.updated", properties: { sessionID: "child", info: message } })
    store.apply({ type: "message.part.updated", properties: { sessionID: "child", part, time: 2 } })

    store.optimistic.remove({ sessionID: "child", messageID: message.id })

    expect(store.data.message.child).toEqual([message])
    expect(store.data.part[message.id]).toEqual([part])
  })

  test("treats a part event as confirmation when it precedes the message event", () => {
    const message = userMessage("message")
    const part = textPart(message.id)
    const store = setup({ child: session("child") }).store
    store.optimistic.add({ sessionID: "child", message, parts: [part] })
    store.apply({ type: "message.part.updated", properties: { sessionID: "child", part, time: 2 } })

    store.optimistic.remove({ sessionID: "child", messageID: message.id })

    expect(store.data.message.child).toEqual([message])
    expect(store.data.part[message.id]).toEqual([part])
  })

  test("clears stale parts when the initial page has none", async () => {
    const pending = deferredResponse()
    const message = userMessage("message")
    const part = textPart(message.id, { text: "stale" })
    const store = createServerSession(messageClient(pending.promise))
    store.apply({ type: "message.updated", properties: { info: message } })
    store.apply({ type: "message.part.updated", properties: { sessionID: "child", part, time: 1 } })
    const loading = store.sync("child")

    pending.resolve(response([{ info: message, parts: [] }]))
    await loading

    expect(store.data.part[message.id]).toBeUndefined()
  })

  test("clears delta buffers for parts omitted by the initial page", async () => {
    const pending = deferredResponse()
    const message = userMessage("message")
    const kept = textPart(message.id, { id: "part-1", text: "kept" })
    const removed: Part = { ...kept, id: "part-2", text: "removed" }
    const store = createServerSession(messageClient(pending.promise))
    store.apply({ type: "message.updated", properties: { info: message } })
    store.apply({ type: "message.part.updated", properties: { sessionID: "child", part: kept, time: 1 } })
    store.apply({ type: "message.part.updated", properties: { sessionID: "child", part: removed, time: 1 } })
    store.apply({
      type: "message.part.delta",
      properties: { sessionID: "child", messageID: message.id, partID: removed.id, field: "text", delta: " delta" },
    })
    const loading = store.sync("child")

    pending.resolve(response([{ info: message, parts: [kept] }]))
    await loading

    expect(store.data.part[message.id]).toEqual([kept])
    expect(store.data.part_text_accum_delta[removed.id]).toBeUndefined()
  })

  test("clears a stale delta buffer when a refresh replaces its part", async () => {
    const message = userMessage("message")
    const stale = textPart(message.id, { text: "stale" })
    const fetched = { ...stale, text: "fetched" }
    const store = createServerSession(
      messageClient(response([{ info: message, parts: [stale] }]), response([{ info: message, parts: [fetched] }])),
    )
    await store.sync("child")
    store.apply({
      type: "message.part.delta",
      properties: { sessionID: "child", messageID: message.id, partID: stale.id, field: "text", delta: " delta" },
    })

    await store.sync("child", { force: true })

    expect(store.data.part[message.id]).toEqual([fetched])
    expect(store.data.part_text_accum_delta[stale.id]).toBeUndefined()
  })

  test("preserves a non-durable delta received before refresh", async () => {
    const message = userMessage("message")
    const part = textPart(message.id, { text: "stale" })
    const store = createServerSession(
      messageClient(response([{ info: message, parts: [part] }]), response([{ info: message, parts: [{ ...part }] }])),
    )
    await store.sync("child")
    store.apply({
      type: "message.part.delta",
      properties: { sessionID: "child", messageID: message.id, partID: part.id, field: "text", delta: " delta" },
    })

    await store.sync("child", { force: true })

    expect(store.data.part[message.id]).toEqual([{ ...part, text: "stale delta" }])
    expect(store.data.part_text_accum_delta[part.id]).toBe("stale delta")
  })

  // A window that opens while an answer is written: the engine names where in the text each piece stands.
  const words = (message: { id: string }, delta: string, at: number) => ({
    type: "message.part.delta",
    properties: { sessionID: "child", messageID: message.id, partID: "part", field: "text", delta, at },
  })

  test("goes on from the words a page brought, without doubling or losing any that came while it loaded", async () => {
    const pending = deferredResponse()
    const message = userMessage("message")
    const store = createServerSession(messageClient(pending.promise))
    const loading = store.sync("child")
    store.apply(words(message, " far", 13))
    store.apply(words(message, ", and", 17))
    // The engine read the page between those two.
    pending.resolve(response([{ info: message, parts: [textPart(message.id, { text: "The answer so far" })] }]))
    await loading
    expect(store.data.part[message.id]).toMatchObject([{ text: "The answer so far, and" }])

    store.apply(words(message, " far, and on", 13))
    expect(store.data.part[message.id]).toMatchObject([{ text: "The answer so far, and on" }])
    expect(store.data.part_text_accum_delta.part).toBe("The answer so far, and on")
  })

  test("reads the words it missed once, instead of writing on behind a gap", async () => {
    const pending = deferredResponse()
    const message = userMessage("message")
    const part = textPart(message.id, { text: "The" })
    const client = messageClient(response([{ info: message, parts: [part] }]), pending.promise)
    const store = createServerSession(client)
    await store.sync("child")
    store.apply(words(message, " answer", 3))

    store.apply(words(message, " far", 13))
    expect(store.data.part[message.id]).toMatchObject([{ text: "The answer" }])
    await client.requested(2)
    store.apply(words(message, ", and", 17))
    pending.resolve(response([{ info: message, parts: [{ ...part, text: "The answer so far" }] }]))
    await Bun.sleep(5)
    expect(store.data.part[message.id]).toMatchObject([{ text: "The answer so far, and" }])

    // A page that does not help is not asked for again and again.
    store.apply(words(message, "later", 90))
    store.apply(words(message, "still", 95))
    await Bun.sleep(5)
    expect(client.requests).toHaveLength(2)
    expect(store.data.part[message.id]).toMatchObject([{ text: "The answer so far, and" }])
    store.apply({
      type: "message.part.updated",
      properties: { sessionID: "child", part: { ...part, text: "All of it" }, time: 2 },
    })
    expect(store.data.part[message.id]).toMatchObject([{ text: "All of it" }])
  })

  test("accepts fetched text that intentionally replaces an accumulated prefix", async () => {
    const message = userMessage("message")
    const part = textPart(message.id, { text: "abc" })
    const fetched = { ...part, text: "ab" }
    const store = createServerSession(
      messageClient(response([{ info: message, parts: [part] }]), response([{ info: message, parts: [fetched] }])),
    )
    await store.sync("child")
    store.apply({
      type: "message.part.delta",
      properties: { sessionID: "child", messageID: message.id, partID: part.id, field: "text", delta: "def" },
    })

    await store.sync("child", { force: true })

    expect(store.data.part[message.id]).toEqual([fetched])
    expect(store.data.part_text_accum_delta[part.id]).toBeUndefined()
  })

  test("preserves an unpersisted delta suffix after partial server catch-up", async () => {
    const message = userMessage("message")
    const part = textPart(message.id, { text: "a" })
    const fetched = { ...part, text: "ab" }
    const store = createServerSession(
      messageClient(response([{ info: message, parts: [part] }]), response([{ info: message, parts: [fetched] }])),
    )
    await store.sync("child")
    store.apply({
      type: "message.part.delta",
      properties: { sessionID: "child", messageID: message.id, partID: part.id, field: "text", delta: "bc" },
    })

    await store.sync("child", { force: true })

    expect(store.data.part[message.id]).toEqual([{ ...part, text: "abc" }])
    expect(store.data.part_text_accum_delta[part.id]).toBe("abc")
  })

  test("clears delta state after exact server catch-up", async () => {
    const message = userMessage("message")
    const part = textPart(message.id, { text: "a" })
    const fetched = { ...part, text: "ab" }
    const store = createServerSession(
      messageClient(response([{ info: message, parts: [part] }]), response([{ info: message, parts: [fetched] }])),
    )
    await store.sync("child")
    store.apply({
      type: "message.part.delta",
      properties: { sessionID: "child", messageID: message.id, partID: part.id, field: "text", delta: "b" },
    })

    await store.sync("child", { force: true })

    expect(store.data.part[message.id]).toEqual([fetched])
    expect(store.data.part_text_accum_delta[part.id]).toBeUndefined()
  })

  test("uses the successful retry response over events from a failed attempt", async () => {
    const failed = Promise.withResolvers<MessageResponse>()
    const retried = Promise.withResolvers<MessageResponse>()
    const message = userMessage("message")
    const stale = textPart(message.id, { text: "stale" })
    const intermediate = { ...stale, text: "intermediate" }
    const fetched = { ...stale, text: "fetched" }
    const client = messageClient(failed.promise, retried.promise)
    const store = createServerSession(client, { retry: retryImmediately })
    store.apply({ type: "message.updated", properties: { info: message } })
    store.apply({ type: "message.part.updated", properties: { sessionID: "child", part: stale, time: 1 } })
    const loading = store.sync("child")

    store.apply({ type: "message.part.updated", properties: { sessionID: "child", part: intermediate, time: 2 } })
    failed.reject(new Error("failed to fetch"))
    await client.requested(2)
    retried.resolve(response([{ info: message, parts: [fetched] }]))
    await loading

    expect(store.data.part[message.id]).toEqual([fetched])
  })

  test("preserves non-durable deltas across message retries", async () => {
    const failed = Promise.withResolvers<MessageResponse>()
    const retried = Promise.withResolvers<MessageResponse>()
    const message = userMessage("message")
    const part = textPart(message.id, { text: "stale" })
    const client = messageClient(failed.promise, retried.promise)
    const store = createServerSession(client, { retry: retryImmediately })
    store.apply({ type: "message.updated", properties: { info: message } })
    store.apply({ type: "message.part.updated", properties: { sessionID: "child", part, time: 1 } })
    const loading = store.sync("child")

    store.apply({
      type: "message.part.delta",
      properties: { sessionID: "child", messageID: message.id, partID: part.id, field: "text", delta: " delta" },
    })
    failed.reject(new Error("failed to fetch"))
    await client.requested(2)
    retried.resolve(response([{ info: message, parts: [part] }]))
    await loading

    expect(store.data.part[message.id]).toEqual([{ ...part, text: "stale delta" }])
  })

  test("preserves part removals across message retries", async () => {
    const failed = Promise.withResolvers<MessageResponse>()
    const retried = Promise.withResolvers<MessageResponse>()
    const message = userMessage("message")
    const part = textPart(message.id)
    const client = messageClient(response([{ info: message, parts: [part] }]), failed.promise, retried.promise)
    const store = createServerSession(client, { retry: retryImmediately })
    await store.sync("child")
    const loading = store.sync("child", { force: true })

    store.apply({
      type: "message.part.removed",
      properties: { sessionID: "child", messageID: message.id, partID: part.id },
    })
    failed.reject(new Error("failed to fetch"))
    await client.requested(3)
    retried.resolve(response([{ info: message, parts: [part] }]))
    await loading

    expect(store.data.part[message.id]).toBeUndefined()
  })

  test("preserves message removals across message retries", async () => {
    const failed = Promise.withResolvers<MessageResponse>()
    const retried = Promise.withResolvers<MessageResponse>()
    const message = userMessage("message")
    const part = textPart(message.id)
    const client = messageClient(response([{ info: message, parts: [part] }]), failed.promise, retried.promise)
    const store = createServerSession(client, { retry: retryImmediately })
    await store.sync("child")
    const loading = store.sync("child", { force: true })

    store.apply({ type: "message.removed", properties: { sessionID: "child", messageID: message.id } })
    failed.reject(new Error("failed to fetch"))
    await client.requested(3)
    retried.resolve(response([{ info: message, parts: [part] }]))
    await loading

    expect(store.data.message.child).toEqual([])
    expect(store.data.part[message.id]).toBeUndefined()
  })

  test("preserves optimistic re-adds across message retries", async () => {
    const failed = Promise.withResolvers<MessageResponse>()
    const retried = Promise.withResolvers<MessageResponse>()
    const message = userMessage("message")
    const stale = textPart(message.id, { id: "stale", text: "stale" })
    const optimistic = textPart(message.id, { id: "optimistic", text: "optimistic" })
    const client = messageClient(response([{ info: message, parts: [stale] }]), failed.promise, retried.promise)
    const store = createServerSession(client, { retry: retryImmediately })
    await store.sync("child")
    const loading = store.sync("child", { force: true })

    store.apply({ type: "message.removed", properties: { sessionID: "child", messageID: message.id } })
    store.optimistic.add({ sessionID: "child", message, parts: [optimistic] })
    failed.reject(new Error("failed to fetch"))
    await client.requested(3)
    retried.resolve(response([{ info: message, parts: [stale] }]))
    await loading

    expect(store.data.message.child).toEqual([message])
    expect(store.data.part[message.id]).toEqual([optimistic])
  })

  test("accepts part omission from a successful retry after an earlier delta", async () => {
    const failed = Promise.withResolvers<MessageResponse>()
    const retried = Promise.withResolvers<MessageResponse>()
    const message = userMessage("message")
    const part = textPart(message.id)
    const client = messageClient(response([{ info: message, parts: [part] }]), failed.promise, retried.promise)
    const store = createServerSession(client, { retry: retryImmediately })
    await store.sync("child")
    const loading = store.sync("child", { force: true })

    store.apply({
      type: "message.part.delta",
      properties: { sessionID: "child", messageID: message.id, partID: part.id, field: "text", delta: " delta" },
    })
    failed.reject(new Error("failed to fetch"))
    await client.requested(3)
    retried.resolve(response([{ info: message, parts: [] }]))
    await loading

    expect(store.data.part[message.id]).toBeUndefined()
    expect(store.data.part_text_accum_delta[part.id]).toBeUndefined()
  })

  test("clears load-owned orphan parts when all retries fail", async () => {
    const first = Promise.withResolvers<MessageResponse>()
    const second = Promise.withResolvers<MessageResponse>()
    const third = Promise.withResolvers<MessageResponse>()
    const message = userMessage("message")
    const part = textPart(message.id)
    const client = messageClient(first.promise, second.promise, third.promise)
    const store = createServerSession(client, { retry: retryImmediately })
    const loading = store.sync("child").catch((error) => error)

    store.apply({ type: "message.part.updated", properties: { sessionID: "child", part, time: 2 } })
    first.reject(new Error("failed to fetch"))
    await client.requested(2)
    second.reject(new Error("failed to fetch"))
    await client.requested(3)
    third.reject(new Error("failed to fetch"))
    await loading

    expect(store.data.part[message.id]).toBeUndefined()
  })

  test("preserves live updates during a forced refresh", async () => {
    const pending = deferredResponse()
    const stale = userMessage("message")
    const stalePart = textPart(stale.id, { text: "stale" })
    const store = createServerSession(messageClient(response([{ info: stale, parts: [stalePart] }]), pending.promise))
    await store.sync("child")
    const refreshing = store.sync("child", { force: true })
    const live = { ...stale, time: { created: 2 } }

    store.apply({ type: "message.updated", properties: { info: live } })
    store.apply({
      type: "message.part.delta",
      properties: { sessionID: "child", messageID: stale.id, partID: stalePart.id, field: "text", delta: " live" },
    })
    pending.resolve(response([{ info: stale, parts: [stalePart] }]))
    await refreshing

    expect(store.data.message.child).toEqual([live])
    expect(store.data.part[stale.id]).toEqual([{ ...stalePart, text: "stale live" }])
  })

  test("keeps fetched message metadata when only a part changes", async () => {
    const pending = deferredResponse()
    const stale = userMessage("message")
    const fetched = { ...stale, time: { created: 2 } }
    const part = textPart(stale.id, { text: "stale" })
    const store = createServerSession(messageClient(response([{ info: stale, parts: [part] }]), pending.promise))
    await store.sync("child")
    const refreshing = store.sync("child", { force: true })

    store.apply({
      type: "message.part.delta",
      properties: { sessionID: "child", messageID: stale.id, partID: part.id, field: "text", delta: " live" },
    })
    pending.resolve(response([{ info: fetched, parts: [part] }]))
    await refreshing

    expect(store.data.message.child).toEqual([fetched])
    expect(store.data.part[stale.id]).toEqual([{ ...part, text: "stale live" }])
  })

  test("preserves a part update when a forced refresh omits its message", async () => {
    const pending = deferredResponse()
    const message = userMessage("message")
    const stale = textPart(message.id, { text: "stale" })
    const live = { ...stale, text: "live" }
    const store = createServerSession(messageClient(response([{ info: message, parts: [stale] }]), pending.promise))
    await store.sync("child")
    const refreshing = store.sync("child", { force: true })

    store.apply({ type: "message.part.updated", properties: { sessionID: "child", part: live, time: 2 } })
    pending.resolve(response())
    await refreshing

    expect(store.data.message.child).toEqual([message])
    expect(store.data.part[message.id]).toEqual([live])
  })

  test("ignores a late part update after its message is removed", async () => {
    const pending = deferredResponse()
    const message = userMessage("message")
    const part = textPart(message.id)
    const store = createServerSession(messageClient(pending.promise))
    const loading = store.sync("child")

    store.apply({ type: "message.updated", properties: { info: message } })
    store.apply({ type: "message.removed", properties: { sessionID: "child", messageID: message.id } })
    store.apply({ type: "message.part.updated", properties: { sessionID: "child", part, time: 2 } })
    pending.resolve(response([{ info: message, parts: [part] }]))
    await loading

    expect(store.data.message.child).toEqual([])
    expect(store.data.part[message.id]).toBeUndefined()
  })

  test("ignores a late part update after a completed message removal", () => {
    const message = userMessage("message")
    const part = textPart(message.id)
    const store = setup({ child: session("child") }).store
    store.apply({ type: "message.updated", properties: { info: message } })
    store.apply({ type: "message.removed", properties: { sessionID: "child", messageID: message.id } })

    store.apply({ type: "message.part.updated", properties: { sessionID: "child", part, time: 2 } })

    expect(store.data.part[message.id]).toBeUndefined()
  })

  test("does not restore a completed message removal from a stale refresh", async () => {
    const message = userMessage("message")
    const part = textPart(message.id)
    const store = createServerSession(
      messageClient(response([{ info: message, parts: [part] }]), response([{ info: message, parts: [part] }])),
    )
    await store.sync("child")
    store.apply({ type: "message.removed", properties: { sessionID: "child", messageID: message.id } })

    await store.sync("child", { force: true })

    expect(store.data.message.child).toEqual([])
    expect(store.data.part[message.id]).toBeUndefined()
  })

  test("does not restore a completed part removal from a stale refresh", async () => {
    const message = userMessage("message")
    const part = textPart(message.id)
    const store = createServerSession(
      messageClient(response([{ info: message, parts: [part] }]), response([{ info: message, parts: [part] }])),
    )
    await store.sync("child")
    store.apply({
      type: "message.part.removed",
      properties: { sessionID: "child", messageID: message.id, partID: part.id },
    })

    await store.sync("child", { force: true })

    expect(store.data.part[message.id]).toBeUndefined()
  })

  test("does not cache skipped optimistic parts", () => {
    const message = userMessage("message")
    const part = { id: "part", sessionID: "child", messageID: message.id, type: "step-start" as const }
    const store = setup({ child: session("child") }).store

    store.optimistic.add({ sessionID: "child", message, parts: [part] })

    expect(store.data.part[message.id]).toEqual([])
  })

  test("clears stale delta buffers when replacing optimistic parts", () => {
    const message = userMessage("message")
    const stale = textPart(message.id, { id: "stale", text: "stale" })
    const optimistic = textPart(message.id, { id: "optimistic", text: "optimistic" })
    const store = setup({ child: session("child") }).store
    store.optimistic.add({ sessionID: "child", message, parts: [stale] })
    store.apply({
      type: "message.part.delta",
      properties: { sessionID: "child", messageID: message.id, partID: stale.id, field: "text", delta: " delta" },
    })

    store.optimistic.add({ sessionID: "child", message, parts: [optimistic] })

    expect(store.data.part_text_accum_delta[stale.id]).toBeUndefined()
    expect(store.data.part_text_accum_delta[optimistic.id]).toBeUndefined()
  })

  test("keeps one copy of an attachment once a re-echoed message is stored", async () => {
    const message = userMessage("message")
    const image = (id: string): Extract<Part, { type: "file" }> => ({
      id,
      sessionID: "child",
      messageID: message.id,
      type: "file",
      mime: "image/png",
      filename: "image.png",
      url: "data:image/png;base64,AAAA",
    })
    const first = [textPart(message.id, { id: "a-text" }), image("a-image")]
    const second = [textPart(message.id, { id: "b-text" }), image("b-image")]
    const stored = [second[1], textPart(message.id, { id: "b-note", text: "hidden", synthetic: true }), second[0]]
    const store = createServerSession(messageClient(response([{ info: message, parts: stored }])))
    const shown = () => store.data.part[message.id] ?? []

    // Echoing a message again replaces its earlier echo; it does not add to it.
    store.optimistic.add({ sessionID: "child", message, parts: first })
    store.optimistic.add({ sessionID: "child", message, parts: second })
    store.apply({ type: "message.updated", properties: { sessionID: "child", info: message } })
    for (const part of stored) {
      store.apply({ type: "message.part.updated", properties: { sessionID: "child", part, time: 2 } })
    }
    expect(shown().map((part) => part.id)).toEqual(["b-image", "b-note", "b-text"])

    // Every echoed part is confirmed, so a reload restores nothing and a rollback removes nothing.
    await store.sync("child")
    store.optimistic.remove({ sessionID: "child", messageID: message.id })
    expect(shown().map((part) => part.id)).toEqual(["b-image", "b-note", "b-text"])
    expect(shown().filter((part) => part.type === "file")).toHaveLength(1)
  })

  test("preserves removals during history prepend", async () => {
    const pending = deferredResponse()
    const latest = userMessage("message-2", { time: { created: 2 } })
    const older = { ...latest, id: "message-1", time: { created: 1 } }
    const store = createServerSession(messageClient(response([{ info: latest, parts: [] }], "older"), pending.promise))
    await store.sync("child")
    const loading = store.history.loadMore("child")

    store.apply({ type: "message.removed", properties: { sessionID: "child", messageID: older.id } })
    pending.resolve(response([{ info: older, parts: [] }]))
    await loading

    expect(store.data.message.child).toEqual([latest])
  })

  test("preserves loaded history during an incomplete refresh", async () => {
    const older = userMessage("message-1")
    const latest = userMessage("message-2", { time: { created: 2 } })
    const fresh = userMessage("message-3", { time: { created: 3 } })
    const store = createServerSession(
      messageClient(
        response(
          [
            { info: older, parts: [] },
            { info: latest, parts: [] },
          ],
          "older",
        ),
        response(
          [
            { info: latest, parts: [] },
            { info: fresh, parts: [] },
          ],
          "older",
        ),
      ),
    )
    await store.sync("child")

    await store.sync("child", { force: true })

    expect(store.data.message.child).toEqual([older, latest, fresh])
  })

  test("drops stale recent messages omitted by an incomplete refresh", async () => {
    const third = userMessage("message-3", { time: { created: 3 } })
    const fourth = userMessage("message-4", { time: { created: 4 } })
    const stale = userMessage("message-5", { time: { created: 5 } })
    const store = createServerSession(
      messageClient(
        response(
          [
            { info: fourth, parts: [] },
            { info: stale, parts: [] },
          ],
          "older",
        ),
        response(
          [
            { info: third, parts: [] },
            { info: fourth, parts: [] },
          ],
          "older",
        ),
      ),
    )
    await store.sync("child")

    await store.sync("child", { force: true })

    expect(store.data.message.child).toEqual([third, fourth])
  })

  test("uses message creation time for incomplete refresh boundaries", async () => {
    const older = userMessage("msg_z", { time: { created: 1 } })
    const boundary = userMessage("msg_m", { time: { created: 2 } })
    const stale = userMessage("msg_a", { time: { created: 3 } })
    const store = createServerSession(
      messageClient(
        response(
          [
            { info: older, parts: [] },
            { info: stale, parts: [] },
          ],
          "older",
        ),
        response([{ info: boundary, parts: [] }], "older"),
      ),
    )
    await store.sync("child")

    await store.sync("child", { force: true })

    expect(store.data.message.child).toEqual([boundary, older])
  })

  test("preserves a part update for a message being loaded from history", async () => {
    const pending = deferredResponse()
    const latest = userMessage("message-2", { time: { created: 2 } })
    const older = userMessage("message-1")
    const stale = textPart(older.id, { text: "stale" })
    const live = { ...stale, text: "live" }
    const store = createServerSession(messageClient(response([{ info: latest, parts: [] }], "older"), pending.promise))
    await store.sync("child")
    const loading = store.history.loadMore("child")

    store.apply({ type: "message.part.updated", properties: { sessionID: "child", part: live, time: 2 } })
    pending.resolve(response([{ info: older, parts: [stale] }]))
    await loading

    expect(store.data.part[older.id]).toEqual([live])
  })

  test("does not clear newer orphan parts after terminal history prepend", async () => {
    const pending = deferredResponse()
    const latest = userMessage("message-2", { time: { created: 2 } })
    const older = userMessage("message-1")
    const newer = userMessage("message-3", { time: { created: 3 } })
    const part = textPart(newer.id, { text: "live" })
    const store = createServerSession(messageClient(response([{ info: latest, parts: [] }], "older"), pending.promise))
    await store.sync("child")
    const loading = store.history.loadMore("child")

    store.apply({ type: "message.part.updated", properties: { sessionID: "child", part, time: 3 } })
    pending.resolve(response([{ info: older, parts: [] }]))
    await loading
    store.apply({ type: "message.updated", properties: { sessionID: "child", info: newer } })

    expect(store.data.part[newer.id]).toEqual([part])
  })

  test("accepts an authoritative history part after an earlier unknown-parent update", async () => {
    const pending = deferredResponse()
    const history = deferredResponse()
    const latest = userMessage("message-2", { time: { created: 2 } })
    const older = userMessage("message-1")
    const part = textPart(older.id, { text: "live" })
    const store = createServerSession(messageClient(pending.promise, history.promise))
    const loading = store.sync("child")

    store.apply({ type: "message.part.updated", properties: { sessionID: "child", part, time: 2 } })
    pending.resolve(response([{ info: latest, parts: [] }], "older"))
    await loading

    expect(store.data.part[older.id]).toEqual([part])

    const loadingHistory = store.history.loadMore("child")
    history.resolve(response([{ info: older, parts: [{ ...part, text: "stale" }] }]))
    await loadingHistory

    expect(store.data.part[older.id]).toEqual([{ ...part, text: "stale" }])
  })

  test("preserves an unknown-parent part removal across pages", async () => {
    const initial = deferredResponse()
    const history = deferredResponse()
    const latest = userMessage("message-2", { time: { created: 2 } })
    const older = userMessage("message-1")
    const part = textPart(older.id)
    const store = createServerSession(messageClient(initial.promise, history.promise))
    const loading = store.sync("child")

    store.apply({
      type: "message.part.removed",
      properties: { sessionID: "child", messageID: older.id, partID: part.id },
    })
    initial.resolve(response([{ info: latest, parts: [] }], "older"))
    await loading
    const loadingHistory = store.history.loadMore("child")
    history.resolve(response([{ info: older, parts: [part] }]))
    await loadingHistory

    expect(store.data.part[older.id]).toBeUndefined()
  })

  test("clears orphaned parts when a refresh drops a message", async () => {
    const message = userMessage("message")
    const part = textPart(message.id, { text: "stale" })
    const store = createServerSession(messageClient(response([{ info: message, parts: [part] }]), response()))
    await store.sync("child")
    store.apply({
      type: "message.part.delta",
      properties: { sessionID: "child", messageID: message.id, partID: part.id, field: "text", delta: " delta" },
    })
    await store.sync("child", { force: true })

    expect(store.data.message.child).toEqual([])
    expect(store.data.part[message.id]).toBeUndefined()
    expect(store.data.part_text_accum_delta[part.id]).toBeUndefined()
  })

  test("applies events without a directory store", () => {
    const ctx = setup({})
    ctx.store.apply({ type: "session.created", properties: { sessionID: "root", info: session("root") } })
    ctx.store.apply({ type: "session.status", properties: { sessionID: "root", status: { type: "busy" } } })

    expect(ctx.store.get("root")?.directory).toBe("/repo")
    expect(ctx.store.data.session_working("root")).toBe(true)
    expect(ctx.get).toEqual([])
  })

  test("preserves pinned session content under server-wide cache pressure", () => {
    const ctx = setup({})
    ctx.store.pin("active")
    ctx.store.optimistic.add({
      sessionID: "active",
      message: {
        id: "message",
        sessionID: "active",
        role: "assistant",
        time: { created: 1 },
        parentID: "parent",
        modelID: "model",
        providerID: "provider",
        mode: "build",
        agent: "agent",
        path: { cwd: "/repo", root: "/repo" },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      },
      parts: [],
    })

    for (let index = 0; index < 50; index++) {
      ctx.store.remember(session(`session-${index}`))
      ctx.store.apply({
        type: "session.status",
        properties: { sessionID: `session-${index}`, status: { type: "idle" } },
      })
    }

    expect(ctx.store.data.message.active?.map((message) => message.id)).toEqual(["message"])
    expect(ctx.store.data.session_status["session-0"]).toBeUndefined()
  })

  const archive = (store: ReturnType<typeof createServerSession>, archived = 5) =>
    store.apply({
      type: "session.updated",
      properties: { info: { ...session("child", "root"), time: { created: 1, updated: archived, archived } } },
    })

  test("an open archived session keeps its messages, older pages and status at every update", async () => {
    const page = response([{ info: userMessage("message"), parts: [textPart("message")] }], "older")
    const store = createServerSession(messageClient(page), { retry: retryImmediately })
    store.pin("child")
    await store.sync("child")
    archive(store)
    expect(store.data.message.child?.map((message) => message.id)).toEqual(["message"])
    expect(store.data.part.message?.map((part) => part.id)).toEqual(["part"])
    expect(store.history.more("child")).toBe(true)
    store.apply({ type: "session.status", properties: { sessionID: "child", status: { type: "busy" } } })
    // A rename or an agent step, still archived.
    archive(store)
    archive(store, 6)
    expect(store.data.session_working("child")).toBe(true)
    expect(store.data.message.child?.map((message) => message.id)).toEqual(["message"])
    expect(store.history.more("child")).toBe(true)
    // Closed and idle, it is let go like any other.
    store.apply({ type: "session.status", properties: { sessionID: "child", status: { type: "idle" } } })
    store.unpin("child")
    archive(store, 7)
    expect(store.data.message.child).toBeUndefined()
    expect(store.history.more("child")).toBe(false)
  })

  test("an open permission and question survive archive and unarchive", () => {
    const { store } = setup({})
    store.remember(session("child", "root"))
    const ask = { id: "ask", sessionID: "child" }
    store.apply({ type: "permission.asked", properties: { ...ask, permission: "bash", patterns: [], metadata: {} } })
    store.apply({ type: "question.asked", properties: { ...ask, questions: [] } })
    archive(store)
    store.apply({ type: "session.updated", properties: { info: session("child", "root"), unarchived: true } })
    expect(store.data.permission.child?.map((item) => item.id)).toEqual(["ask"])
    expect(store.data.question.child?.map((item) => item.id)).toEqual(["ask"])
    // Answered, nothing holds it any longer.
    store.apply({ type: "permission.replied", properties: { sessionID: "child", requestID: "ask" } })
    store.apply({ type: "question.replied", properties: { sessionID: "child", requestID: "ask" } })
    archive(store)
    expect(store.data.permission.child).toBeUndefined()
    expect(store.data.question.child).toBeUndefined()
  })

  test("a closed idle session is let go when it is archived", () => {
    const { store } = setup({})
    store.remember(session("child", "root"))
    store.apply({ type: "message.updated", properties: { info: userMessage("message") } })
    store.apply({ type: "session.status", properties: { sessionID: "child", status: { type: "idle" } } })
    archive(store)
    expect(store.data.message.child).toBeUndefined()
    expect(store.data.session_status.child).toBeUndefined()
    expect(store.get("child")?.time.archived).toBe(5)
  })
})

describe("computer screenshots deleted by desktop main (D23)", () => {
  const image = {
    id: "file",
    sessionID: "child",
    messageID: "message",
    type: "file",
    mime: "image/jpeg",
    url: "data:,",
  }
  const shot = (id: string, end: number, tool = "computer") =>
    ({
      id,
      sessionID: "child",
      messageID: "message",
      type: "tool",
      tool,
      callID: `call-${id}`,
      state: {
        status: "completed",
        input: { action: "screenshot" },
        output: "Looked at Numbers",
        title: "Looked at Numbers",
        metadata: { action: "screenshot" },
        time: { start: end - 1, end },
        attachments: [image],
      },
    }) as unknown as Part
  // What the engine stored after the deletion: its media gone and the removal marker set.
  const removed = (part: Part) => {
    const { attachments: _, ...state } = (part as unknown as { state: Record<string, unknown> }).state
    return {
      ...part,
      state: { ...state, metadata: { ...(state.metadata as object), screenshotRemoved: true } },
    } as unknown as Part
  }
  const flush = async () => {
    for (let index = 0; index < 20; index++) await Promise.resolve()
  }
  const toolState = (part: Part | undefined) => (part as unknown as { state: Record<string, unknown> }).state

  test("the cached copy changes at once, keeping the removal marker, and the conversation is read again", async () => {
    const message = userMessage("message")
    const old = shot("part-old", 10)
    const recent = shot("part-new", 1_000)
    const other = shot("part-read", 10, "read")
    const text = textPart(message.id)
    const client = messageClient(
      response([{ info: message, parts: [old, recent, other, text] }]),
      response([{ info: message, parts: [removed(old), recent, other, text] }]),
    )
    const store = createServerSession(client)
    await store.sync("child")

    expect(store.removeComputerScreenshots({ before: 100 })).toEqual(["child"])
    const parts = store.data.part[message.id]!
    expect(toolState(parts.find((part) => part.id === old.id))).toEqual(toolState(removed(old)))
    // A screenshot inside the cutoff's range, another tool's file and plain text keep everything.
    expect(toolState(parts.find((part) => part.id === recent.id))).toEqual(toolState(recent))
    expect(toolState(parts.find((part) => part.id === other.id))).toEqual(toolState(other))
    expect(parts.find((part) => part.id === text.id)).toEqual(text)

    await client.requested(2)
    await flush()
    expect(client.requests).toEqual([
      { sessionID: "child", limit: 2, before: undefined },
      { sessionID: "child", limit: 1, before: undefined },
    ])
    expect(toolState(store.data.part[message.id]!.find((part) => part.id === old.id))).toEqual(toolState(removed(old)))
  })

  test("a deletion outside the cache changes nothing and reads nothing", async () => {
    const message = userMessage("message")
    const client = messageClient(response([{ info: message, parts: [shot("part", 10)] }]))
    const store = createServerSession(client)
    await store.sync("child")
    expect(store.removeComputerScreenshots({ sessionID: "another" })).toEqual([])
    expect(store.removeComputerScreenshots({ before: 5 })).toEqual([])
    await flush()
    expect(client.requests).toHaveLength(1)
    expect(toolState(store.data.part[message.id]![0]).attachments).toHaveLength(1)
  })

  test("a page read before the deletion finished cannot bring its screenshots back", async () => {
    const message = userMessage("message")
    const part = shot("part", 10)
    const pending = deferredResponse()
    const store = createServerSession(messageClient(pending.promise))
    const loading = store.sync("child")
    // Nothing is cached yet, so there is nothing to change or read again now.
    expect(store.removeComputerScreenshots({ all: true })).toEqual([])
    pending.resolve(response([{ info: message, parts: [part] }]))
    await loading
    expect(toolState(store.data.part[message.id]![0])).toEqual(toolState(removed(part)))
  })

  test("the conversation is read again only after a read already under way has finished", async () => {
    const message = userMessage("message")
    const part = shot("part", 10)
    const stale = deferredResponse()
    const client = messageClient(
      response([{ info: message, parts: [part] }]),
      stale.promise,
      response([{ info: message, parts: [removed(part)] }]),
    )
    const store = createServerSession(client)
    await store.sync("child")
    const reading = store.sync("child", { force: true })
    await client.requested(2)

    expect(store.removeComputerScreenshots({ sessionID: "child" })).toEqual(["child"])
    await flush()
    expect(client.requests).toHaveLength(2)
    // The read under way answers with the screenshot it saw before the deletion; the marker survives it.
    stale.resolve(response([{ info: message, parts: [part] }]))
    await reading
    expect(toolState(store.data.part[message.id]![0])).toEqual(toolState(removed(part)))
    await client.requested(3)
    await flush()
    expect(toolState(store.data.part[message.id]![0])).toEqual(toolState(removed(part)))
  })
})
