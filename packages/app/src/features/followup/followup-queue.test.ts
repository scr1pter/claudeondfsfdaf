import { afterEach, describe, expect, mock, test } from "bun:test"
import type { Computer } from "@vectordevai/schema/computer"
import type { VectorClient } from "@vectordevai/sdk/v2/client"
import { Hands } from "@vectordevai/schema/hands"
import type { FollowupDraft } from "@/components/prompt-input/submit"
import { createFakeComputer } from "@/features/computer/fake-platform"
import { ComputerSendGate } from "@/features/computer/send-gate"
import { createServerSession } from "@/context/server-session"
import { ServerScope } from "@/utils/server-scope"
import { isLocalSessionNotFoundError, sessionNotFoundError } from "@/utils/server-errors"
import { stopWaits } from "@/utils/stop-signal"
import { enqueue, lastRunEnded, pause, remove, resume, type FollowupItem, type PauseReason } from "./followup-model"
import type { DrainEnv, FollowupDrain } from "./followup-queue"
import { createFollowupStore, KEEP, memoryBackend, type FollowupLocks, type FollowupStore } from "./followup-store"

let queue: typeof import("./followup-queue")
let sendFollowupDraft: typeof import("@/components/prompt-input/submit").sendFollowupDraft

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  // The router's client build is not what bun test loads; these drainers never navigate.
  mock.module("@solidjs/router", () => ({
    useBeforeLeave: () => undefined,
    useIsRouting: () => () => false,
    useNavigate: () => () => undefined,
    useParams: () => ({}),
    useLocation: () => ({}),
    useSearchParams: () => [{}, () => undefined],
  }))
  queue = await import("./followup-queue")
  sendFollowupDraft = (await import("@/components/prompt-input/submit")).sendFollowupDraft
}

afterEach(() => {
  delete (window as { api?: unknown }).api
})

const SERVER = "http://127.0.0.1:4096"
const SESSION = "ses_1"
// Real work, so outside the queue the desktop's repository file map would apply; a greeting gets none.
const WORK = "add a caption under this picture that names its colors and what the square could represent"

const draft = (text: string, extra: Partial<FollowupDraft> = {}): FollowupDraft => ({
  sessionID: SESSION,
  sessionDirectory: "/repo",
  prompt: [{ type: "text", content: text, start: 0, end: text.length }],
  context: [],
  agent: "build",
  model: { providerID: "anthropic", modelID: "claude-sonnet-4-5" },
  ...extra,
})

/** Exclusive Web Locks shared by every window of the test, with `ifAvailable`. */
function fakeLocks(): FollowupLocks {
  const tails = new Map<string, Promise<void>>()
  const request = async (name: string, ...rest: unknown[]) => {
    const callback = rest[rest.length - 1] as (lock: { name: string } | null) => unknown
    const options = (rest.length > 1 ? rest[0] : {}) as { ifAvailable?: boolean }
    if (options.ifAvailable && tails.has(name)) return callback(null)
    const previous = tails.get(name) ?? Promise.resolve()
    let done = () => {}
    const mine = new Promise<void>((resolve) => (done = resolve))
    const tail = previous.then(() => mine)
    tails.set(name, tail)
    await previous
    try {
      return await callback({ name })
    } finally {
      done()
      if (tails.get(name) === tail) tails.delete(name)
    }
  }
  return { request } as unknown as FollowupLocks
}

const add = (store: FollowupStore, entry: FollowupItem) =>
  store.update(SERVER, entry.sessionID, (current, context) => {
    const result = enqueue(current, entry, context.total)
    return "queue" in result ? result.queue : KEEP
  })

function fakeEnv(overrides: Partial<DrainEnv> = {}): DrainEnv {
  let next = 0
  return {
    ready: () => true,
    sync: async () => {},
    working: () => true,
    gate: () => ({ busy: false, blocked: false, child: false, lastRun: { ended: "ok" } }),
    known: () => true,
    check: async () => true,
    send: async () => true,
    delivered: async () => false,
    passed: () => false,
    notFound: (error, sessionID) => isLocalSessionNotFoundError(error, sessionID),
    failed: () => {},
    paused: () => {},
    messageID: () => `msg_fresh_${++next}`,
    now: () => 1,
    ...overrides,
  }
}

/** A drainer for one window; `held` settles when it holds the server's drain lock. */
function drainer(input: {
  store: FollowupStore
  env: DrainEnv
  locks?: FollowupLocks
  showing?: ReadonlySet<string>
  pause?: number
}) {
  let resolve = () => {}
  const held = new Promise<void>((done) => (resolve = done))
  const drain: FollowupDrain = queue.createFollowupDrain({
    server: SERVER,
    store: input.store,
    locks: input.locks,
    env: input.env,
    showing: () => input.showing ?? new Set(),
    onHolding: (holding) => holding && resolve(),
    pause: input.pause,
  })
  drain.start()
  return { drain, held }
}

/**
 * sendFollowupDraft against a fake engine, as the app's drainer calls it. `received` holds the message IDs the engine
 * took; with `hang` set, a command or shell input is taken and answered only when its run ends, which is never.
 */
function engine(
  options: {
    commands?: { name: string }[]
    fail?: Error
    computer?: Computer.ComputerPlatform
    capabilities?: () => unknown
  } = {},
) {
  const prompts: { messageID?: string; parts: { text?: string; filename?: string; synthetic?: boolean }[] }[] = []
  const commands: { command: string; arguments: string; messageID?: string }[] = []
  const shells: { command: string; messageID?: string }[] = []
  const received = new Set<string>()
  const known = options.commands ?? []
  // `mode`: what the engine answers when it is told the conversation's mode; `asked`: in which order it was told that
  // and what zero data retention allows.
  // `changing`: a mode picked since, until the engine has taken it.
  const state = {
    hang: false,
    mode: true,
    allowed: true,
    told: 0,
    asked: [] as string[],
    changing: undefined as Promise<boolean> | undefined,
  }
  const take = async (messageID: string | undefined) => {
    if (messageID) received.add(messageID)
    if (state.hang) await new Promise(() => {})
    return { data: undefined }
  }
  const client = {
    experimental: {
      capabilities: { get: async () => ({ data: options.capabilities?.() }) },
    },
    session: {
      promptAsync: async (input: (typeof prompts)[number]) => {
        if (options.fail) throw options.fail
        prompts.push(input)
        return take(input.messageID)
      },
      command: async (input: (typeof commands)[number]) => (commands.push(input), take(input.messageID)),
      shell: async (input: (typeof shells)[number]) => (shells.push(input), take(input.messageID)),
    },
  }
  const sync = {
    data: {
      get command() {
        return known
      },
      agent: [{ name: "build" }],
      // The drainer's page never loaded the session's replies.
      message: { [SESSION]: [] },
      part: {},
      config: {},
    },
    session: { get: () => undefined, optimistic: { add: () => undefined, remove: () => undefined } },
  }
  // session_status as the server sync holds it, and every write to it in order.
  const statuses: Record<string, string> = {}
  const writes: string[] = []
  const serverSync = {
    session: {
      data: { session_working: (id: string) => (statuses[id] ?? "idle") !== "idle" },
      set: (key: string, id: string, value: { type: string }) => {
        if (key !== "session_status") return
        statuses[id] = value.type
        writes.push(value.type)
      },
    },
  }
  type SendInput = Parameters<typeof sendFollowupDraft>[0]
  const send = (entry: FollowupDraft, messageID?: string, before?: () => Promise<boolean>) =>
    sendFollowupDraft({
      client: client as unknown as SendInput["client"],
      scope: ServerScope.local,
      computer: options.computer,
      sync: sync as unknown as SendInput["sync"],
      serverSync: serverSync as unknown as SendInput["serverSync"],
      draft: entry,
      messageID,
      optimisticBusy: true,
      before,
    })
  // What the app's drainer sends with: `sendQueued`, which reads the session's status itself.
  const sendQueued = (item: FollowupItem, messageID: string, scope = ServerScope.local, stop?: AbortSignal) =>
    queue.sendQueued({
      client: client as unknown as SendInput["client"],
      scope,
      computer: options.computer,
      sync: sync as unknown as SendInput["sync"],
      serverSync: serverSync as unknown as SendInput["serverSync"],
      item,
      messageID,
      stop,
      t: (key) => key,
      settle: async () => {
        state.told++
        state.asked.push("mode")
        return state.mode
      },
      allowed: async () => {
        state.asked.push("zero data retention")
        return state.allowed
      },
      changing: () => state.changing,
    })
  return { client, prompts, commands, shells, received, known, state, statuses, writes, send, sendQueued }
}

describe("follow-up drainer", () => {
  test("queued Hands work rechecks local and engine readiness before sending, retaining its failed claim for explicit retry", async () => {
    for (const blocked of ["local", "engine"] as const) {
      const local = createFakeComputer({
        prefs: { enabled: true, consentedAt: 1 },
        permissions: {
          rows: [
            { id: "screen", status: "granted", pane: "untrusted:screen" },
            { id: "accessibility", status: "granted", pane: "untrusted:accessibility" },
          ],
          canReset: false,
          adhoc: false,
          helperStart: "ok",
          vectorHoldsGrant: { screen: false, accessibility: false },
        },
      })
      let probes = 0
      const computer: Computer.ComputerPlatform = {
        ...local,
        permissions: () => (probes++, local.permissions()),
      }
      let available = true
      const fake = engine({
        computer,
        capabilities: () => ({ computer: { available, protocol: 1, ...(available ? {} : { reason: "disabled" }) } }),
      })
      const mention = `@${Hands.MENTION}`
      const entry = draft(mention, { prompt: [{ type: "computer", content: mention, start: 0, end: mention.length }] })
      expect(
        await ComputerSendGate.check({
          prompt: entry.prompt,
          computer,
          client: fake.client as unknown as Parameters<typeof ComputerSendGate.check>[0]["client"],
        }),
      ).toBeUndefined()
      expect(probes).toBe(1)

      const locks = fakeLocks()
      const store = createFollowupStore({ backend: memoryBackend(), locks })
      const failures: unknown[] = []
      const { drain, held } = drainer({
        store,
        locks,
        env: fakeEnv({
          send: (item, id) => fake.sendQueued(item, id),
          delivered: async (_item, id) => fake.received.has(id),
          failed: (_item, error) => failures.push(error),
        }),
      })
      try {
        await held
        await add(store, queue.queuedItem(entry, "item_hands"))
        await add(store, queue.queuedItem(draft("after the computer task"), "item_next"))
        if (blocked === "local") await local.setPrefs({ enabled: false })
        else available = false

        expect(await drain.attempt(SESSION)).toBe("failed")
        expect(probes).toBe(2)
        expect(failures).toHaveLength(1)
        expect(failures[0]).toBeInstanceOf(ComputerSendGate.Refusal)
        expect(failures[0]).toMatchObject({
          key: blocked === "local" ? "computer.mention.setupFirst" : "computer.availability.disabled",
        })
        expect(fake.prompts).toEqual([])
        expect(fake.writes).toEqual([])
        const retained = await store.read(SERVER, SESSION)
        expect(retained?.failed).toBe("item_hands")
        expect(retained?.items.map((item) => item.id)).toEqual(["item_hands", "item_next"])
        expect(retained?.items[0]?.prompt).toEqual(entry.prompt)
        expect(retained?.items[0]?.claim?.messageID).toBe("msg_fresh_1")
        expect(await drain.attempt(SESSION)).toBe("held")
        expect(probes).toBe(2)

        await local.setPrefs({ enabled: true })
        available = true
        expect(await drain.send(SESSION, "item_hands")).toBe(true)
        expect(probes).toBe(3)
        expect(fake.prompts).toHaveLength(1)
        expect(fake.prompts[0]?.messageID).toBe("msg_fresh_1")
        expect(fake.writes).toEqual(["busy"])
        expect((await store.read(SERVER, SESSION))?.items.map((item) => item.id)).toEqual(["item_next"])
        expect((await store.read(SERVER, SESSION))?.failed).toBeUndefined()
      } finally {
        drain.dispose()
      }
    }
  })

  test("only the lock holder drains, and the next window takes over when it closes", async () => {
    const backend = memoryBackend()
    const locks = fakeLocks()
    const sent: [string, string][] = []
    const openWindow = (name: string) => {
      const store = createFollowupStore({ backend, locks })
      return {
        store,
        ...drainer({ store, locks, env: fakeEnv({ send: async (entry) => (sent.push([name, entry.id]), true) }) }),
      }
    }
    const one = openWindow("one")
    await one.held
    const two = openWindow("two")
    await add(one.store, queue.queuedItem(draft("first"), "item_1"))
    await add(one.store, queue.queuedItem(draft("second"), "item_2"))

    expect(two.drain.holding()).toBe(false)
    expect(await two.drain.attempt(SESSION)).toBe("held")
    expect(await one.drain.attempt(SESSION)).toBe("sent")
    expect(sent).toEqual([["one", "item_1"]])

    one.drain.dispose()
    await two.held
    expect(one.drain.holding()).toBe(false)
    expect(await one.drain.attempt(SESSION)).toBe("held")
    expect(await two.drain.attempt(SESSION)).toBe("sent")
    expect(sent).toEqual([
      ["one", "item_1"],
      ["two", "item_2"],
    ])
    two.drain.dispose()
  })

  test("an item is sent with its session's page closed", async () => {
    const locks = fakeLocks()
    const store = createFollowupStore({ backend: memoryBackend(), locks })
    const sent: string[] = []
    // No page shows the session: the lock holder sends it anyway.
    const { drain, held } = drainer({
      store,
      locks,
      showing: new Set(),
      env: fakeEnv({ send: async (entry) => (sent.push(entry.id), true) }),
    })
    await held
    await add(store, queue.queuedItem(draft("ship it"), "item_1"))

    expect(await drain.attempt(SESSION)).toBe("sent")
    expect(sent).toEqual(["item_1"])
    expect(await store.read(SERVER, SESSION)).toBeUndefined()
    drain.dispose()
  })

  test("a queued file goes to this computer's engine with its path, and to another server by its name", async () => {
    const fake = engine()
    const sourcePath = "/Users/ana/Clients/Secret/offer.pdf"
    const item = queue.queuedItem(
      draft(WORK, {
        prompt: [
          { type: "text", content: WORK, start: 0, end: WORK.length },
          {
            type: "image",
            id: "img_1",
            filename: "offer.pdf",
            sourcePath,
            mime: "application/pdf",
            dataUrl: "data:application/pdf;base64,AAA",
          },
        ],
      }),
    )
    await fake.sendQueued(item, "msg_here", ServerScope.local)
    await fake.sendQueued(item, "msg_away", "https://build-box.test" as ServerScope)
    const names = fake.prompts.map((prompt) => prompt.parts.flatMap((part) => part.filename ?? []))
    expect(names).toEqual([[sourcePath], ["offer.pdf"]])
  })

  test("a replied item goes out without prepareAgentTask's file map", async () => {
    const prepared: string[] = []
    Object.assign(window, {
      api: {
        prepareAgentTask: async (_root: string, task: string) => (prepared.push(task), { instruction: "File map." }),
      },
    })
    const store = createFollowupStore({ backend: memoryBackend() })
    const fake = engine()
    const { drain } = drainer({
      store,
      showing: new Set([SESSION]),
      env: fakeEnv({ send: (entry, id) => fake.send(entry, id) }),
    })
    const queued = queue.queuedItem(draft(WORK))
    expect(queued.replied).toBe(true)
    await add(store, queued)

    expect(await drain.attempt(SESSION)).toBe("sent")
    expect(prepared).toEqual([])
    expect(fake.prompts).toHaveLength(1)
    expect(fake.prompts[0]?.messageID).toBe("msg_fresh_1")
    expect(fake.prompts[0]?.parts.some((part) => part.text === "File map.")).toBe(false)

    // The same draft sent outside the queue, with no reply loaded, would get the file map.
    await fake.send(draft(WORK))
    expect(prepared).toEqual([WORK])
  })

  test("a queue saved from earlier waits until the engine has said what zero data retention allows", async () => {
    const store = createFollowupStore({ backend: memoryBackend() })
    const fake = engine()
    let known = false
    const { drain } = drainer({
      store,
      showing: new Set([SESSION]),
      env: fakeEnv({ known: () => known, send: (entry, id) => fake.send(entry, id) }),
    })
    await add(store, queue.queuedItem(draft("ship it"), "item_1"))

    expect(await drain.attempt(SESSION)).toBe("waiting")
    expect(fake.prompts).toEqual([])
    // Nothing of it was claimed or paused meanwhile.
    expect(await store.read(SERVER, SESSION)).toEqual({ items: [expect.objectContaining({ id: "item_1" })] })
    expect((await store.read(SERVER, SESSION))?.items[0]?.claim).toBeUndefined()

    known = true
    expect(await drain.attempt(SESSION)).toBe("sent")
    expect(fake.prompts).toHaveLength(1)
  })

  test("Send now and Retry wait for it too, and leave the queue as it was when the engine could not say it", async () => {
    const store = createFollowupStore({ backend: memoryBackend() })
    const fake = engine()
    let answer = Promise.withResolvers<boolean>()
    const { drain } = drainer({
      store,
      showing: new Set([SESSION]),
      env: fakeEnv({ known: () => false, check: () => answer.promise, send: (entry, id) => fake.send(entry, id) }),
    })
    await add(store, queue.queuedItem(draft("ship it"), "item_1"))
    await store.update(SERVER, SESSION, (current) => pause(current, "aborted", 1) ?? KEEP)

    const unsaid = drain.send(SESSION, "item_1")
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(fake.prompts).toEqual([])
    answer.resolve(false)
    expect(await unsaid).toBe(false)
    expect(fake.prompts).toEqual([])
    expect((await store.read(SERVER, SESSION))?.paused).toEqual({ reason: "aborted", at: 1 })

    // Stop pressed while Send now waits takes it back.
    answer = Promise.withResolvers<boolean>()
    const stopped = drain.send(SESSION, "item_1")
    await new Promise((resolve) => setTimeout(resolve, 5))
    await store.update(SERVER, SESSION, (current) => pause(current, "aborted", 2) ?? KEEP)
    answer.resolve(true)
    expect(await stopped).toBe(false)
    expect(fake.prompts).toEqual([])

    answer = Promise.withResolvers<boolean>()
    const said = drain.send(SESSION, "item_1")
    answer.resolve(true)
    expect(await said).toBe(true)
    expect(fake.prompts).toHaveLength(1)
  })

  test("a message that waited for the one before it is asked about once more, and stays where that says no", async () => {
    const store = createFollowupStore({ backend: memoryBackend() })
    const fake = engine()
    const { drain } = drainer({
      store,
      showing: new Set([SESSION]),
      env: fakeEnv({ send: (entry, id) => fake.sendQueued(entry, id) }),
    })
    const first = Promise.withResolvers<boolean>()
    const before = fake.send(draft("first"), undefined, () => first.promise)
    await add(store, queue.queuedItem(draft("ship it"), "item_1"))
    const sending = drain.send(SESSION, "item_1")
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(fake.prompts).toEqual([])
    // Zero data retention is turned on meanwhile.
    fake.state.allowed = false
    first.resolve(true)
    await before
    expect(await sending).toBe(false)
    expect(fake.prompts).toHaveLength(1)
    expect((await store.read(SERVER, SESSION))?.items.map((item) => item.id)).toEqual(["item_1"])

    fake.state.allowed = true
    expect(await drain.send(SESSION, "item_1")).toBe(true)
    expect(fake.prompts).toHaveLength(2)
  })

  test("Stop or an undo while the last question waits keeps the message in the queue, until Resume", async () => {
    const store = createFollowupStore({ backend: memoryBackend() })
    const fake = engine()
    const asked: ((allowed: boolean) => void)[] = []
    const { drain } = drainer({
      store,
      showing: new Set([SESSION]),
      env: fakeEnv({
        send: async (entry, id, _stop, running) =>
          (await new Promise<boolean>((resolve) => asked.push(resolve))) &&
          (await running()) &&
          (await fake.send(entry, id)),
      }),
    })
    await add(store, queue.queuedItem(draft("ship it"), "item_1"))

    const sending = drain.attempt(SESSION)
    await new Promise((resolve) => setTimeout(resolve, 5))
    // Both pause the queue.
    await store.update(SERVER, SESSION, (current) => pause(current, "aborted", 1) ?? KEEP)
    asked[0]!(true)
    expect(await sending).toBe("held")
    expect(fake.prompts).toEqual([])
    expect((await store.read(SERVER, SESSION))?.items).toEqual([
      expect.not.objectContaining({ claim: expect.anything() }),
    ])

    await store.update(SERVER, SESSION, (current) => resume(current) ?? KEEP)
    const resumed = drain.attempt(SESSION)
    await new Promise((resolve) => setTimeout(resolve, 5))
    asked[1]!(true)
    expect(await resumed).toBe("sent")
    expect(fake.prompts).toHaveLength(1)
  })

  for (const [when, busy] of [
    ["its session is loaded", true],
    ["the engine is asked for the last time", true],
    ["the engine is asked for the last time", false],
  ] as const)
    test(`a ${busy ? "steered" : "drained"} message does not go once its session is stopped while ${when}`, async () => {
      const store = createFollowupStore({ backend: memoryBackend() })
      const fake = engine()
      const gate = Promise.withResolvers<void>()
      const reached = Promise.withResolvers<void>()
      const wait = (at: string) => {
        if (at !== when) return Promise.resolve()
        reached.resolve()
        return gate.promise
      }
      if (busy) fake.statuses[SESSION] = "busy"
      const { drain } = drainer({
        store,
        showing: new Set([SESSION]),
        env: fakeEnv({
          sync: () => wait("its session is loaded"),
          send: async (entry, id, stop) => {
            await wait("the engine is asked for the last time")
            return fake.sendQueued(entry, id, ServerScope.local, stop)
          },
        }),
      })
      await add(store, queue.queuedItem(draft("ship it"), "item_1"))
      const sending = busy ? drain.send(SESSION, "item_1") : drain.attempt(SESSION).then((result) => result === "sent")
      await reached.promise
      stopWaits(SESSION)
      const paused = store.update(SERVER, SESSION, (current) => pause(current, "aborted", 2) ?? KEEP)
      gate.resolve()
      await paused
      expect(await sending).toBe(false)
      expect(fake.prompts).toEqual([])
      const left = await store.read(SERVER, SESSION)
      expect(left?.paused).toEqual({ reason: "aborted", at: 2 })
      expect(left?.items.map((item) => [item.id, item.claim])).toEqual([["item_1", undefined]])
      expect(fake.statuses[SESSION] ?? "idle").toBe(busy ? "busy" : "idle")
      // Send now sends it all the same.
      expect(await drain.send(SESSION, "item_1")).toBe(true)
      expect(fake.prompts).toHaveLength(1)
    })

  test("a stop pressed outside the message box holds the queue, and nothing of it goes by itself after", async () => {
    const store = createFollowupStore({ backend: memoryBackend() })
    const fake = engine()
    const mode = Promise.withResolvers<void>()
    const reached = Promise.withResolvers<void>()
    const run = { working: true }
    const { drain } = drainer({
      store,
      showing: new Set([SESSION]),
      env: fakeEnv({
        // The run in progress is the one the stop ends.
        gate: () => ({
          busy: run.working,
          blocked: false,
          child: false,
          lastRun: { id: "msg_run", ended: run.working ? "ok" : "aborted" },
        }),
        send: async (entry, id, stop) => {
          reached.resolve()
          await mode.promise
          return fake.sendQueued(entry, id, ServerScope.local, stop)
        },
      }),
    })
    await add(store, queue.queuedItem(draft("first"), "item_1"))
    await add(store, queue.queuedItem(draft("second"), "item_2"))
    const sending = drain.send(SESSION, "item_1")
    await reached.promise
    stopWaits(SESSION)
    run.working = false
    mode.resolve()
    expect(await sending).toBe(false)
    expect(await drain.attempt(SESSION)).toBe("held")
    expect(fake.prompts).toEqual([])
    const left = await store.read(SERVER, SESSION)
    expect(left?.paused?.reason).toBe("aborted")
    expect(left?.items.map((item) => item.id)).toEqual(["item_1", "item_2"])
    drain.dispose()
  })

  test("Send now accepts no ending of the run it joins: a spend stop still holds what waits behind it", async () => {
    const store = createFollowupStore({ backend: memoryBackend() })
    const fake = engine()
    const run = { working: true }
    const { drain } = drainer({
      store,
      showing: new Set([SESSION]),
      env: fakeEnv({
        gate: () => ({
          busy: run.working,
          blocked: false,
          child: false,
          lastRun: { id: "msg_run", ended: run.working ? "ok" : "budget" },
        }),
        send: (entry, id) => fake.sendQueued(entry, id),
      }),
    })
    await add(store, queue.queuedItem(draft("first"), "item_1"))
    await add(store, queue.queuedItem(draft("second"), "item_2"))
    expect(await drain.send(SESSION, "item_1")).toBe(true)
    run.working = false
    expect(await drain.attempt(SESSION)).toBe("held")
    expect(fake.prompts).toHaveLength(1)
    expect((await store.read(SERVER, SESSION))?.paused?.reason).toBe("budget")
    // Once that ending is seen, Send now accepts it.
    expect(await drain.send(SESSION, "item_2")).toBe(true)
    drain.dispose()
  })

  test("a message taken out of the queue in another window while it waits does not go", async () => {
    const store = createFollowupStore({ backend: memoryBackend() })
    const fake = engine()
    const asked = Promise.withResolvers<boolean>()
    const reached = Promise.withResolvers<void>()
    const { drain } = drainer({
      store,
      showing: new Set([SESSION]),
      env: fakeEnv({
        send: async (entry, id, _stop, running) => {
          reached.resolve()
          return (await asked.promise) && (await running()) && (await fake.send(entry, id))
        },
      }),
    })
    await add(store, queue.queuedItem(draft("first"), "item_1"))
    await add(store, queue.queuedItem(draft("second"), "item_2"))
    const sending = drain.attempt(SESSION)
    await reached.promise
    await store.update(SERVER, SESSION, (current) => remove(current, "item_1"))
    asked.resolve(true)
    expect(await sending).toBe("held")
    expect(fake.prompts).toEqual([])
    expect((await store.read(SERVER, SESSION))?.items.map((item) => item.id)).toEqual(["item_2"])
    drain.dispose()
  })

  test("a message waits for what runs and asks in its folder; only one that may be a command waits for their names", () => {
    const needs = ["status", "permission", "question", "agent", "config"] as const
    expect(queue.folderNeeds(queue.queuedItem(draft("fix the header")))).toEqual([...needs])
    expect(queue.folderNeeds(queue.queuedItem(draft("/review the diff")))).toEqual([...needs, "command"])
    expect(queue.folderNeeds(queue.queuedItem(draft("/usr/bin/env", { shell: true })))).toEqual([...needs])
  })

  test("a queued /review waits for the commands to load and is sent as a command", async () => {
    const store = createFollowupStore({ backend: memoryBackend() })
    const fake = engine()
    let loaded = false
    const { drain } = drainer({
      store,
      showing: new Set([SESSION]),
      env: fakeEnv({ ready: () => loaded, send: (entry, id) => fake.send(entry, id) }),
    })
    await add(store, queue.queuedItem(draft("/review the diff")))

    expect(await drain.attempt(SESSION)).toBe("waiting")
    expect(fake.prompts).toEqual([])
    expect(fake.commands).toEqual([])

    fake.known.push({ name: "review" })
    loaded = true
    expect(await drain.attempt(SESSION)).toBe("sent")
    expect(fake.commands).toEqual([expect.objectContaining({ command: "review", arguments: "the diff" })])
    expect(fake.prompts).toEqual([])
  })

  test("a queued /review or shell command goes out under its claim's ID; after a reload, one the engine took is dropped, not run again", async () => {
    for (const entry of [draft("/review the diff"), draft("git push origin main", { shell: true })]) {
      const backend = memoryBackend()
      const fake = engine({ commands: [{ name: "review" }] })
      const sent = entry.shell ? fake.shells : fake.commands
      const env = fakeEnv({
        send: (item, id) => fake.send(item, id),
        delivered: async (_item, id) => fake.received.has(id),
      })
      const first = drainer({ store: createFollowupStore({ backend }), showing: new Set([SESSION]), env })
      await add(createFollowupStore({ backend }), queue.queuedItem(entry, "item_1"))

      // The engine takes it and answers only when the command's run ends, so the claim stays while it runs.
      fake.state.hang = true
      void first.drain.attempt(SESSION)
      await new Promise((resolve) => setTimeout(resolve, 5))
      expect(sent).toHaveLength(1)
      expect(sent[0]?.messageID).toBe("msg_fresh_1")
      const store = createFollowupStore({ backend })
      expect((await store.read(SERVER, SESSION))?.items[0]?.claim?.messageID).toBe("msg_fresh_1")

      // The window reloads while it runs. The next drainer finds the message the claim names and sends nothing.
      first.drain.dispose()
      fake.state.hang = false
      const second = drainer({ store, showing: new Set([SESSION]), env })
      expect(await second.drain.attempt(SESSION)).toBe("delivered")
      expect(sent).toHaveLength(1)
      expect(await store.read(SERVER, SESSION)).toBeUndefined()
      second.drain.dispose()
    }
  })

  test("a message put back after a Stop goes out as a new one, not as the one that was stopped", async () => {
    const claimed = { ...draft("first"), id: "item_1", claim: { messageID: "msg_stopped", claimedAt: 1 } }
    expect(queue.queuedItem(claimed, "item_2").claim).toBeUndefined()
  })

  test("Send now on a working session steers: its failure leaves the session busy, while one from idle shows it idle again", async () => {
    const fake = engine({ fail: new Error("The engine refused the message") })
    fake.statuses[SESSION] = "busy"
    const store = createFollowupStore({ backend: memoryBackend() })
    const env = fakeEnv({
      gate: () => ({
        busy: fake.statuses[SESSION] !== "idle",
        blocked: false,
        child: false,
        lastRun: { ended: "ok" },
      }),
      send: (item, id) => fake.sendQueued(item, id),
    })
    const { drain } = drainer({ store, showing: new Set([SESSION]), env })
    await add(store, queue.queuedItem(draft("also update the changelog"), "item_1"))
    expect(await drain.attempt(SESSION)).toBe("held")

    // The run goes on, so nothing marks the session idle (or busy), and Stop stays on the composer.
    expect(await drain.send(SESSION, "item_1")).toBe(false)
    expect(fake.writes).toEqual([])
    expect(fake.statuses[SESSION]).toBe("busy")
    expect((await store.read(SERVER, SESSION))?.failed).toBe("item_1")

    // Retry once the run has ended: the session reads busy until the engine answers, and idle after the failure.
    fake.statuses[SESSION] = "idle"
    expect(await drain.send(SESSION, "item_1")).toBe(false)
    expect(fake.writes).toEqual(["busy", "idle"])
    drain.dispose()
  })

  test("a queued message goes out only once the engine has the mode the message box shows; until then it is kept", async () => {
    const store = createFollowupStore({ backend: memoryBackend() })
    const fake = engine()
    const failures: unknown[] = []
    const { drain } = drainer({
      store,
      showing: new Set([SESSION]),
      env: fakeEnv({
        send: (item, id) => fake.sendQueued(item, id),
        failed: (_item, error) => failures.push(error),
      }),
    })
    await add(store, queue.queuedItem(draft("run the migration"), "item_1"))
    fake.state.mode = false
    expect(await drain.attempt(SESSION)).toBe("failed")
    expect(fake.state.told).toBe(1)
    expect(fake.prompts).toEqual([])
    expect(fake.writes).toEqual([])
    expect(failures).toEqual([new Error("toast.permissions.mode.failed.title")])
    expect((await store.read(SERVER, SESSION))?.failed).toBe("item_1")
    // It waits for the person, and does not ask the engine again by itself.
    expect(await drain.attempt(SESSION)).toBe("held")
    expect(fake.state.told).toBe(1)

    fake.state.mode = true
    expect(await drain.send(SESSION, "item_1")).toBe(true)
    expect(fake.state.told).toBe(2)
    expect(fake.state.asked).toEqual(["mode", "mode", "zero data retention"])
    expect(fake.prompts).toHaveLength(1)
    drain.dispose()
  })

  test("a stop while the engine is told the mode holds the queue and calls nothing failed", async () => {
    const store = createFollowupStore({ backend: memoryBackend() })
    const fake = engine()
    const failures: unknown[] = []
    const { drain } = drainer({
      store,
      showing: new Set([SESSION]),
      env: fakeEnv({
        // Stop is pressed then, and the mode is not taken because of it.
        send: (item, id, stop) => {
          fake.state.mode = false
          const sending = fake.sendQueued(item, id, ServerScope.local, stop)
          stopWaits(SESSION)
          return sending
        },
        failed: (_item, error) => failures.push(error),
      }),
    })
    await add(store, queue.queuedItem(draft("run the migration"), "item_1"))
    expect(await drain.attempt(SESSION)).toBe("held")
    expect(failures).toEqual([])
    const left = await store.read(SERVER, SESSION)
    expect(left?.failed).toBeUndefined()
    expect(left?.items[0]?.claim).toBeUndefined()
    expect(left?.paused?.reason).toBe("aborted")
    expect(fake.prompts).toEqual([])
    drain.dispose()
  })

  test("a queued message that goes by itself waits for the mode the person has just picked", async () => {
    const store = createFollowupStore({ backend: memoryBackend() })
    const fake = engine()
    const { drain } = drainer({
      store,
      showing: new Set([SESSION]),
      env: fakeEnv({ send: (item, id) => fake.sendQueued(item, id) }),
    })
    await add(store, queue.queuedItem(draft("run the migration"), "item_1"))
    const picked = Promise.withResolvers<boolean>()
    fake.state.changing = picked.promise
    const going = drain.attempt(SESSION)
    for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fake.state.asked).toEqual(["mode", "zero data retention"])
    expect(fake.prompts).toEqual([])
    fake.state.changing = undefined
    picked.resolve(true)
    expect(await going).toBe("sent")
    expect(fake.state.asked).toEqual(["mode", "zero data retention", "zero data retention"])
    expect(fake.prompts).toHaveLength(1)
    drain.dispose()
  })

  test("a session that no longer exists drops its queue", async () => {
    const store = createFollowupStore({ backend: memoryBackend() })
    const sent: string[] = []
    let gone: "sync" | "send" = "sync"
    const { drain } = drainer({
      store,
      showing: new Set([SESSION]),
      env: fakeEnv({
        sync: async (sessionID) => {
          if (gone === "sync") throw sessionNotFoundError(sessionID)
        },
        send: async (entry) => {
          sent.push(entry.id)
          throw sessionNotFoundError(entry.sessionID)
        },
      }),
    })
    await add(store, queue.queuedItem(draft("one")))
    await add(store, queue.queuedItem(draft("two")))
    expect(await drain.attempt(SESSION)).toBe("dropped")
    expect(await store.read(SERVER, SESSION)).toBeUndefined()
    expect(sent).toEqual([])

    // The engine says so only when the send arrives: the whole queue goes too.
    gone = "send"
    await add(store, queue.queuedItem(draft("three"), "item_3"))
    await add(store, queue.queuedItem(draft("four"), "item_4"))
    expect(await drain.attempt(SESSION)).toBe("dropped")
    expect(sent).toEqual(["item_3"])
    expect(await store.read(SERVER, SESSION)).toBeUndefined()
  })

  test("an error marks the item failed and nothing retries it on its own", async () => {
    const store = createFollowupStore({ backend: memoryBackend() })
    const failures: string[] = []
    let sends = 0
    let release = () => {}
    const slow = new Promise<void>((resolve) => (release = resolve))
    const env = fakeEnv({
      send: async () => {
        sends++
        await slow
        throw new Error("engine said no")
      },
      failed: (_entry, error) => failures.push((error as Error).message),
    })
    const { drain } = drainer({ store, showing: new Set([SESSION]), env })
    await add(store, queue.queuedItem(draft("one"), "item_1"))
    await add(store, queue.queuedItem(draft("two"), "item_2"))

    // A wake while the send is out runs the drainer once more afterwards, which then holds.
    const first = drain.attempt(SESSION)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(await drain.attempt(SESSION)).toBe("busy")
    release()
    expect(await first).toBe("failed")
    await new Promise((resolve) => setTimeout(resolve, 5))

    const stored = await store.read(SERVER, SESSION)
    expect(stored?.failed).toBe("item_1")
    expect(stored?.items.map((entry) => entry.id)).toEqual(["item_1", "item_2"])
    expect(stored?.items[0]?.claim?.messageID).toBe("msg_fresh_1")
    for (let round = 0; round < 3; round++) expect(await drain.attempt(SESSION)).toBe("held")
    expect(sends).toBe(1)
    expect(failures).toEqual(["engine said no"])

    // Retry: the engine never got it, so it goes again under the ID it was claimed with.
    const retried: string[] = []
    env.send = async (_entry, messageID) => (retried.push(messageID), true)
    expect(await drain.send(SESSION, "item_1")).toBe(true)
    expect(retried).toEqual(["msg_fresh_1"])
    expect((await store.read(SERVER, SESSION))?.failed).toBeUndefined()
  })

  test("Retry gives a message the engine never got a new ID once the conversation has gone on past it", async () => {
    const store = createFollowupStore({ backend: memoryBackend() })
    const tried: string[] = []
    // The engine refuses for good what sorts before its last answer.
    const env = fakeEnv({
      passed: (_session, messageID) => messageID === "msg_fresh_1",
      send: async (_entry, messageID) => {
        tried.push(messageID)
        if (messageID === "msg_fresh_1") throw new Error("the conversation went on")
        return true
      },
    })
    const { drain } = drainer({ store, showing: new Set([SESSION]), env })
    await add(store, queue.queuedItem(draft("one"), "item_1"))
    await add(store, queue.queuedItem(draft("two"), "item_2"))
    expect(await drain.attempt(SESSION)).toBe("failed")

    expect(await drain.send(SESSION, "item_1")).toBe(true)
    expect(tried.slice(0, 2)).toEqual(["msg_fresh_1", "msg_fresh_2"])
    expect((await store.read(SERVER, SESSION))?.failed).toBeUndefined()
    expect((await store.read(SERVER, SESSION))?.items.some((entry) => entry.id === "item_1")).not.toBe(true)
  })

  test("a run that ended badly pauses the queue once; Resume lets it send", async () => {
    const store = createFollowupStore({ backend: memoryBackend() })
    const pauses: [PauseReason, string | undefined][] = []
    const sent: string[] = []
    const env = fakeEnv({
      gate: () => ({ busy: false, blocked: false, child: false, lastRun: { id: "msg_run", ended: "budget" } }),
      send: async (entry) => (sent.push(entry.id), true),
      paused: (_session, reason, lastRunID) => pauses.push([reason, lastRunID]),
    })
    const { drain } = drainer({ store, showing: new Set([SESSION]), env })
    await add(store, queue.queuedItem(draft("after the stop"), "item_1"))

    expect(await drain.attempt(SESSION)).toBe("held")
    expect(await drain.attempt(SESSION)).toBe("held")
    expect(pauses).toEqual([["budget", "msg_run"]])
    expect((await store.read(SERVER, SESSION))?.paused?.reason).toBe("budget")
    expect(sent).toEqual([])

    await store.update(SERVER, SESSION, (current) => resume(current, "msg_run") ?? KEEP)
    expect(await drain.attempt(SESSION)).toBe("sent")
    expect(sent).toEqual(["item_1"])
  })
})

describe("the queue of a conversation nobody has open, after the connection came back", () => {
  /** The app's own session store, on an engine whose conversation a run is working in. */
  const conversation = () => {
    const engine = { error: undefined as { name: string } | undefined, broken: 0, reads: 0 }
    const connection = { count: 0 }
    const session = createServerSession({
      session: {
        get: async () => ({ data: { id: SESSION, directory: "/repo", time: { created: 1, updated: 1 } } }),
        messages: async () => {
          engine.reads++
          if (engine.broken-- > 0) throw new Error("Internal Server Error")
          return {
            data: [
              { info: { id: "msg_1", sessionID: SESSION, role: "user", time: { created: 1 } }, parts: [] },
              {
                info: {
                  id: "msg_2",
                  sessionID: SESSION,
                  role: "assistant",
                  parentID: "msg_1",
                  time: { created: 2, completed: 3 },
                  error: engine.error,
                },
                parts: [],
              },
            ],
            response: new Response(),
          }
        },
      },
    } as unknown as VectorClient)
    const sent: string[] = []
    const paused: PauseReason[] = []
    const env = fakeEnv({
      sync: queue.readsOf({ reconnects: () => connection.count, sync: session.sync }),
      gate: () => ({
        busy: false,
        blocked: false,
        child: false,
        lastRun: lastRunEnded(session.data.message[SESSION]),
      }),
      send: async (item) => !!sent.push(item.id),
      paused: (_, reason) => paused.push(reason),
    })
    return { engine, connection, session, sent, paused, env }
  }

  test.each([
    ["a spend stop", "BudgetStopError", "budget"],
    ["an abort", "MessageAbortedError", "aborted"],
    ["an error", "UnknownError", "error"],
  ] as const)("pauses when the run ended in %s that no event told of", async (_, name, reason) => {
    const from = conversation()
    await from.session.sync(SESSION)
    const store = createFollowupStore({ backend: memoryBackend() })
    const { drain } = drainer({ store, showing: new Set([SESSION]), env: from.env })
    await add(store, queue.queuedItem(draft("first"), "item_1"))
    from.engine.error = { name }
    from.connection.count = 1
    expect(await drain.attempt(SESSION)).toBe("held")
    expect(from.sent).toEqual([])
    expect(from.paused).toEqual([reason])
    drain.dispose()
  })

  test("reads the conversation anew once per connection, and again when the connection was lost during the read", async () => {
    const from = conversation()
    await from.env.sync(SESSION)
    await from.env.sync(SESSION)
    expect(from.engine.reads).toBe(1)
    from.connection.count = 1
    const reading = from.env.sync(SESSION)
    from.connection.count = 2
    await reading
    expect(from.engine.reads).toBe(3)
    await from.env.sync(SESSION)
    expect(from.engine.reads).toBe(3)
  })

  test("does not take a read that was asked for before the connection was lost for a new one", async () => {
    const from = conversation()
    const early = from.session.sync(SESSION)
    from.engine.error = { name: "BudgetStopError" }
    from.connection.count = 1
    await from.env.sync(SESSION)
    await early
    expect(from.engine.reads).toBe(2)
  })

  test("waits when the conversation cannot be read, and tries again by itself", async () => {
    const from = conversation()
    await from.session.sync(SESSION)
    const store = createFollowupStore({ backend: memoryBackend() })
    const { drain } = drainer({ store, showing: new Set([SESSION]), env: from.env, pause: 5 })
    await add(store, queue.queuedItem(draft("first"), "item_1"))
    from.engine.broken = 2
    from.engine.error = { name: "BudgetStopError" }
    from.connection.count = 1
    expect(await drain.attempt(SESSION)).toBe("waiting")
    expect(from.paused).toEqual([])
    const deadline = Date.now() + 2_000
    while (from.paused.length === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5))
    expect(from.paused).toEqual(["budget"])
    expect(from.sent).toEqual([])
    drain.dispose()
  })
})
