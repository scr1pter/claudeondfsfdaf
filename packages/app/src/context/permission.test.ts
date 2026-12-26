import { afterEach, beforeEach, describe, expect, jest, mock, test } from "bun:test"
import { PermissionMode } from "@vectordevai/schema/permission-mode"
import type { PermissionConfig, PermissionRequest, Session, VectorClient } from "@vectordevai/sdk/v2/client"
import { acceptKey, directoryAcceptKey } from "./permission-auto-respond"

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
const [folder, setFolder] = store.createStore({ session: [], config: {}, status_read: true })
const listeners = new Set<(event: unknown) => void>()
/** Where this window keeps its settings: at once in the browser, read from the disk on the desktop. */
const computer: { platform: string; storage?: () => object } = { platform: "web" }

const design = { signature: true }

/** Something the engine or the disk does later. What a failed test leaves waiting ends with it, not in the next one. */
const waiting: (() => void)[] = []
const later = () => {
  const gate = Promise.withResolvers<void>()
  waiting.push(gate.resolve)
  return gate
}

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

/** `by` names the window that set the mode. Full access that names none is a mark nobody can read. */
const marked = (id: string, mode?: PermissionMode.Mode, by = "a window", parentID?: string) =>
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

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  mock.module("@vectordevai/ui/context", () => ({
    createSimpleContext: (input: { name: string; init: (props: object) => Context }) => {
      if (input.name === "Permission") mounted.init = () => input.init({})
      return { use: () => undefined, useOptional: () => undefined, provider: () => undefined }
    },
  }))
  mock.module("@solidjs/router", () => ({ useParams: () => ({}) }))
  mock.module("./platform", () => ({ usePlatform: () => computer }))
  mock.module("@/signature/flag", () => ({ useSignature: () => () => design.signature }))
  mock.module("./language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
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
      child: () => [folder],
      globalConfig: config,
      capabilities: () => engine.capabilities ?? { permissionMode: false },
      capabilitiesRead: () => engine.read,
      capabilitiesState: () => (engine.read ? "answered" : "failed"),
      capabilitiesUnreached: () => !engine.read,
      rereadCapabilities: async () => ({ data: engine.capabilities, isSuccess: engine.capabilities !== undefined }),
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
}

const disposers: (() => void)[] = []
const mount = () =>
  solid.createRoot((dispose) => {
    disposers.push(dispose)
    return mounted.init!()
  })
/** The module once more, with a state of its own, as another window has. */
const windows = { opened: 0 }
const anotherWindow = async () => {
  const here = mounted.init
  windows.opened++
  const name = `./permission?window-${windows.opened}`
  await import(name)
  const there = mounted.init!
  mounted.init = here
  return () =>
    solid.createRoot((dispose) => {
      disposers.push(dispose)
      return there()
    })
}
/** The settings file of the desktop. Each read of it waits for the next gate, and gives what the file held before. */
const desktop = (autoAccept: Record<string, boolean>, ...gates: Promise<void>[]) => {
  const disk = { text: JSON.stringify({ autoAccept }) }
  computer.platform = "desktop"
  computer.storage = () => ({
    getItem: async (key: string) => {
      const text = key === "permission" ? disk.text : null
      if (key === "permission") await gates.shift()
      return text
    },
    setItem: async (key: string, value: string) => {
      if (key === "permission") disk.text = value
    },
    removeItem: async () => {},
  })
  return () => JSON.parse(disk.text).autoAccept as Record<string, boolean>
}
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
  computer.platform = "web"
  computer.storage = undefined
  design.signature = true
  setStatus(store.reconcile({}))
  setFolder("status_read", true)
  setConfig({})
  setInfo(store.reconcile({}))
  setHeld(store.reconcile({}))
})
afterEach(async () => {
  // A test that fails before it gives the timers back would stop every test after it.
  jest.useRealTimers()
  disposers.splice(0).forEach((dispose) => dispose())
  waiting.splice(0).forEach((end) => end())
  await Bun.sleep(1)
})

describe("the mode of the message box", () => {
  test("is told with every choice, before the first message too, then with every message, and by one key", async () => {
    seed(marked(CHAT))
    const permission = mount()
    // Nobody has sent into the conversation here, and nothing works in it. The next message may come from a phone.
    expect(await permission.toggleAutoAccept(CHAT, DIRECTORY)).toBe(true)
    expect(await permission.disableAutoAccept(CHAT, DIRECTORY)).toBe(true)
    // The mode the box says already is told as well.
    expect(await permission.disableAutoAccept(CHAT, DIRECTORY)).toBe(true)
    expect(await permission.enableAutoAccept(CHAT, DIRECTORY)).toBe(true)
    expect(await permission.enableAutoAccept(CHAT, DIRECTORY)).toBe(true)
    expect(await permission.disableAutoAccept(CHAT, DIRECTORY)).toBe(true)
    expect(engine.told.splice(0).map((item) => item.mode)).toEqual([
      "full",
      "manual",
      "manual",
      "full",
      "full",
      "manual",
    ])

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
    const gate = later()
    engine.gate = gate.promise
    const full = permission.enableAutoAccept(CHAT, DIRECTORY)
    // The box says Manual, and that it changes; the question still waits.
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
    expect(permission.modePending(CHAT, DIRECTORY)).toBe("full")
    await ask(request("per_early"))
    expect(engine.answered).toEqual([])
    gate.resolve()
    expect(await full).toBe(true)
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(true)
    expect(permission.modePending(CHAT, DIRECTORY)).toBeUndefined()
    await Bun.sleep(5)
    expect(engine.answered).toEqual(["per_waits"])

    const back = later()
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
    const gate = later()
    engine.gate = gate.promise
    const manual = permission.disableAutoAccept(CHAT, DIRECTORY)
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(true)
    expect(permission.wantsAutoAccept(CHAT, DIRECTORY)).toBe(false)
    expect(permission.modePending(CHAT, DIRECTORY)).toBe("manual")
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

  test("a choice the engine does not take leaves the old mode, also in a conversation without one", async () => {
    seed(marked(CHAT))
    remembered({ [directoryAcceptKey(DIRECTORY)]: true })
    const permission = mount()
    engine.gate = Promise.reject(new Error("the line dropped"))
    engine.gate.catch(() => undefined)
    expect(await permission.disableAutoAccept(CHAT, DIRECTORY)).toBe(false)
    expect(toasts).toHaveLength(1)
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(true)
    expect(permission.modePending(CHAT, DIRECTORY)).toBeUndefined()
    engine.gate = undefined
    // The choice of the message box a conversation was made in is its own, and the first message tells it.
    permission.startWith(CHAT, DIRECTORY, false)
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
    expect(engine.told).toEqual([])
    expect(await permission.settle(CHAT, DIRECTORY, target)).toBe(true)
    expect(engine.told.map((item) => item.mode)).toEqual(["manual"])
  })

  test("the box says that it does not know yet, until the conversation and what runs in it are read", () => {
    const permission = mount()
    expect(permission.modePending(CHAT, DIRECTORY)).toBe("reading")
    seed(marked(CHAT), marked("ses_manual", "manual"))
    expect(permission.modePending(CHAT, DIRECTORY)).toBeUndefined()
    setFolder("status_read", false)
    expect(permission.modePending(CHAT, DIRECTORY)).toBe("reading")
    expect(permission.modePending("ses_manual", DIRECTORY)).toBeUndefined()
    setFolder("status_read", true)
    engine.read = false
    expect(permission.modePending(CHAT, DIRECTORY)).toBe("reading")
  })

  test("a choice in a helper's view is the conversation's, there and in every other helper", async () => {
    seed(marked(CHAT, "full"), marked("ses_one", undefined, "", CHAT), marked("ses_two", undefined, "", CHAT))
    const permission = mount()
    const gate = later()
    engine.gate = gate.promise
    const manual = permission.disableAutoAccept("ses_one", DIRECTORY)
    for (const id of [CHAT, "ses_one", "ses_two"]) expect(permission.modePending(id, DIRECTORY)).toBe("manual")
    await ask(request("per_two", "ses_two"))
    expect(engine.answered).toEqual([])
    gate.resolve()
    expect(await manual).toBe(true)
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
    const gate = later()
    engine.gate = gate.promise
    const manual = page.disableAutoAccept(CHAT, DIRECTORY)
    expect(layout.wantsAutoAccept(CHAT, DIRECTORY)).toBe(false)
    await ask(request("per_after"))
    gate.resolve()
    await manual
    expect(engine.answered).toEqual(["per_reload", "per_live"])
  })

  for (const modes of [true, false])
    test(`Manual chosen in one provider holds in those mounted before it (engine modes: ${modes})`, async () => {
      seed(marked(CHAT))
      engine.capabilities = { permissionMode: modes }
      remembered({ [directoryAcceptKey(DIRECTORY)]: true })
      const layout = mount()
      const page = mount()
      expect(layout.isAutoAcceptingDirectory(DIRECTORY)).toBe(true)
      void page.disableAutoAccept(CHAT, DIRECTORY)
      expect(await page.settle(CHAT, DIRECTORY, target)).toBe(true)
      for (const provider of [layout, page]) expect(provider.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
      await ask(request("per_chat"))
      expect(engine.answered).toEqual([])

      // The folder's own switch, for a conversation without a choice.
      seed(marked("ses_other"))
      page.toggleAutoAcceptDirectory(DIRECTORY)
      expect(layout.isAutoAcceptingDirectory(DIRECTORY)).toBe(false)
      await ask(request("per_folder", "ses_other"))
      expect(engine.answered).toEqual([])
    })

  test("a choice made before the stored ones are read stands on top of them, and none of them is lost", async () => {
    seed(marked(CHAT), marked("ses_other"))
    engine.capabilities = { permissionMode: false }
    const read = later()
    const disk = {
      text: JSON.stringify({
        autoAccept: { [directoryAcceptKey(DIRECTORY)]: true, [acceptKey("ses_other", DIRECTORY)]: false },
      }),
    }
    computer.platform = "desktop"
    computer.storage = () => ({
      getItem: async (key: string) => {
        await read.promise
        return key === "permission" ? disk.text : null
      },
      setItem: async (key: string, value: string) => {
        if (key === "permission") disk.text = value
      },
      removeItem: async () => {},
    })
    const permission = mount()
    expect(await permission.disableAutoAccept(CHAT, DIRECTORY)).toBe(true)
    setHeld({ [CHAT]: [request("per_chat")], ses_other: [request("per_other", "ses_other")] })
    await Bun.sleep(5)
    expect(engine.answered).toEqual([])
    read.resolve()
    await Bun.sleep(5)
    expect(permission.ready()).toBe(true)
    expect(permission.isAutoAcceptingDirectory(DIRECTORY)).toBe(true)
    for (const id of [CHAT, "ses_other"]) expect(permission.isAutoAccepting(id, DIRECTORY)).toBe(false)
    expect(engine.answered).toEqual([])
    expect(JSON.parse(disk.text).autoAccept).toEqual({
      [directoryAcceptKey(DIRECTORY)]: true,
      [acceptKey("ses_other", DIRECTORY)]: false,
      [acceptKey(CHAT, DIRECTORY)]: false,
    })
  })

  test("Manual chosen in one window holds in every other, also where the engine knows no modes", async () => {
    seed(marked(CHAT))
    engine.capabilities = { permissionMode: false }
    remembered({ [directoryAcceptKey(DIRECTORY)]: true })
    // The module once more, with a state of its own, as a second window has.
    const init = mounted.init
    const second = "./permission?second-window"
    await import(second)
    const other = mount()
    mounted.init = init
    const here = mount()
    for (const window of [here, other]) expect(window.isAutoAccepting(CHAT, DIRECTORY)).toBe(true)
    expect(await here.disableAutoAccept(CHAT, DIRECTORY)).toBe(true)
    await Bun.sleep(5)
    expect(other.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
    await ask(request("per_chat"))
    expect(engine.answered).toEqual([])
    // What the other window saves next keeps it.
    seed(marked("ses_other"))
    expect(await other.enableAutoAccept("ses_other", DIRECTORY)).toBe(true)
    expect(JSON.parse(localStorage.getItem("vector.global.dat:permission")!).autoAccept).toMatchObject({
      [acceptKey(CHAT, DIRECTORY)]: false,
      [acceptKey("ses_other", DIRECTORY)]: true,
    })
  })

  for (const modes of [true, false])
    describe(`with more than one window, and pages that go (engine modes: ${modes})`, () => {
      const chat = acceptKey(CHAT, DIRECTORY)
      const all = directoryAcceptKey(DIRECTORY)
      beforeEach(() => void (engine.capabilities = { permissionMode: modes }))

      test("two that choose in the same moment say the same from then on, and so does the disk", async () => {
        seed(marked(CHAT))
        remembered({ [all]: true })
        const there = await anotherWindow()
        const [one, two] = [mount(), there()]
        for (const [first, second] of [
          [one, two],
          [two, one],
        ]) {
          const choices = [first.enableAutoAccept(CHAT, DIRECTORY), second.disableAutoAccept(CHAT, DIRECTORY)]
          expect(await Promise.all(choices)).toEqual([true, true])
          await Bun.sleep(5)
          for (const window of [one, two]) expect(window.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
          await ask(request(`per_${first === one}`))
          expect(engine.answered).toEqual([])
          expect(JSON.parse(localStorage.getItem("vector.global.dat:permission")!).autoAccept[chat]).toBe(false)
        }
        // The folder's switch, off here and at once off and on again there.
        for (const window of [one, two, two]) window.toggleAutoAcceptDirectory(DIRECTORY)
        await Bun.sleep(5)
        expect(one.isAutoAcceptingDirectory(DIRECTORY)).toBe(two.isAutoAcceptingDirectory(DIRECTORY))
      })

      test.each(["a pick", "a message"])(
        "Full access of %s that lands late gives way to the other's Manual",
        async (way) => {
          seed(marked(CHAT))
          const there = await anotherWindow()
          const [one, two] = [mount(), there()]
          if (way === "a message") expect(await one.enableAutoAccept(CHAT, DIRECTORY)).toBe(true)
          const slow = later()
          engine.gate = slow.promise
          const full = way === "a pick" ? one.enableAutoAccept(CHAT, DIRECTORY) : one.settle(CHAT, DIRECTORY, target)
          await Bun.sleep(5)
          engine.gate = undefined
          expect(await two.disableAutoAccept(CHAT, DIRECTORY)).toBe(true)
          await Bun.sleep(5)
          slow.resolve()
          await full
          // What waits for its mode goes only after this.
          await one.changing(CHAT, DIRECTORY)
          if (engine.capabilities?.permissionMode)
            expect(PermissionMode.read(engine.sessions[CHAT]!)?.mode).toBe("manual")
          await Bun.sleep(5)
          for (const window of [one, two]) expect(window.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
          await ask(request("per_late"))
          expect(engine.answered).toEqual([])

          // One chosen after that is the latest choice again.
          expect(await one.enableAutoAccept(CHAT, DIRECTORY)).toBe(true)
          await Bun.sleep(5)
          for (const window of [one, two]) expect(window.isAutoAccepting(CHAT, DIRECTORY)).toBe(true)
        },
      )

      test("one that opens later hears of a choice that is not saved yet, and no choice is lost", async () => {
        seed(marked(CHAT), marked("ses_two"), marked("ses_three"))
        const slow = later()
        const saved = desktop({ [all]: true }, slow.promise)
        const there = await anotherWindow()
        const one = mount()
        expect(await one.disableAutoAccept(CHAT, DIRECTORY)).toBe(true)
        const two = there()
        await Bun.sleep(5)
        await ask(request("per_chat"))
        expect(two.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
        expect(await two.disableAutoAccept("ses_two", DIRECTORY)).toBe(true)
        expect(await one.disableAutoAccept("ses_three", DIRECTORY)).toBe(true)
        slow.resolve()
        await Bun.sleep(5)
        await ask(request("per_chat_too"))
        expect(engine.answered).toEqual([])
        expect(saved()).toEqual({
          [all]: true,
          [chat]: false,
          [acceptKey("ses_two", DIRECTORY)]: false,
          [acceptKey("ses_three", DIRECTORY)]: false,
        })
      })

      test("a choice made before the stored ones are read outlives its page", async () => {
        seed(marked(CHAT))
        const [first, second] = [later(), later()]
        const saved = desktop({ [all]: true }, first.promise, second.promise)
        expect(await mount().disableAutoAccept(CHAT, DIRECTORY)).toBe(true)
        disposers.splice(0).forEach((dispose) => dispose())
        const next = mount()
        first.resolve()
        await Bun.sleep(5)
        second.resolve()
        await Bun.sleep(5)
        await ask(request("per_chat"))
        expect(next.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
        expect(engine.answered).toEqual([])
        expect(saved()).toEqual({ [all]: true, [chat]: false })
      })

      test("a choice on its way to the engine outlives its page", async () => {
        seed(marked(CHAT))
        remembered({ [all]: true })
        const gate = later()
        engine.gate = gate.promise
        const taken = mount().disableAutoAccept(CHAT, DIRECTORY)
        disposers.splice(0).forEach((dispose) => dispose())
        gate.resolve()
        expect(await taken).toBe(true)
        const next = mount()
        await ask(request("per_chat"))
        expect(next.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
        expect(engine.answered).toEqual([])
      })

      for (const signature of [true, false])
        test(`a helper asks as its conversation does, whatever the folder says (new design: ${signature})`, async () => {
          design.signature = signature
          seed(marked(CHAT), marked("ses_helper", undefined, "", CHAT))
          remembered({ [all]: true })
          const permission = mount()
          expect(await permission.disableAutoAccept(CHAT, DIRECTORY)).toBe(true)
          expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
          await ask(request("per_chat"))
          await ask(request("per_helper", "ses_helper"))
          expect(engine.answered).toEqual([])
        })
    })

  test("Manual set elsewhere while this window heard nothing: it answers nothing by an old mark", async () => {
    seed(marked(CHAT, "full"), marked("ses_helper", undefined, "", CHAT))
    const permission = mount()
    await ask(request("per_full", "ses_helper"))
    expect(engine.answered).toEqual(["per_full"])
    engine.sessions[CHAT] = marked(CHAT, "manual", "another window")
    await ask(request("per_chat"))
    await ask(request("per_helper", "ses_helper"))
    expect(engine.answered).toEqual(["per_full"])
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
    // One the engine cannot be asked about waits for the person too.
    seed(marked(CHAT, "full"))
    delete engine.sessions[CHAT]
    await ask(request("per_unread"))
    expect(engine.answered).toEqual(["per_full"])
  })

  test("a pick of the mode the box says already shows as on its way until the engine has it, a message does not", async () => {
    seed(marked(CHAT))
    const permission = mount()
    const gate = later()
    engine.gate = gate.promise
    const sent = permission.settle(CHAT, DIRECTORY, target)
    expect(permission.modePending(CHAT, DIRECTORY)).toBeUndefined()
    const picked = permission.disableAutoAccept(CHAT, DIRECTORY)
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
    expect(permission.modePending(CHAT, DIRECTORY)).toBe("manual")
    gate.resolve()
    expect(await Promise.all([sent, picked])).toEqual([true, true])
    expect(permission.modePending(CHAT, DIRECTORY)).toBeUndefined()

    // An engine that knows no modes is told nothing.
    engine.capabilities = { permissionMode: false }
    const kept = permission.disableAutoAccept(CHAT, DIRECTORY)
    expect(permission.modePending(CHAT, DIRECTORY)).toBeUndefined()
    await kept
  })

  test("a message sent before the stored settings are read goes in the mode they say", async () => {
    seed(marked(CHAT))
    const read = later()
    desktop({ [acceptKey(CHAT, DIRECTORY)]: true }, read.promise)
    const permission = mount()
    const settled = permission.settle(CHAT, DIRECTORY, target)
    await Bun.sleep(5)
    expect(engine.told).toEqual([])
    read.resolve()
    expect(await settled).toBe(true)
    expect(engine.told.map((item) => item.mode)).toEqual(["full"])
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
    // Nobody knows whether it asks: nothing goes out in Manual, and no choice counts.
    engine.capabilities = undefined
    expect(await permission.settle(CHAT, DIRECTORY, target)).toBe(false)
    expect(await permission.enableAutoAccept(CHAT, DIRECTORY)).toBe(false)
    expect(permission.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
    expect(engine.told).toEqual([])
    expect(toasts.map((toast) => toast.description)).toEqual([
      "toast.permissions.mode.unknown.description",
      "toast.permissions.mode.unknown.description",
    ])
    // Full access asks nothing either way.
    permission.startWith(CHAT, DIRECTORY, true)
    expect(await permission.settle(CHAT, DIRECTORY, target)).toBe(true)
  })

  for (const modes of [false, true])
    test(`Manual chosen in one provider holds in one mounted before it (the engine knows modes: ${modes})`, async () => {
      seed(marked(CHAT))
      engine.capabilities = { permissionMode: modes }
      remembered({ [directoryAcceptKey(DIRECTORY)]: true })
      const layout = mount()
      const page = mount()
      expect(layout.isAutoAcceptingDirectory(DIRECTORY)).toBe(true)
      expect(await page.disableAutoAccept(CHAT, DIRECTORY)).toBe(true)
      expect(await page.settle(CHAT, DIRECTORY, target)).toBe(true)
      expect(page.isAutoAccepting(CHAT, DIRECTORY)).toBe(false)
      await ask(request("per_chat"))
      // So does a folder's Full access that one of them turned off.
      seed(marked("ses_other"))
      page.toggleAutoAcceptDirectory(DIRECTORY)
      await ask(request("per_other", "ses_other"))
      expect(engine.answered).toEqual([])
    })

  test("own settings that allow everything are Full access already, and nothing is told", async () => {
    seed(marked(CHAT))
    const permission = mount()
    expect(permission.manualAsks()).toBe("mode")
    setConfig({ permission: { bash: { "git status*": "allow" } } })
    expect(permission.manualAsks()).toBe("rules")
    setConfig({ permission: { "*": "allow" } })
    expect(permission.manualAsks()).toBe("nothing")
    expect(await permission.settle(CHAT, DIRECTORY, target)).toBe(true)
    expect(engine.told).toEqual([])
    // Full access the person chose is told all the same.
    await permission.enableAutoAccept(CHAT, DIRECTORY)
    expect(await permission.settle(CHAT, DIRECTORY, target)).toBe(true)
    expect(engine.told.map((item) => item.mode)).toEqual(["full", "full"])
  })
})
