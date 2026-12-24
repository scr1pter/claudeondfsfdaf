import { afterEach, beforeAll, beforeEach, describe, expect, jest, mock, test } from "bun:test"
import { PermissionMode } from "@vectordevai/schema/permission-mode"
import type { PermissionConfig, PermissionRequest, Session, VectorClient } from "@vectordevai/sdk/v2/client"
import { directoryAcceptKey } from "./permission-auto-respond"

// The provider itself, over a small engine that keeps the modes as the real one does. Bun resolves Solid's server build,
// whose stores and memos do not react, so the browser build is named.
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)
const browserStore = "solid-js/store/dist/store.js"
const store: typeof import("solid-js/store") = await import(browserStore)
mock.module("solid-js/store", () => store)

const DIRECTORY = "/repo"
const CHAT = "ses_chat"

type Context = ReturnType<typeof import("./permission").usePermission>
const mounted: { init?: () => Context } = {}
const toasts: { title?: string; description?: string }[] = []

const engine = {
  sessions: {} as Record<string, Session>,
  waiting: [] as PermissionRequest[],
  /** Each mode the engine was told, and by which key. */
  told: [] as { sessionID: string; directory?: string; mode: string; key: string }[],
  answered: [] as string[],
  capabilities: { permissionMode: true } as { permissionMode: boolean } | undefined,
  read: true,
  gate: undefined as Promise<void> | undefined,
  /** Answers that do not reach the engine. */
  lost: 0,
}
const [config, setConfig] = solid.createSignal<{ permission?: PermissionConfig } | undefined>({})
const [info, setInfo] = store.createStore<Record<string, Session | undefined>>({})
/** The questions this window holds, by session. */
const [held, setHeld] = store.createStore<Record<string, PermissionRequest[]>>({})
/** The conversations and helpers something works in. */
const [status, setStatus] = store.createStore<Record<string, { type: "busy" | "idle" }>>({})
const listeners = new Set<(event: unknown) => void>()

const client = {
  permission: {
    list: async () => ({ data: engine.waiting }),
    respond: async (input: { permissionID: string }) => {
      if (engine.lost-- > 0) throw new Error("the line dropped")
      engine.answered.push(input.permissionID)
    },
  },
  session: {
    mode: async (input: { sessionID: string; directory?: string; mode: PermissionMode.Mode; key: string }) => {
      await engine.gate
      engine.told.push(input)
      const session = engine.sessions[input.sessionID]!
      const mark = PermissionMode.read(session)
      if (mark?.mode === "manual" && input.mode === "full" && mark.by !== input.key)
        return { data: undefined, error: { message: "refused" }, response: { status: 403 } }
      const next = marked(session.id, input.mode, input.key, session.parentID)
      engine.sessions[session.id] = next
      return { data: next, response: { status: 200 } }
    },
  },
}

const marked = (id: string, mode?: PermissionMode.Mode, by = "", parentID?: string) =>
  ({
    id,
    parentID,
    directory: DIRECTORY,
    metadata: mode ? { [PermissionMode.KEY]: { mode, by } } : undefined,
  }) as unknown as Session
const seed = (...sessions: Session[]) =>
  sessions.forEach((session) => {
    engine.sessions[session.id] = session
    setInfo(session.id, session)
  })
const request = (id: string, sessionID = CHAT) =>
  ({ id, sessionID, permission: "bash", patterns: ["git status"], always: [], metadata: {} }) as PermissionRequest

beforeAll(async () => {
  mock.module("@vectordevai/ui/context", () => ({
    createSimpleContext: (input: { name: string; init: (props: object) => Context }) => {
      if (input.name === "Permission") mounted.init = () => input.init({})
      return { use: () => undefined, useOptional: () => undefined, provider: () => undefined }
    },
  }))
  mock.module("@solidjs/router", () => ({ useParams: () => ({}) }))
  mock.module("./platform", () => ({ usePlatform: () => ({ platform: "web" }) }))
  mock.module("@/signature/flag", () => ({ useSignature: () => () => true }))
  mock.module("./language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/signature/flag", () => ({ useSignature: () => () => true }))
  mock.module("@/utils/toast", () => ({ showToast: (toast: { title?: string }) => void toasts.push(toast) }))
  mock.module("@/context/server-sdk", () => ({
    useServerSDK: () => () => ({
      scope: "local",
      client,
      event: {
        listen: (listener: (event: unknown) => void) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      },
    }),
  }))
  mock.module("./server-sync", () => ({
    useServerSync: () => () => ({
      child: () => [{ session: [], config: {} }],
      globalConfig: config,
      capabilities: () => engine.capabilities ?? { permissionMode: false },
      capabilitiesState: () => (engine.read ? "answered" : "reading"),
      capabilitiesUnreached: () => false,
      rereadCapabilities: async () => ({ data: engine.capabilities }),
      session: {
        data: { permission: held, session_status: status },
        peek: (id: string) => info[id],
        resolve: async (id: string) => {
          const session = engine.sessions[id]
          if (!session) throw new Error("not found")
          setInfo(id, session)
          return session
        },
        remember: (session: Session) => setInfo(session.id, store.reconcile(session)),
      },
    }),
  }))
  await import("./permission")
})

const disposers: (() => void)[] = []
const mount = () =>
  solid.createRoot((dispose) => {
    disposers.push(dispose)
    return mounted.init!()
  })
const target = client as unknown as VectorClient
const ask = (item: PermissionRequest) => {
  listeners.forEach((listener) =>
    listener({ name: DIRECTORY, details: { type: "permission.asked", properties: item } }),
  )
  return Bun.sleep(5)
}

/** Lets everything that is not waiting for a timer happen. */
const flush = async () => {
  for (const _ of Array.from({ length: 50 })) await Promise.resolve()
}

const remembered = (autoAccept: Record<string, boolean>) =>
  localStorage.setItem("vector.global.dat:permission", JSON.stringify({ autoAccept }))

beforeEach(() => {
  remembered({})
  toasts.length = 0
  engine.sessions = {}
  engine.waiting = []
  engine.told = []
  engine.answered = []
  engine.capabilities = { permissionMode: true }
  engine.read = true
  engine.gate = undefined
  engine.lost = 0
  setStatus(store.reconcile({}))
  setConfig({})
  setInfo(store.reconcile({}))
  setHeld(store.reconcile({}))
})
afterEach(() => disposers.splice(0).forEach((dispose) => dispose()))

describe("the mode of the message box", () => {
  test("is told with the first message, then with every change, and by one key", async () => {
    seed(marked(CHAT))
    const permission = mount()
    // A choice before the first message is this window's own: nobody has sent into the conversation here.
    expect(await permission.toggleAutoAccept(CHAT, DIRECTORY)).toBe(true)
    expect(await permission.disableAutoAccept(CHAT, DIRECTORY)).toBe(true)
    expect(engine.told).toEqual([])

    expect(await permission.settle(CHAT, DIRECTORY, target)).toBe(true)
    expect(await permission.settle(CHAT, DIRECTORY, target)).toBe(true)
    expect(await permission.enableAutoAccept(CHAT, DIRECTORY)).toBe(true)
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(true)
    expect(await permission.settle(CHAT, DIRECTORY, target)).toBe(true)
    // Before every message, whatever this window believes the engine holds.
    expect(engine.told.map((item) => [item.sessionID, item.directory, item.mode])).toEqual([
      [CHAT, DIRECTORY, "manual"],
      [CHAT, DIRECTORY, "manual"],
      [CHAT, DIRECTORY, "full"],
      [CHAT, DIRECTORY, "full"],
    ])
    expect(new Set(engine.told.map((item) => item.key)).size).toBe(1)
  })

  test("what the engine holds wins over this window's older setting, for helpers too", async () => {
    seed(marked(CHAT, "manual", "someone"), marked("ses_helper", undefined, "", CHAT), marked("ses_full", "full"))
    remembered({ [directoryAcceptKey(DIRECTORY)]: true })
    const permission = mount()
    expect(permission.isAutoAcceptingDirectory(DIRECTORY)).toBe(true)
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
    expect(permission.isAutoAccepting("ses_full", DIRECTORY)).toBe(true)
    await ask(request("per_chat"))
    await ask(request("per_helper", "ses_helper"))
    await ask(request("per_full", "ses_full"))
    expect(engine.answered).toEqual(["per_full"])
  })

  test("a helper of a conversation this window has not read waits for that conversation's mode", async () => {
    engine.sessions = { [CHAT]: marked(CHAT, "manual"), ses_helper: marked("ses_helper", undefined, "", CHAT) }
    remembered({ [directoryAcceptKey(DIRECTORY)]: true })
    const permission = mount()
    await ask(request("per_helper", "ses_helper"))
    // One whose conversation cannot be read is left to the person as well.
    await ask(request("per_gone", "ses_gone"))
    expect(engine.answered).toEqual([])
    expect(permission.autoResponds(request("per_helper", "ses_helper"), DIRECTORY)).toBe(false)
    expect(permission.autoResponds(request("per_gone", "ses_gone"), DIRECTORY)).toBe(false)
  })

  test("Full access answers what waits, once the engine has taken it; Manual counts at once", async () => {
    seed(marked(CHAT))
    const permission = mount()
    await permission.settle(CHAT, DIRECTORY, target)
    engine.waiting = [request("per_waits")]
    const gate = Promise.withResolvers<void>()
    engine.gate = gate.promise
    const full = permission.enableAutoAccept(CHAT, DIRECTORY)
    // The box shows the choice; the question still waits.
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(true)
    await ask(request("per_early"))
    expect(engine.answered).toEqual([])
    gate.resolve()
    expect(await full).toBe(true)
    await Bun.sleep(5)
    expect(engine.answered).toEqual(["per_waits"])

    const back = Promise.withResolvers<void>()
    engine.gate = back.promise
    const manual = permission.disableAutoAccept(CHAT, DIRECTORY)
    await ask(request("per_after"))
    back.resolve()
    expect(await manual).toBe(true)
    expect(engine.answered).toEqual(["per_waits"])
  })

  test("the box says Manual once the engine asks, not before", async () => {
    seed(marked(CHAT, "full"))
    const permission = mount()
    const gate = Promise.withResolvers<void>()
    engine.gate = gate.promise
    const manual = permission.disableAutoAccept(CHAT, DIRECTORY)
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(true)
    expect(permission.wantsAutoAccept(CHAT, DIRECTORY)).toBe(false)
    // A message sent meanwhile goes out in Manual, and Full access chosen meanwhile is the last word.
    const sent = permission.settle(CHAT, DIRECTORY, target)
    gate.resolve()
    expect(await manual).toBe(true)
    expect(await sent).toBe(true)
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
    expect(engine.told.map((item) => item.mode)).toEqual(["manual", "manual"])
    await permission.enableAutoAccept(CHAT, DIRECTORY)
    void permission.disableAutoAccept(CHAT, DIRECTORY)
    await permission.enableAutoAccept(CHAT, DIRECTORY)
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(true)
    expect(PermissionMode.read(engine.sessions[CHAT])?.mode).toBe("full")
  })

  test("work somebody else started runs without questions: the box says so, and Manual is told at once", async () => {
    seed(marked(CHAT), marked("ses_helper", undefined, "", CHAT))
    const permission = mount()
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
    for (const id of [CHAT, "ses_helper"]) {
      setStatus({ [CHAT]: { type: "idle" }, ses_helper: { type: "idle" }, [id]: { type: "busy" } })
      expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(true)
    }
    // An engine that knows no modes asks where its rules say so.
    engine.capabilities = { permissionMode: false }
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
    engine.capabilities = { permissionMode: true }
    expect(await permission.toggleAutoAccept(CHAT, DIRECTORY)).toBe(true)
    expect(engine.told.map((item) => item.mode)).toEqual(["manual"])
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
  })

  test("the providers of one window give one answer, and a choice in one counts in all", async () => {
    seed(marked(CHAT, "full"))
    const page = mount()
    const layout = mount()
    setHeld({ [CHAT]: [request("per_reload")] })
    await Bun.sleep(5)
    await ask(request("per_live"))
    expect(engine.answered).toEqual(["per_reload", "per_live"])
    const gate = Promise.withResolvers<void>()
    engine.gate = gate.promise
    const manual = page.disableAutoAccept(CHAT, DIRECTORY)
    expect(layout.wantsAutoAccept(CHAT, DIRECTORY)).toBe(false)
    await ask(request("per_after"))
    gate.resolve()
    await manual
    expect(engine.answered).toEqual(["per_reload", "per_live"])
  })

  test("an answer that does not arrive is given again, then left to the person", async () => {
    seed(marked(CHAT, "full"))
    const permission = mount()
    jest.useFakeTimers()
    const passes = async (ms: number) => {
      await flush()
      jest.advanceTimersByTime(ms)
      await flush()
    }
    engine.lost = 1
    setHeld({ [CHAT]: [request("per_dropped")] })
    await passes(1_000)
    expect(engine.answered).toEqual(["per_dropped"])

    engine.lost = 100
    setHeld({ [CHAT]: [request("per_never")] })
    for (const ms of [1_000, 3_000, 10_000]) {
      expect(permission.autoResponds(request("per_never"), DIRECTORY)).toBe(true)
      await passes(ms)
    }
    jest.useRealTimers()
    expect(permission.autoResponds(request("per_never"), DIRECTORY)).toBe(false)
    expect(engine.answered).toEqual(["per_dropped"])
  })

  test("Full access answers a question from before a reload, for a helper too, and Manual leaves it to the person", async () => {
    seed(marked(CHAT, "full"), marked("ses_helper", undefined, "", CHAT), marked("ses_manual", "manual"))
    const permission = mount()
    setHeld({
      [CHAT]: [request("per_before")],
      ses_helper: [request("per_helper", "ses_helper")],
      ses_manual: [request("per_manual", "ses_manual")],
    })
    await Bun.sleep(5)
    expect(engine.answered).toEqual(["per_before", "per_helper"])
    expect(permission.autoResponds(request("per_manual", "ses_manual"), DIRECTORY)).toBe(false)
    // Heard as it is asked and held in the store as well: one answer.
    setHeld("ses_helper", [request("per_live", "ses_helper")])
    await ask(request("per_live", "ses_helper"))
    expect(engine.answered).toEqual(["per_before", "per_helper", "per_live"])
  })

  test("the last of two quick choices stays", async () => {
    seed(marked(CHAT))
    const permission = mount()
    await permission.settle(CHAT, DIRECTORY, target)
    const full = permission.toggleAutoAccept(CHAT, DIRECTORY)
    const manual = permission.toggleAutoAccept(CHAT, DIRECTORY)
    await Promise.all([full, manual])
    expect(engine.told.map((item) => item.mode)).toEqual(["manual", "full", "manual"])
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
  })

  test("another window's Manual stays, and the person hears why", async () => {
    seed(marked(CHAT, "manual", "another window"))
    engine.waiting = [request("per_waits")]
    const permission = mount()
    expect(await permission.enableAutoAccept(CHAT, DIRECTORY)).toBe(false)
    await Bun.sleep(5)
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
    expect(engine.answered).toEqual([])
    expect(toasts).toEqual([
      {
        variant: "error",
        title: "toast.permissions.mode.failed.title",
        description: "toast.permissions.mode.refused.description",
      } as (typeof toasts)[number],
    ])
  })

  test("an engine that knows no modes is told nothing, and one that does not answer stops the message", async () => {
    seed(marked(CHAT))
    engine.capabilities = { permissionMode: false }
    const permission = mount()
    expect(permission.manualAsks()).toBe("rules")
    expect(await permission.settle(CHAT, DIRECTORY, target)).toBe(true)
    engine.read = false
    expect(permission.manualAsks()).toBe("mode")
    expect(await permission.settle(CHAT, DIRECTORY, target)).toBe(true)
    expect(toasts).toEqual([])
    engine.capabilities = undefined
    expect(await permission.settle(CHAT, DIRECTORY, target)).toBe(false)
    expect(engine.told).toEqual([])
    expect(toasts).toHaveLength(1)
  })

  test("own settings that allow everything are Full access already, and nothing is told", async () => {
    seed(marked(CHAT))
    const permission = mount()
    expect(permission.manualAsks()).toBe("mode")
    setConfig({ permission: { "*": "allow" } })
    expect(permission.manualAsks()).toBe("nothing")
    expect(await permission.settle(CHAT, DIRECTORY, target)).toBe(true)
    expect(engine.told).toEqual([])
    // Full access the person chose is told all the same.
    await permission.enableAutoAccept(CHAT, DIRECTORY)
    expect(await permission.settle(CHAT, DIRECTORY, target)).toBe(true)
    expect(engine.told.map((item) => item.mode)).toEqual(["full"])
  })
})
