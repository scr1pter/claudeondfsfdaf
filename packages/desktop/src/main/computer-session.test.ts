import { afterEach, describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { Computer } from "@vectordevai/schema/computer"
import { manualClock } from "../../test/computer/fake-helper"
import { HELPER_FEATURES } from "../../test/computer/helper-features"
import type { ComputerBridgeKey } from "./computer-bridge"
import { defaultPolicy } from "./computer-policy"
import { createComputerSession, type SessionBackend, type SessionScope } from "./computer-session"
import { defaultPrefs, resolve } from "./computer-settings"
import { createComputerKeepAwake, type KeepAwakeEvent } from "./keep-awake"
import { computerSmokeHeartbeat } from "../../scripts/computer-overlay-smoke-report"

// Virtual helper, displays, event stream and power blocker only: these tests never touch the owner's OS.
const APP: Computer.MacIdentity = {
  platform: "macos",
  bundleId: "com.apple.Notes",
  apple: true,
  system: true,
  verified: true,
  name: "Notes",
  path: "/System/Applications/Notes.app",
  pid: 500,
}
const ROOT = { rootSessionID: "root-a", sessionID: "child-a", directory: "/work/project-a" }
const NEXT = { rootSessionID: "root-b", sessionID: "child-b", directory: "/work/project-b" }
const cleanups: (() => Promise<void>)[] = []

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

async function flush() {
  for (let index = 0; index < 30; index++) await Promise.resolve()
}

afterEach(async () => {
  for (const close of cleanups.splice(0)) await close()
})

function status(sessionID: string, type: "busy" | "idle", directory = ROOT.directory): KeepAwakeEvent {
  return { directory, payload: { type: "session.status", properties: { sessionID, status: { type } } } }
}

function fixture(
  options: {
    prefs?: Partial<Computer.ComputerPrefs>
    policy?: Partial<Computer.ComputerPolicy>
    kind?: "local-macos" | "local-windows"
    permissions?: Computer.PermissionsStatus
    missing?: readonly Computer.HelperFeature[]
  } = {},
) {
  const time = manualClock(1000)
  const prefs: Computer.ComputerPrefs = {
    ...defaultPrefs(options.kind === "local-windows" ? "win32" : "darwin"),
    enabled: true,
    consentedAt: 1,
    mode: "foreground",
    ...options.prefs,
  }
  const policy = { ...defaultPolicy(), ...options.policy }
  const log: { kind: string; at: number; value?: unknown }[] = []
  const record = (kind: string, value?: unknown) => {
    log.push({ kind, at: time.now(), value })
  }
  const state = {
    autoDetect: true,
    helperLatched: false,
    refreshing: false,
    replaces: false,
    breakHelper: undefined as (() => void) | undefined,
    displays: [] as Promise<void>[],
    helloWait: undefined as Promise<void> | undefined,
    beginWait: undefined as Promise<void> | undefined,
    endWait: undefined as Promise<void> | undefined,
    abortWait: undefined as Promise<void> | undefined,
    abortFails: false,
    approvedWait: undefined as Promise<void> | undefined,
    exclusionsWait: undefined as Promise<void> | undefined,
    approved: [APP] as Computer.AppIdentity[],
    begins: [] as Computer.SessionBegin[],
    native: undefined as Computer.SessionBegin | undefined,
    updates: [] as Partial<Computer.SessionBegin>[],
    views: [] as Computer.ComputerState[],
    published: [] as Computer.ComputerState[],
    aborts: [] as { scope: SessionScope; reason: "stopped" | "timeout" }[],
    unheard: [] as string[],
    activeGrants: new Set<string>(),
    visible: false,
    request: 0,
    blocker: 0,
    activeBlockers: new Set<number>(),
  }
  const lost = new Set<() => void>()
  let session!: ReturnType<typeof createComputerSession>
  const backend: SessionBackend = {
    kind: options.kind ?? "local-macos",
    async hello() {
      record("hello")
      await state.helloWait
      if (state.helperLatched) throw new Error("The virtual helper requires explicit recovery.")
      return {
        protocol: { min: Computer.PROTOCOL, max: Computer.PROTOCOL },
        helper: {
          version: "test",
          platform: options.kind === "local-windows" ? "windows" : "macos",
          arch: "arm64",
          os: "virtual test OS",
        },
        features: Object.fromEntries(
          HELPER_FEATURES[options.kind === "local-windows" ? "windows" : "macos"]
            .filter((feature) => !options.missing?.includes(feature))
            .map((feature) => [feature, true]),
        ),
        permissions: options.permissions ?? { screen: "granted", accessibility: "granted" },
        limits: { maxFrameBytes: Computer.LIMITS.helperFrameBytes },
        responsible: true,
      }
    },
    async permissions() {
      return options.permissions ?? { screen: "granted", accessibility: "granted" }
    },
    async beginSession(value) {
      state.begins.push(structuredClone(value))
      state.native = structuredClone(value)
      record("begin")
      await state.beginWait
      if (state.autoDetect) session.helperEvent({ event: "input_detection", alive: true })
      record("begin-ack")
    },
    async updateSession(value) {
      state.updates.push(structuredClone(value))
      if (state.native) state.native = { ...state.native, ...structuredClone(value) }
      record("update", value)
    },
    async endSession() {
      record("end")
      await state.endWait
      state.native = undefined
      record("end-ack")
    },
    async cancel() {
      record("cancel")
    },
    async releaseAll() {
      record("release")
      return 0
    },
  }
  const keepAwake = createComputerKeepAwake({
    clock: time,
    blocker: {
      start() {
        const id = state.blocker++
        state.activeBlockers.add(id)
        record("blocker-start", id)
        return id
      },
      stop(id) {
        state.activeBlockers.delete(id)
        record("blocker-stop", id)
      },
    },
  })
  session = createComputerSession({
    backend,
    overlay: {
      async show(value) {
        state.visible = true
        state.views.push(structuredClone(value))
        record("show")
      },
      async update(value) {
        state.views.push(structuredClone(value))
        record("overlay-update")
      },
      async ready() {
        record("ready-wait")
        await Promise.all(state.displays)
        record("ready")
      },
      close() {
        state.visible = false
        record("overlay-close")
      },
      fade() {
        record("fade")
      },
      windowIds: () => ["glow-1", "glow-2", "banner-1"],
      onLost(callback) {
        lost.add(callback)
        return () => void lost.delete(callback)
      },
    },
    settings: { get: () => resolve(prefs, policy, []) },
    async approved() {
      const identities = [...state.approved]
      record("approved-read")
      await state.approvedWait
      return identities
    },
    grants: {
      beginTask(scope) {
        state.activeGrants.add(scope.rootSessionID)
        record("grant-begin", scope)
      },
      endTask(root) {
        state.activeGrants.delete(root)
        record("grant-end", root)
      },
      disconnect() {
        state.activeGrants.clear()
        record("grants-disconnect")
      },
    },
    helper: {
      isRefreshing: () => state.refreshing,
      setRunActive(active) {
        record("helper-active", active)
      },
      onBroken(callback) {
        state.breakHelper = callback
        return () => {}
      },
      async resume() {
        record("helper-resume")
        state.helperLatched = false
        // The real supervisor retires the old process first, and says so while the call is still running.
        if (state.replaces) session.helperEvent({ event: "exit" })
        state.replaces = false
      },
    },
    async exclusions() {
      record("exclusions-read")
      await state.exclusionsWait
      return { vectorPids: [700], vectorWindowIds: ["vector-1"] }
    },
    async abort(scope, reason) {
      state.aborts.push({ scope, reason })
      record("abort", scope.rootSessionID)
      await state.abortWait
      if (state.abortFails) throw new Error("The engine did not answer.")
    },
    unheard: (scope) => void state.unheard.push(scope.rootSessionID),
    clock: time,
    wallNow: () => 1_700_000_000_000 + time.now(),
    onState(value) {
      state.published.push(structuredClone(value))
    },
    keepAwake,
  })
  cleanups.push(async () => {
    await session.close()
    keepAwake.close()
  })
  function request(scope = ROOT, wait = false) {
    const body: Extract<Computer.BridgeRequest, { command: "acquire" }> = {
      v: 1,
      command: "acquire",
      ...scope,
      title: scope.rootSessionID,
      wait,
    }
    const key: ComputerBridgeKey = Object.freeze({ id: ++state.request, command: "acquire", ...scope })
    return { body, key }
  }
  async function acquire(scope = ROOT): Promise<SessionScope> {
    const call = request(scope)
    // A new task: the person has just written.
    const asked = 1_700_000_000_001 + time.now()
    const result = await session.acquire({ ...call.body, asked }, call.key)
    if (!("lease" in result)) throw new Error(`Fixture did not acquire: ${JSON.stringify(result)}`)
    return { ...scope, lease: result.lease }
  }
  async function advance(ms: number, scope?: SessionScope) {
    if (!scope) {
      time.advance(ms)
      await flush()
      return
    }
    for (let remaining = ms; remaining > 0; ) {
      const step = Math.min(5000, remaining)
      time.advance(step)
      await flush()
      await Promise.resolve()
        .then(() => session.heartbeat(scope))
        .catch(() => {})
      await flush()
      remaining -= step
    }
  }
  const kinds = () => log.map((entry) => entry.kind)
  return {
    session,
    state,
    time,
    prefs,
    policy,
    log,
    kinds,
    request,
    acquire,
    advance,
    lose: () => lost.forEach((callback) => callback()),
  }
}

describe("the visible helper-session barrier", () => {
  test("an enabled preference without recorded onboarding consent cannot acquire a program/input lease", async () => {
    const fake = fixture()
    fake.prefs.consentedAt = undefined
    expect(await fake.acquire().catch((error) => error)).toMatchObject({ code: "unavailable" })
    expect(fake.kinds()).not.toContain("hello")
    expect(fake.state.activeGrants.size).toBe(0)
  })
  for (const permissions of [
    { screen: "n/a", accessibility: "granted" },
    { screen: "granted", accessibility: "n/a" },
    { screen: "unknown", accessibility: "granted" },
    { screen: "granted", accessibility: "unknown" },
    { screen: "granted", accessibility: "granted", postEvent: "n/a" },
    { screen: "granted", accessibility: "granted", postEvent: "unknown" },
    { screen: "granted", accessibility: "granted", postEvent: "denied" },
  ] satisfies Computer.PermissionsStatus[])
    test(`macOS rejects ambiguous permission evidence ${JSON.stringify(permissions)}`, async () => {
      const fake = fixture({ permissions })
      const call = fake.request()
      const result = await fake.session.acquire(call.body, call.key)
      expect(result).toMatchObject({ code: "permissions" })
      expect(fake.session.state().holder).toBeUndefined()
      expect(fake.state.begins).toEqual([])
      expect(fake.state.visible).toBe(false)
      expect(fake.state.activeGrants.size).toBe(0)
    })

  test("Windows accepts its explicit n/a permission status", async () => {
    const fake = fixture({ kind: "local-windows", permissions: { screen: "n/a", accessibility: "n/a" } })
    const scope = await fake.acquire()
    expect(scope.lease).toBeGreaterThan(0)
    expect(fake.session.state()).toMatchObject({ backend: "local-windows", holder: { sessionID: ROOT.rootSessionID } })
  })

  test("act and screenshot wait for all displays and the native session acknowledgement", async () => {
    const fake = fixture()
    const first = deferred()
    const second = deferred()
    const begin = deferred()
    fake.state.displays = [first.promise, second.promise]
    fake.state.beginWait = begin.promise
    const scope = await fake.acquire()
    const released: string[] = []
    const act = fake.session.beforeStep(scope, { action: "click" }).then(() => {
      released.push("act")
    })
    const screenshot = fake.session.beforeStep(scope, { action: "screenshot" }).then(() => {
      released.push("screenshot")
    })
    await flush()
    expect(released).toEqual([])
    expect(fake.state.begins).toHaveLength(0)
    first.resolve()
    await flush()
    expect(released).toEqual([])
    second.resolve()
    await flush()
    expect(fake.state.begins).toHaveLength(1)
    expect(released).toEqual([])
    begin.resolve()
    await Promise.all([act, screenshot])
    expect(released.sort()).toEqual(["act", "screenshot"])
    expect(fake.state.begins[0]).toMatchObject({
      approved: [APP],
      vectorPids: [700],
      vectorWindowIds: ["vector-1"],
      overlayWindowIds: ["glow-1", "glow-2", "banner-1"],
      mode: "foreground",
      escStops: true,
      stopChord: fake.prefs.stopChord,
      heartbeatMs: 2000,
      paused: true,
    })
    const enabled = fake.log.findIndex(
      (entry) => entry.kind === "update" && (entry.value as { paused?: boolean }).paused === false,
    )
    expect(enabled).toBeGreaterThan(fake.kinds().indexOf("begin-ack"))
    expect(fake.state.updates.every((value) => value.sessionId === fake.state.begins[0].sessionId)).toBe(true)
  })

  test("overlay loss cancels input and pauses subsequent work", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    const revision = fake.state.native!.phaseRevision ?? 0
    fake.lose()
    await flush()
    expect(fake.session.state()).toMatchObject({ phase: "paused", pause: "overlay", escStops: false })
    expect(fake.kinds()).toContain("cancel")
    expect(fake.kinds()).toContain("release")
    expect(fake.state.native).toMatchObject({
      sessionId: fake.state.begins[0].sessionId,
      paused: true,
      escStops: false,
    })
    expect(fake.state.native!.phaseRevision!).toBeGreaterThan(revision)
    expect(await fake.session.beforeStep(scope).catch((error) => error)).toMatchObject({ code: "paused" })
  })

  test("advertised input detection does not substitute for a live confirmation", async () => {
    const fake = fixture()
    fake.state.autoDetect = false
    const scope = await fake.acquire()
    const step = fake.session.beforeStep(scope).catch((error) => error)
    await flush()
    fake.time.advance(1_499)
    await flush()
    expect(fake.session.state().phase).toBe("working")
    fake.time.advance(1)
    expect(await step).toMatchObject({ code: "paused" })
    expect(fake.session.state()).toMatchObject({ phase: "paused", pause: "detection" })
    expect(fake.state.updates.some((value) => value.paused === false)).toBe(false)
  })

  const foreground = {
    start: async () => {
      const fake = fixture()
      const scope = await fake.acquire()
      fake.state.autoDetect = false
      return { fake, scope, step: fake.session.beforeStep(scope) as Promise<unknown> }
    },
    Resume: async () => {
      const fake = fixture()
      const scope = await fake.acquire()
      await fake.session.beforeStep(scope)
      await fake.session.pause("button")
      fake.state.autoDetect = false
      return { fake, scope, step: fake.session.resume() as Promise<unknown> }
    },
    "a hand-over from the background": async () => {
      const fake = fixture({ prefs: { mode: "background" } })
      const scope = await fake.acquire()
      await fake.session.beforeStep(scope)
      fake.state.autoDetect = false
      fake.prefs.mode = "foreground"
      return { fake, scope, step: fake.session.setMode("foreground") as Promise<unknown> }
    },
  }
  for (const [name, begin] of Object.entries(foreground)) {
    test(`${name} waits for the first detection answer and then goes on`, async () => {
      const { fake, step } = await begin()
      const before = fake.state.updates.length
      const settled = step.then(
        () => "done",
        (error) => error,
      )
      await flush()
      fake.time.advance(480)
      await flush()
      expect(fake.session.state().phase).toBe("working")
      expect(fake.state.updates.slice(before).some((value) => value.paused === false)).toBe(false)
      fake.session.helperEvent({ event: "input_detection", alive: true })
      expect(await settled).toBe("done")
      expect(fake.state.native).toMatchObject({ mode: "foreground", paused: false })
    })

    test(`${name} pauses at once when detection answers that it is not alive`, async () => {
      const { fake, step } = await begin()
      const before = fake.state.updates.length
      const settled = step.catch((error) => error)
      await flush()
      fake.session.helperEvent({ event: "input_detection", alive: false, reason: "probe_missing" })
      expect(fake.session.state()).toMatchObject({ phase: "paused", pause: "detection" })
      expect(await settled).toMatchObject({ code: "paused" })
      // A late "alive" cannot revive a paused step: only Resume begins again.
      fake.session.helperEvent({ event: "input_detection", alive: true })
      await flush()
      expect(fake.session.state().phase).toBe("paused")
      expect(fake.state.updates.slice(before).some((value) => value.paused === false)).toBe(false)
    })
  }

  const interruptions = {
    Stop: [(fake: ReturnType<typeof fixture>) => void fake.session.stop(), "stopped"],
    Esc: [(fake: ReturnType<typeof fixture>) => fake.session.helperEvent({ event: "stop", by: "esc" }), "stopped"],
    takeover: [(fake: ReturnType<typeof fixture>) => void fake.session.pause("mouse"), "paused"],
    lock: [(fake: ReturnType<typeof fixture>) => fake.session.powerEvent("lock-screen"), "paused"],
    "a revoked app": [(fake: ReturnType<typeof fixture>) => void fake.session.updateGrants().catch(() => {}), "paused"],
    "an ended session": [(fake: ReturnType<typeof fixture>) => fake.session.disconnect(), "stopped"],
  } as const
  for (const [name, [interrupt, code]] of Object.entries(interruptions))
    test(`${name} ends the wait for detection at once, without input`, async () => {
      const { fake, step } = await foreground.start()
      const settled = step.catch((error) => error)
      await flush()
      expect(fake.state.begins).toHaveLength(1)
      const at = fake.time.now()
      interrupt(fake)
      expect(await settled).toMatchObject({ code })
      expect(fake.time.now()).toBe(at)
      expect(fake.state.updates.some((value) => value.paused === false)).toBe(false)
    })

  for (const missing of ["userInput.detect", "stop.esc"] as const)
    test(`a Mac helper that does not declare ${missing} never gets foreground input`, async () => {
      const fake = fixture({ missing: [missing] })
      const scope = await fake.acquire()
      expect(await fake.session.beforeStep(scope).catch((error) => error)).toMatchObject({ code: "paused" })
      expect(fake.session.state()).toMatchObject({ phase: "paused", pause: "detection" })
      expect(fake.state.updates.some((value) => value.paused === false)).toBe(false)
    })

  test("grant, mode and phase changes refresh the helper's allowed apps and Esc rule", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    const calculator: Computer.MacIdentity = { ...APP, bundleId: "com.apple.calculator", name: "Calculator", pid: 501 }
    fake.state.approved = [APP, calculator]
    await fake.session.updateGrants()
    expect(fake.state.native).toMatchObject({ approved: [APP, calculator], paused: false, escStops: true })
    await fake.session.setMode("background")
    expect(fake.state.native).toMatchObject({ mode: "background", paused: false, escStops: false })
    await fake.session.transition("asking", {
      requestID: "ask-1",
      directory: ROOT.directory,
      kind: "app",
      title: "Use Calculator?",
      canAlways: true,
      shownAt: 1_700_000_000_000 + fake.time.now(),
    })
    expect(fake.state.native).toMatchObject({ approved: [APP, calculator], paused: true, escStops: false })
    await fake.session.setMode("foreground")
    expect(fake.state.native).toMatchObject({ mode: "foreground", paused: true, escStops: false })
    await fake.session.transition("working")
    expect(fake.state.native).toMatchObject({
      mode: "foreground",
      approved: [APP, calculator],
      paused: false,
      escStops: true,
    })
  })

  for (const boundary of ["approvedWait", "exclusionsWait"] as const)
    test(`revoking grants inhibits native input before the delayed ${boundary} resolves`, async () => {
      const fake = fixture()
      const scope = await fake.acquire()
      await fake.session.beforeStep(scope)
      const gate = deferred()
      fake.state[boundary] = gate.promise
      const stale = fake.session.beforeStep(scope).catch((error) => error)
      await flush()
      const start = fake.log.length
      fake.state.approved = []
      const refreshed = fake.session.updateGrants()
      expect(fake.log.slice(start).map((entry) => entry.kind)).toContain("release")
      expect(fake.state.native).toMatchObject({ paused: true, escStops: false })
      gate.resolve()
      expect(await stale).toMatchObject({ code: "paused" })
      await refreshed
      expect(fake.state.native).toMatchObject({ approved: [], paused: false })
    })

  test("revoking company background access requires foreground detection before more input", async () => {
    const fake = fixture({ prefs: { mode: "background" } })
    fake.state.autoDetect = false
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    expect(fake.state.native).toMatchObject({ mode: "background", paused: false })
    const start = fake.state.updates.length
    fake.policy.background = false
    const result = await fake.session.beforeStep(scope).catch((error) => error)
    expect(["paused", "needs_foreground", "blocked"]).toContain(result?.code)
    expect(fake.state.native?.paused).toBe(true)
    expect(fake.state.updates.slice(start).some((value) => value.paused === false)).toBe(false)
  })
})

describe("lease lifetime and queue isolation", () => {
  test("an exact session reuses its lease while a sibling in the same root waits", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    expect((await fake.acquire()).lease).toBe(scope.lease)
    const sibling = { ...ROOT, sessionID: "child-a-2" }
    const call = fake.request(sibling, true)
    const waiting = fake.session.acquire(call.body, call.key).catch((error) => error)
    await flush()
    expect(fake.session.state().queue).toHaveLength(1)
    fake.session.cancelAcquire(call.key)
    expect(await waiting).toMatchObject({ code: "stopped" })
    expect(fake.session.state().holder?.sessionID).toBe(ROOT.rootSessionID)
    expect(fake.state.aborts).toEqual([])
  })

  test("cancelling an exact queued request never stops the active lease", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    const call = fake.request(NEXT, true)
    const waiting = fake.session.acquire(call.body, call.key).catch((error) => error)
    await flush()
    fake.session.cancelAcquire({ ...call.key })
    expect(fake.session.state().queue).toHaveLength(1)
    fake.session.cancelAcquire(call.key)
    expect(await waiting).toMatchObject({ code: "stopped" })
    expect(fake.session.state().queue).toEqual([])
    expect(fake.session.state().phase).toBe("working")
    expect(fake.kinds()).not.toContain("cancel")
    expect(fake.kinds()).not.toContain("release")
    expect(fake.state.aborts).toEqual([])
  })

  test("a queued long poll answers busy at sixty seconds without disturbing the holder", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    const call = fake.request(NEXT, true)
    const waiting = fake.session.acquire(call.body, call.key)
    await fake.advance(60_000, scope)
    expect(await waiting).toMatchObject({ code: "busy", holder: { title: ROOT.rootSessionID } })
    expect(fake.session.state().holder?.sessionID).toBe(ROOT.rootSessionID)
    expect(fake.state.aborts).toEqual([])
  })

  test("a sixty-second poll gap preserves FIFO and never grants a lease to an absent waiter", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    const first = fake.request(NEXT, true)
    const firstPoll = fake.session.acquire(first.body, first.key)
    await fake.advance(5000, scope)
    const other = { rootSessionID: "root-c", sessionID: "child-c", directory: "/work/project-c" }
    const second = fake.request(other, true)
    const secondPoll = fake.session.acquire(second.body, second.key).catch((error) => error)
    await fake.advance(55_000, scope)
    expect(await firstPoll).toMatchObject({ code: "busy" })
    await fake.session.release(scope)
    await flush()
    expect(fake.session.state().holder).toBeUndefined()
    expect(fake.state.activeGrants.has(NEXT.rootSessionID)).toBe(false)
    expect(fake.session.state().queue.map((entry) => entry.sessionID)).toEqual([
      NEXT.rootSessionID,
      other.rootSessionID,
    ])
    const retry = fake.request(NEXT, true)
    const retryPoll = fake.session.acquire(retry.body, retry.key)
    fake.session.cancelAcquire(first.key)
    expect(await retryPoll).toHaveProperty("lease")
    expect(fake.session.state().holder?.sessionID).toBe(NEXT.rootSessionID)
    fake.session.cancelAcquire(second.key)
    expect(await secondPoll).toMatchObject({ code: "stopped" })
  })

  test("removing a parked FIFO head promptly admits the next live waiter", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    const first = fake.request(NEXT, true)
    const firstPoll = fake.session.acquire(first.body, first.key)
    await fake.advance(5000, scope)
    const other = { rootSessionID: "root-c", sessionID: "child-c", directory: "/work/project-c" }
    const second = fake.request(other, true)
    const secondPoll = fake.session.acquire(second.body, second.key).catch((error) => error)
    await fake.advance(55_000, scope)
    expect(await firstPoll).toMatchObject({ code: "busy" })
    await fake.session.release(scope)
    await flush()
    expect(fake.session.state().holder).toBeUndefined()
    await fake.session.stopSession(NEXT.rootSessionID)
    await flush()
    expect(await secondPoll).toHaveProperty("lease")
    expect(fake.session.state().holder?.sessionID).toBe(other.rootSessionID)
    expect(fake.state.aborts).toEqual([])
    // A stale queue-row action cannot stop a conversation after it became the active holder.
    await fake.session.stopSession(other.rootSessionID)
    expect(fake.session.state()).toMatchObject({ phase: "working", holder: { sessionID: other.rootSessionID } })
    expect(fake.state.activeGrants.has(other.rootSessionID)).toBe(true)
    expect(fake.state.aborts).toEqual([])
  })

  test("an unrenewed lease closes the overlays at ten seconds despite unrelated SSE events", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    await fake.advance(9999)
    expect(fake.state.visible).toBe(true)
    await fake.session.observe(status(NEXT.rootSessionID, "busy", NEXT.directory))
    await fake.advance(1)
    expect(fake.state.visible).toBe(false)
    expect(fake.kinds()).toContain("release")
    expect(fake.log.filter((entry) => entry.kind === "overlay-close").at(-1)!.at).toBeLessThanOrEqual(11_000)
    expect(fake.session.state().holder).toBeUndefined()
  })

  test("exact lease heartbeats keep a healthy holder alive while SSE is quiet", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    await fake.advance(31_000, scope)
    expect(fake.session.state()).toMatchObject({ phase: "working", holder: { sessionID: ROOT.rootSessionID } })
    expect(fake.state.visible).toBe(true)
    expect(fake.kinds()).not.toContain("overlay-close")
  })

  test("engine exit immediately releases input, closes overlays and forgets task grants", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    await fake.session.engineExit()
    expect(fake.state.visible).toBe(false)
    expect(fake.state.activeGrants.size).toBe(0)
    expect(fake.kinds()).toContain("release")
    expect(fake.session.state().holder).toBeUndefined()
  })

  test("Stop releases input before aborting only the holder and fails queued computer calls", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    const next = fake.request(NEXT, true)
    const queued = fake.session.acquire(next.body, next.key).catch((error) => error)
    await flush()
    expect(fake.session.state().queue).toHaveLength(1)
    const start = fake.log.length
    const at = fake.time.now()
    await fake.session.stop()
    expect(await queued).toMatchObject({ code: "stopped", message: "The user stopped Vector Hands." })
    expect(fake.state.aborts.map((entry) => entry.scope.rootSessionID)).toEqual([ROOT.rootSessionID])
    expect(fake.state.activeGrants.size).toBe(0)
    const stopped = fake.log.slice(start)
    expect(stopped.findIndex((entry) => entry.kind === "release")).toBeLessThan(
      stopped.findIndex((entry) => entry.kind === "abort"),
    )
    expect(stopped.findIndex((entry) => entry.kind === "cancel")).toBeLessThan(
      stopped.findIndex((entry) => entry.kind === "abort"),
    )
    expect(stopped.findIndex((entry) => entry.kind === "abort")).toBeLessThan(
      stopped.findIndex((entry) => entry.kind === "grant-end"),
    )
    expect(stopped.find((entry) => entry.kind === "release")!.at - at).toBeLessThanOrEqual(100)
    expect(fake.session.state().queue).toEqual([])
  })

  test("a stopped conversation cannot take the computer again until the person writes there", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    const wrote = 1_700_000_000_000 + fake.time.now()
    fake.time.advance(1000)
    // The engine may not have heard the abort, or its answer comes late: the same turn then goes on.
    fake.state.abortFails = true
    await fake.session.stop()
    const take = (asked: number, scope = ROOT) => {
      const call = fake.request(scope)
      return fake.session.acquire({ ...call.body, asked }, call.key).catch((error) => error)
    }
    expect(await take(wrote)).toMatchObject({ code: "stopped", message: "The user stopped Vector Hands." })
    // Not by its next step, and not after the turn ended either: a helper that finishes late wakes it by itself.
    await fake.session.observe(status(ROOT.rootSessionID, "busy"))
    expect(await take(wrote)).toMatchObject({ code: "stopped" })
    await fake.session.observe(status(ROOT.rootSessionID, "idle"))
    expect(await take(wrote + 999)).toMatchObject({ code: "stopped" })
    // Another conversation is not concerned, and a new message there takes the computer as always.
    const other = await take(wrote, NEXT)
    expect(other).toHaveProperty("lease")
    await fake.session.release({ ...NEXT, lease: (other as { lease: number }).lease })
    expect(await take(wrote + 1001)).toHaveProperty("lease")
  })

  for (const how of ["esc", "chord", "timeout"] as const)
    test(`the same after ${how === "timeout" ? "thirty minutes paused" : how}`, async () => {
      const fake = fixture()
      const scope = await fake.acquire()
      await fake.session.beforeStep(scope)
      const asked = 1_700_000_000_000 + fake.time.now()
      if (how === "timeout") {
        await fake.session.pause("button")
        await fake.advance(30 * 60_000, scope)
      }
      if (how !== "timeout") fake.session.helperEvent({ event: "stop", by: how })
      await flush()
      expect(fake.session.state().phase).toBe("stopped")
      const call = fake.request(ROOT)
      const again = fake.session.acquire({ ...call.body, asked }, call.key)
      await expect(again).rejects.toMatchObject({ code: "stopped" })
    })

  test("Stop says whether the engine heard it", async () => {
    const fake = fixture()
    expect(await fake.session.stop()).toBe(true)
    await fake.acquire()
    expect(await fake.session.stop()).toBe(true)
    await fake.acquire()
    fake.state.abortFails = true
    expect(await fake.session.stop()).toBe(false)
    expect(fake.session.state().phase).toBe("stopped")
  })

  for (const how of ["Esc", "the shortcut", "a long pause", "the banner"] as const)
    test(`${how}: a Stop that the engine did not hear is said, and input stays stopped`, async () => {
      const fake = fixture()
      const scope = await fake.acquire()
      await fake.session.beforeStep(scope)
      fake.state.abortFails = true
      if (how === "Esc") fake.session.helperEvent({ event: "stop", by: "esc" })
      if (how === "the shortcut") fake.session.helperEvent({ event: "stop", by: "chord" })
      if (how === "the banner") void fake.session.stop()
      if (how === "a long pause") {
        await fake.session.pause("button")
        await fake.advance(30 * 60_000, scope)
      }
      await flush()
      expect(fake.session.state()).toMatchObject({ phase: "stopped", problem: "turn_running" })
      expect(fake.session.state().holder).toBeUndefined()
      expect(fake.state.visible).toBe(true)
      expect(fake.state.unheard).toEqual([ROOT.rootSessionID])
      fake.time.advance(2000)
      fake.time.advance(Computer.LIMITS.overlayFadeMs)
      expect(fake.session.state().problem).toBeUndefined()
      expect(fake.state.visible).toBe(false)
    })

  test("the engine's late refusal is said again after the banner has gone, but never over the next run", async () => {
    const late = async (next: boolean) => {
      const fake = fixture()
      await fake.acquire()
      const answer = Promise.withResolvers<void>()
      fake.state.abortWait = answer.promise
      const stopping = fake.session.stop()
      fake.time.advance(2000)
      fake.time.advance(Computer.LIMITS.overlayFadeMs)
      expect(fake.session.state().phase).toBe("ready")
      if (next) await fake.acquire(NEXT)
      answer.reject(new Error("timeout"))
      expect(await stopping).toBe(false)
      await flush()
      // Said about the conversation that was stopped, also while another one works.
      expect(fake.state.unheard).toEqual([ROOT.rootSessionID])
      return fake.session.state()
    }
    expect(await late(false)).toMatchObject({ phase: "stopped", problem: "turn_running" })
    const next = await late(true)
    expect(next.holder?.sessionID).toBe(NEXT.rootSessionID)
    expect(next.problem).toBeUndefined()
  })

  test("Stop in a conversation stops its input at once, and nobody else's", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    const wrote = 1_700_000_000_000 + fake.time.now()
    const next = fake.request(NEXT, true)
    const waiting = fake.session.acquire(next.body, next.key)
    await flush()
    // Another conversation's Stop changes nothing here.
    fake.session.stopConversation("ses_elsewhere")
    expect(fake.session.state().holder?.sessionID).toBe(ROOT.rootSessionID)
    const start = fake.log.length
    fake.session.stopConversation(ROOT.rootSessionID)
    expect(fake.log.slice(start).map((entry) => entry.kind)).toContain("release")
    // The conversation ends its own turn, and the one that waited goes on.
    expect(fake.state.aborts).toEqual([])
    expect(await waiting).toHaveProperty("lease")
    expect(fake.session.state().holder?.sessionID).toBe(NEXT.rootSessionID)
    // The engine did not hear it: the same turn still gets no computer.
    const call = fake.request(ROOT)
    await expect(fake.session.acquire({ ...call.body, asked: wrote }, call.key)).rejects.toMatchObject({
      code: "stopped",
    })
  })

  for (const gone of ["its turn ended", "the engine exited", "the engine is out of reach"] as const)
    test(`a failed abort says nothing untrue after ${gone}`, async () => {
      const fake = fixture()
      await fake.acquire()
      const answer = Promise.withResolvers<void>()
      fake.state.abortWait = answer.promise
      const stopping = fake.session.stop()
      if (gone === "its turn ended") await fake.session.observe(status(ROOT.rootSessionID, "idle"))
      if (gone === "the engine exited") fake.session.engineExit()
      if (gone === "the engine is out of reach") fake.session.disconnect()
      answer.reject(new Error("timeout"))
      await stopping
      await flush()
      expect(fake.session.state().problem).toBeUndefined()
      // Out of reach, the turn may still be running: said by the notification, not by a banner over nothing.
      expect(fake.state.unheard).toEqual(gone === "the engine is out of reach" ? [ROOT.rootSessionID] : [])
    })

  for (const how of ["the person wrote there again", "the conversation was deleted"] as const)
    test(`a late refusal of a Stop is not said once ${how}`, async () => {
      const fake = fixture()
      await fake.acquire()
      const answer = Promise.withResolvers<void>()
      fake.state.abortWait = answer.promise
      const stopping = fake.session.stop()
      fake.time.advance(1)
      if (how === "the person wrote there again") await fake.acquire()
      if (how === "the conversation was deleted")
        await fake.session.observe({
          directory: ROOT.directory,
          payload: { type: "session.deleted", properties: { sessionID: ROOT.rootSessionID } },
        })
      answer.reject(new Error("timeout"))
      await stopping
      await flush()
      expect(fake.state.unheard).toEqual([])
      expect(fake.session.state().problem).toBeUndefined()
    })

  test("a run the person ended at a question says stopped, and one that Vector finished says done", async () => {
    for (const stopped of [true, false]) {
      const fake = fixture()
      const scope = await fake.acquire()
      await fake.session.release(scope, stopped)
      expect(fake.session.state().phase).toBe(stopped ? "stopped" : "done")
      expect(fake.state.visible).toBe(true)
    }
  })

  test("a helper that ends stops the turn, and a failed abort is said unless the turn ended", async () => {
    for (const ended of [false, true]) {
      const fake = fixture()
      await fake.acquire()
      const answer = Promise.withResolvers<void>()
      fake.state.abortWait = answer.promise
      fake.session.helperEvent({ v: 1, event: "exit", code: 1 })
      expect(fake.state.aborts).toHaveLength(1)
      if (ended) await fake.session.observe(status(ROOT.rootSessionID, "idle"))
      answer.reject(new Error("timeout"))
      await flush()
      expect(fake.state.unheard).toEqual(ended ? [] : [ROOT.rootSessionID])
    }
  })

  test("Stop in a conversation counts between two computer calls and between busy and the wait", async () => {
    const fake = fixture()
    const wrote = 1_700_000_000_000 + fake.time.now()
    const take = (asked: number | undefined, scope = ROOT, wait = false) => {
      const call = fake.request(scope, wait)
      return fake.session.acquire({ ...call.body, asked }, call.key).catch((error) => error)
    }
    fake.time.advance(1)
    // The turn reads files at the moment: it neither has the computer nor waits for it.
    fake.session.stopConversation(ROOT.rootSessionID)
    expect(await take(wrote)).toMatchObject({ code: "stopped" })
    // The same conversation from another folder, or after its history was shortened, is the same turn.
    expect(await take(wrote, { ...ROOT, directory: NEXT.directory })).toMatchObject({ code: "stopped" })
    expect(await take(undefined)).toMatchObject({ code: "stopped" })
    fake.time.advance(1)
    expect(await take(1_700_000_000_000 + fake.time.now())).toHaveProperty("lease")

    expect(await take(wrote, NEXT)).toMatchObject({ code: "busy" })
    fake.time.advance(1)
    fake.session.stopConversation(NEXT.rootSessionID)
    expect(await take(wrote, NEXT, true)).toMatchObject({ code: "stopped" })
    expect(fake.session.state().queue).toEqual([])
  })

  test("once the person wrote again, a turn whose history was shortened keeps the computer", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.stop()
    fake.time.advance(1)
    const call = fake.request(ROOT)
    const asked = 1_700_000_000_000 + fake.time.now()
    const again = await fake.session.acquire({ ...call.body, asked }, call.key)
    expect(again).toHaveProperty("lease")
    await fake.session.release({ ...scope, lease: (again as { lease: number }).lease })
    const late = fake.request(ROOT)
    expect(await fake.session.acquire({ ...late.body, asked: undefined }, late.key)).toHaveProperty("lease")
  })

  const lose: Record<string, (fake: ReturnType<typeof fixture>, scope: SessionScope) => void | Promise<void>> = {
    "its turn ends": (fake) => fake.session.observe(status(ROOT.rootSessionID, "idle")),
    "it gives the computer back": (fake, scope) => fake.session.release(scope),
    "the engine falls silent": (fake) => fake.advance(11_000),
    "the engine's events drop and come back": (fake) => {
      fake.session.disconnect()
      return fake.session.observe({ payload: { type: "server.connected", properties: {} } })
    },
  }
  for (const [how, end] of Object.entries(lose))
    test(`what the person took over stays theirs when ${how}, until they write again`, async () => {
      const fake = fixture()
      const wrote = 1_700_000_000_000 + fake.time.now()
      const take = (asked: number, scope = ROOT) => {
        const call = fake.request(scope, true)
        return fake.session.acquire({ ...call.body, asked }, call.key).catch((error) => error)
      }
      const scope = await fake.acquire()
      await fake.session.beforeStep(scope)
      const waiting = take(wrote, NEXT)
      await flush()
      fake.time.advance(1)
      await fake.session.pause("input")
      await end(fake, scope)
      await fake.advance(3_000)
      // Nobody in the line gets the mouse in the person's hand, and a late helper that wakes the turn does not either.
      expect(await waiting).toMatchObject({ code: "stopped" })
      expect(await take(wrote)).toMatchObject({ code: "stopped" })
      expect(fake.session.state().holder).toBeUndefined()
      expect(await take(1_700_000_000_000 + fake.time.now())).toHaveProperty("lease")
    })

  test("a message written after Take over counts when the run ends only later, and Resume clears the hold", async () => {
    const fake = fixture()
    const take = (asked: number) => {
      const call = fake.request(ROOT)
      return fake.session.acquire({ ...call.body, asked }, call.key).catch((error) => error)
    }
    const scope = await fake.acquire()
    await fake.session.pause("button")
    fake.time.advance(5)
    const wrote = 1_700_000_000_000 + fake.time.now()
    fake.time.advance(5)
    await fake.session.release(scope)
    const again = await take(wrote)
    expect(again).toHaveProperty("lease")
    await fake.session.pause("button")
    await fake.session.resume()
    await fake.session.release({ ...scope, lease: (again as { lease: number }).lease })
    expect(await take(wrote)).toHaveProperty("lease")
  })

  test("Stop in a conversation that waits for the computer takes it out of the line", async () => {
    const fake = fixture()
    await fake.acquire()
    const next = fake.request(NEXT, true)
    const waiting = fake.session.acquire(next.body, next.key).catch((error) => error)
    await flush()
    fake.session.stopConversation(NEXT.rootSessionID)
    expect(await waiting).toMatchObject({ code: "stopped" })
    expect(fake.session.state().holder?.sessionID).toBe(ROOT.rootSessionID)
  })

  test("a run that ends without its Stop shortcut keeps the reason until the ended state is cleared", async () => {
    const fake = fixture()
    await fake.acquire()
    await fake.session.stop("stopped", "stop_shortcut")
    expect(fake.session.state()).toMatchObject({ phase: "stopped", problem: "stop_shortcut" })
    expect(fake.session.state().holder).toBeUndefined()
    fake.time.advance(2000)
    fake.time.advance(Computer.LIMITS.overlayFadeMs)
    expect(fake.session.state().problem).toBeUndefined()
    await fake.acquire()
    await fake.session.stop()
    expect(fake.session.state().problem).toBeUndefined()
  })

  for (const event of ["lock-screen", "suspend"] as const)
    test(`a second ${event} while Resume is still under way keeps the run paused`, async () => {
      const fake = fixture()
      const scope = await fake.acquire()
      await fake.session.beforeStep(scope)
      fake.session.powerEvent(event)
      await flush()
      fake.session.powerEvent(event === "suspend" ? "resume" : "unlock-screen")
      const ending = deferred()
      fake.state.endWait = ending.promise
      const resuming = fake.session.resume().catch((error) => error)
      await flush()
      fake.session.powerEvent(event)
      await flush()
      ending.resolve()
      expect(await resuming).toMatchObject({ code: "stopped" })
      expect(fake.session.state().phase).toBe("paused")
      fake.session.powerEvent(event === "suspend" ? "resume" : "unlock-screen")
      await expect(fake.session.beforeStep(scope)).rejects.toMatchObject({ code: "paused" })
    })

  test("pressing Take over again while Resume is still under way keeps the run paused", async () => {
    const fake = fixture()
    await fake.session.beforeStep(await fake.acquire())
    await fake.session.pause("button")
    const ending = deferred()
    fake.state.endWait = ending.promise
    const resuming = fake.session.resume().catch((error) => error)
    await flush()
    void fake.session.pause("button")
    ending.resolve()
    expect(await resuming).toMatchObject({ code: "stopped" })
    expect(fake.session.state().phase).toBe("paused")
  })

  test("a run that ends at once never publishes itself as still holding the computer", async () => {
    const fake = fixture()
    await fake.acquire()
    const seen: (string | undefined)[] = []
    fake.session.subscribe((state) => seen.push(state.holder?.sessionID))
    await fake.session.stop("stopped", "stop_shortcut")
    expect(seen.every((holder) => holder === undefined)).toBe(true)
  })

  test("stop-session fails one queued call while another waits and the holder keeps working", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    const first = fake.request(NEXT, true)
    const other = { rootSessionID: "root-c", sessionID: "child-c", directory: "/work/project-c" }
    const second = fake.request(other, true)
    const dropped = fake.session.acquire(first.body, first.key).catch((error) => error)
    const kept = fake.session.acquire(second.body, second.key).catch((error) => error)
    await flush()
    await fake.session.stopSession(NEXT.sessionID)
    expect(await dropped).toMatchObject({ code: "stopped" })
    expect(fake.session.state()).toMatchObject({ phase: "working", holder: { sessionID: ROOT.rootSessionID } })
    expect(fake.session.state().queue.map((entry) => entry.sessionID)).toEqual([other.rootSessionID])
    expect(fake.state.aborts).toEqual([])
    await fake.session.stop()
    expect(await kept).toMatchObject({ code: "stopped" })
  })

  test("a waiting conversation that was stopped does not come back by itself, and a late Stop says so", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    const next = fake.request(NEXT, true)
    const asked = 1_700_000_000_000 + fake.time.now()
    const waiting = fake.session.acquire({ ...next.body, asked }, next.key).catch((error) => error)
    await flush()
    fake.time.advance(10)
    expect(await fake.session.stopSession(NEXT.rootSessionID)).toBe(true)
    expect(await waiting).toMatchObject({ code: "stopped" })
    const again = fake.request(NEXT, true)
    await expect(fake.session.acquire({ ...again.body, asked }, again.key)).rejects.toMatchObject({ code: "stopped" })
    expect(await fake.session.stopSession(NEXT.rootSessionID)).toBe(false)
    // It keeps its own turn, and the holder keeps the computer.
    expect(fake.state.aborts).toEqual([])
    expect(fake.session.state()).toMatchObject({ phase: "working", holder: { sessionID: ROOT.rootSessionID } })
  })

  test("root idle releases the lock to the queued root; child idle does not", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    await fake.session.observe(status(ROOT.rootSessionID, "busy"))
    const next = fake.request(NEXT, true)
    const queued = fake.session.acquire(next.body, next.key).catch((error) => error)
    await flush()
    await fake.session.observe(status(ROOT.sessionID, "idle"))
    expect(fake.session.state().holder?.sessionID).toBe(ROOT.rootSessionID)
    await fake.session.observe(status(ROOT.rootSessionID, "idle"))
    await fake.advance(2000)
    await fake.advance(400)
    const result = await queued
    expect(result).toHaveProperty("lease")
    expect(fake.session.state().holder?.sessionID).toBe(NEXT.rootSessionID)
    expect(fake.state.aborts).toEqual([])
  })
})

describe("pause, physical presence and power", () => {
  test("a normal release shows Done for two seconds, then fades for 400 ms", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    await fake.session.release(scope)
    expect(fake.session.state().phase).toBe("done")
    expect(fake.state.visible).toBe(true)
    await fake.advance(1999)
    expect(fake.kinds()).not.toContain("fade")
    await fake.advance(1)
    expect(fake.kinds()).toContain("fade")
    await fake.advance(399)
    expect(fake.state.visible).toBe(true)
    await fake.advance(1)
    expect(fake.state.visible).toBe(false)
    expect(fake.state.aborts).toEqual([])
  })
  test("thirty minutes paused stops the run even while exact heartbeats continue", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    await fake.session.pause("button")
    await fake.advance(30 * 60_000 - 1, scope)
    expect(fake.session.state().phase).toBe("paused")
    await fake.advance(1)
    expect(fake.session.state().phase).toBe("stopped")
    expect(fake.state.aborts).toEqual([{ scope, reason: "timeout" }])
    expect(fake.state.activeGrants.size).toBe(0)
  })

  test("smoke interval callbacks queued before helper loss handle the actual retired lease refusal", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    const current = () => {
      const state = fake.session.state()
      return state.lease === scope.lease && state.holder?.sessionID === scope.rootSessionID
    }
    const pending = computerSmokeHeartbeat(() => fake.session.heartbeat(scope), current)
    fake.session.helperEvent({ event: "exit" })
    await pending
    expect(fake.session.state().holder).toBeUndefined()
    expect(fake.state.visible).toBe(false)
    expect(fake.state.activeGrants.size).toBe(0)
    // Another already-due interval after retirement follows the same actual controller boundary.
    await computerSmokeHeartbeat(() => fake.session.heartbeat(scope), current)

    const active = fixture()
    const live = await active.acquire()
    let failure: unknown
    try {
      await computerSmokeHeartbeat(
        () => active.session.heartbeat({ ...live, lease: live.lease + 1 }),
        () => active.session.state().lease === live.lease && !!active.session.state().holder,
      )
    } catch (error) {
      failure = error
    }
    expect(failure).toBeInstanceOf(Error)
    expect(failure).toMatchObject({ code: "stopped" })
    expect(active.session.state().holder).toBeDefined()
  })

  test("helper dependency loss retires the exact lease, grants and overlays without restart", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    fake.session.helperEvent({ event: "exit", code: 1 })
    await flush()
    expect(fake.session.state()).toMatchObject({ phase: "ready" })
    expect(fake.session.state().holder).toBeUndefined()
    expect(fake.state.visible).toBe(false)
    expect(fake.state.activeGrants.size).toBe(0)
    expect(fake.state.aborts).toEqual([{ scope, reason: "stopped" }])
    await expect(fake.session.beforeStep(scope)).rejects.toMatchObject({ code: "stopped" })
    await fake.advance(20_000, scope)
    expect(fake.kinds()).not.toContain("helper-resume")
    expect(fake.state.begins).toHaveLength(1)
  })

  test("a new explicit task recovers a crashed helper once after the old run stops", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    fake.state.helperLatched = true
    fake.session.helperEvent({ event: "exit", code: 1 })
    await flush()
    expect(fake.session.state()).toMatchObject({ phase: "ready" })
    await fake.advance(20_000, scope)
    expect(fake.kinds()).not.toContain("helper-resume")
    await fake.session.stop()
    const start = fake.log.length
    const next = await fake.acquire(NEXT)
    await fake.session.beforeStep(next)
    expect(
      fake.log
        .slice(start)
        .map((entry) => entry.kind)
        .filter((kind) => kind === "helper-resume" || kind === "hello"),
    ).toEqual(["helper-resume", "hello"])
    expect(fake.state.helperLatched).toBe(false)
    expect((await fake.acquire(NEXT)).lease).toBe(next.lease)
    expect(fake.kinds().filter((kind) => kind === "helper-resume")).toHaveLength(1)
    expect(fake.session.state()).toMatchObject({ phase: "working", holder: { sessionID: NEXT.rootSessionID } })
  })

  test("helper loss during pending acquisition rejects the candidate and every queued request", async () => {
    const fake = fixture()
    const hello = deferred()
    fake.state.helloWait = hello.promise
    const first = fake.request(ROOT, true)
    const second = fake.request(NEXT, true)
    const pending = fake.session.acquire(first.body, first.key).catch((error) => error)
    const queued = fake.session.acquire(second.body, second.key).catch((error) => error)
    await flush()
    expect(fake.kinds().filter((kind) => kind === "hello")).toHaveLength(1)
    fake.session.helperEvent({ event: "exit", code: 1 })
    expect(await pending).toMatchObject({ code: "stopped" })
    expect(await queued).toMatchObject({ code: "stopped" })
    hello.resolve()
    await flush()
    expect(fake.session.state().holder).toBeUndefined()
    expect(fake.session.state().queue).toEqual([])
    expect(fake.state.activeGrants.size).toBe(0)
    expect(fake.state.visible).toBe(false)
    expect(fake.kinds()).not.toContain("helper-resume")
    expect(fake.state.begins).toHaveLength(0)
  })

  test("helper dependency loss rejects queued work before any successor can inherit approval", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    const queued = fake.request(NEXT, true)
    const waiting = fake.session.acquire(queued.body, queued.key).catch((error) => error)
    fake.session.helperEvent({ event: "exit", code: 1 })
    expect(await waiting).toMatchObject({ code: "stopped" })
    await flush()
    expect(fake.state.begins).toHaveLength(1)
    expect(fake.state.activeGrants.size).toBe(0)
    expect(fake.state.visible).toBe(false)
    expect(fake.session.state().queue).toEqual([])
    await expect(fake.session.beforeStep(scope)).rejects.toMatchObject({ code: "stopped" })
  })

  test("an intentional permission replacement keeps its paused task UI and still needs Resume", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    fake.state.refreshing = true
    fake.session.helperEvent({ event: "exit" })
    fake.state.refreshing = false
    await flush()
    expect(fake.session.state()).toMatchObject({ phase: "paused", pause: "helper" })
    expect(fake.state.visible).toBe(true)
    await expect(fake.session.beforeStep(scope)).rejects.toMatchObject({ code: "paused" })
    expect(fake.kinds()).not.toContain("helper-resume")
  })

  test("a helper that cannot recover pauses at once, and only Resume starts a fresh one", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    const first = fake.session.nativePhase(scope)
    fake.state.replaces = true
    fake.state.breakHelper!()
    expect(fake.session.state()).toMatchObject({ phase: "paused", pause: "helper", problem: "helper_restart" })
    await flush()
    expect(await fake.session.beforeStep(scope).catch((error) => error)).toMatchObject({ code: "paused" })
    expect(fake.kinds()).not.toContain("helper-resume")
    expect(fake.state.begins).toHaveLength(1)
    const ends = fake.kinds().filter((kind) => kind === "end").length
    await fake.session.resume()
    expect(fake.session.state().phase).toBe("working")
    expect(fake.session.state().problem).toBeUndefined()
    expect(fake.session.state().holder?.sessionID).toBe(scope.rootSessionID)
    expect(fake.kinds().filter((kind) => kind === "helper-resume")).toHaveLength(1)
    // The old process's session is gone with it; a new one begins, with a phase no earlier frame belongs to.
    expect(fake.kinds().filter((kind) => kind === "end")).toHaveLength(ends)
    expect(fake.state.begins).toHaveLength(2)
    expect(fake.session.nativePhase(scope).phaseRevision).toBeGreaterThan(first.phaseRevision)
  })

  test("a broken helper found while already paused still needs a fresh one, also for the next task", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    await fake.session.pause("button")
    fake.state.breakHelper!()
    expect(fake.session.state()).toMatchObject({ phase: "paused", problem: "helper_restart" })
    await fake.session.stop()
    expect(fake.session.state().problem).toBeUndefined()
    expect(fake.kinds()).not.toContain("helper-resume")
    fake.state.replaces = true
    await fake.acquire(NEXT)
    expect(fake.kinds().filter((kind) => kind === "helper-resume")).toHaveLength(1)
  })

  test("a helper that breaks while Resume is under way keeps the task paused and says why", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    await fake.session.pause("button")
    await flush()
    const ending = Promise.withResolvers<void>()
    fake.state.endWait = ending.promise
    const resumed = fake.session.resume().catch((error) => error)
    await flush()
    fake.state.breakHelper!()
    ending.resolve()
    expect(await resumed).toBeInstanceOf(Error)
    expect(fake.session.state()).toMatchObject({ phase: "paused", problem: "helper_restart" })
    expect(fake.state.begins).toHaveLength(1)
  })

  test("recover replaces the broken helper and stays paused", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    fake.state.replaces = true
    fake.state.breakHelper!()
    await fake.session.recover()
    expect(fake.session.state()).toMatchObject({ phase: "paused", pause: "helper" })
    expect(fake.session.state().problem).toBeUndefined()
    expect(fake.state.begins).toHaveLength(1)
    await fake.session.recover()
    expect(fake.kinds().filter((kind) => kind === "helper-resume")).toHaveLength(1)
  })

  test("lost detection and secure input pause foreground input immediately", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    fake.session.helperEvent({ event: "input_detection", alive: false, reason: "tap_disabled" })
    await flush()
    expect(fake.session.state()).toMatchObject({ phase: "paused", pause: "detection" })
    fake.session.helperEvent({ event: "input_detection", alive: true })
    await fake.session.resume()
    await fake.session.beforeStep(scope)
    fake.session.helperEvent({ event: "input_detection", alive: false, reason: "secure_input", holder: "Notes" })
    await flush()
    expect(fake.session.state()).toMatchObject({ phase: "paused", pause: "secure_input", secureInputHolder: "Notes" })
    expect(fake.kinds()).toContain("release")
  })

  for (const event of ["lock-screen", "screen-saver-started", "suspend", "user-did-resign-active"] as const)
    test(`${event} pauses and unlock never resumes it`, async () => {
      const fake = fixture()
      const scope = await fake.acquire()
      await fake.session.beforeStep(scope)
      await fake.session.powerEvent(event)
      expect(fake.session.state()).toMatchObject({
        phase: "paused",
        pause: event === "lock-screen" || event === "screen-saver-started" ? "locked" : "suspend",
      })
      await fake.session.powerEvent("unlock-screen")
      expect(fake.session.state().phase).toBe("paused")
      expect(fake.state.activeBlockers.size).toBe(0)
    })

  test("Resume with a question still open succeeds and shows it again, and nothing is done before the answer", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    await fake.session.pause("button")
    const ask = {
      requestID: "per_1",
      directory: ROOT.directory,
      kind: "app",
      title: "Vector Hands wants to use Notes",
      canAlways: false,
      shownAt: 1,
    } as const
    fake.session.subscribe((state) => {
      if (state.phase === "working" && !state.ask) void fake.session.transition("asking", ask).catch(() => {})
    })
    await fake.session.resume()
    expect(fake.session.state()).toMatchObject({ phase: "asking", ask: { requestID: "per_1" } })
    await expect(fake.session.beforeStep(scope)).rejects.toMatchObject({ code: "paused" })
  })

  for (const phase of ["working", "asking", "handoff", "paused"] as const)
    test(`a changed Stop shortcut works at once while ${phase}`, async () => {
      const fake = fixture()
      const scope = await fake.acquire()
      await fake.session.beforeStep(scope)
      if (phase === "paused") await fake.session.pause("button")
      if (phase === "asking" || phase === "handoff") await fake.session.transition(phase)
      const before = fake.state.published.length
      fake.prefs.stopChord = "Command+Shift+K"
      await fake.session.refreshSettings()
      // Main registers the shortcut again whenever the controller publishes a state.
      expect(fake.state.published.slice(before).at(-1)).toMatchObject({ phase, stopChord: "Command+Shift+K" })
      expect(fake.state.views.at(-1)).toMatchObject({ phase, stopChord: "Command+Shift+K" })
    })

  test("waking up does not count as unlocking", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    fake.session.powerEvent("lock-screen")
    fake.session.powerEvent("suspend")
    fake.session.powerEvent("resume")
    await flush()
    await expect(fake.session.resume()).rejects.toMatchObject({ code: "locked" })
    fake.session.powerEvent("user-did-become-active")
    await expect(fake.session.resume()).rejects.toMatchObject({ code: "locked" })
    fake.session.powerEvent("unlock-screen")
    await fake.session.resume()
    expect(fake.session.state().phase).toBe("working")
    // A computer without a password only sleeps and wakes.
    fake.session.powerEvent("suspend")
    await flush()
    fake.session.powerEvent("resume")
    await fake.session.resume()
    expect(fake.session.state().phase).toBe("working")
  })

  test("the helper's lock event pauses and its unlock does not resume", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    fake.session.helperEvent({ event: "locked", locked: true })
    await flush()
    expect(fake.session.state()).toMatchObject({ phase: "paused", pause: "locked" })
    fake.session.helperEvent({ event: "locked", locked: false })
    await flush()
    expect(fake.session.state().phase).toBe("paused")
  })

  for (const awayMinutesMax of [undefined, 1])
    test(`the ${awayMinutesMax ?? 30}-minute physical-presence ceiling is checked at the next step`, async () => {
      const fake = fixture({ policy: { awayMinutesMax } })
      const scope = await fake.acquire()
      await fake.session.beforeStep(scope)
      expect(fake.state.activeBlockers.size).toBe(1)
      const limit = (awayMinutesMax ?? 30) * 60_000
      await fake.advance(limit - 1, scope)
      await fake.session.beforeStep(scope)
      await fake.advance(1, scope)
      expect(fake.session.state().phase).toBe("working")
      expect(await fake.session.beforeStep(scope).catch((error) => error)).toMatchObject({ code: "paused" })
      expect(fake.session.state()).toMatchObject({ phase: "paused", pause: "away" })
      expect(fake.state.activeBlockers.size).toBe(0)
    })

  test("only real helper user-input evidence refreshes physical presence", async () => {
    const fake = fixture({ prefs: { mode: "background" }, policy: { awayMinutesMax: 1 } })
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    await fake.advance(40_000, scope)
    fake.session.helperEvent({ event: "user_input", kind: "pointer", dx: 1, dy: 0 })
    await fake.advance(40_000, scope)
    await fake.session.beforeStep(scope)
    expect(fake.session.state().phase).toBe("working")
    await fake.advance(20_000, scope)
    expect(await fake.session.beforeStep(scope).catch((error) => error)).toMatchObject({ code: "paused" })
    expect(fake.session.state().pause).toBe("away")
  })

  test("continuous user waiting releases the actual blocker at two minutes despite heartbeats", async () => {
    const fake = fixture()
    const scope = await fake.acquire()
    await fake.session.beforeStep(scope)
    await fake.session.transition("asking", {
      requestID: "ask-1",
      directory: ROOT.directory,
      kind: "app",
      title: "Use Notes?",
      canAlways: true,
      shownAt: 1_700_000_000_000 + fake.time.now(),
    })
    await fake.advance(120_000 - 1, scope)
    expect(fake.state.activeBlockers.size).toBe(1)
    await fake.advance(1, scope)
    expect(fake.state.activeBlockers.size).toBe(0)
  })

  for (const value of [{ prefs: { keepAwake: false } }, { policy: { keepAwake: false } }])
    test(`keep-awake respects ${"prefs" in value ? "user preference" : "company ceiling"}`, async () => {
      const fake = fixture(value)
      const scope = await fake.acquire()
      await fake.session.beforeStep(scope)
      expect(fake.state.activeBlockers.size).toBe(0)
      expect(fake.kinds()).not.toContain("blocker-start")
    })
})

test("the complete live step is safe and bounded even with a long app name", async () => {
  const fake = fixture()
  const scope = await fake.acquire()
  await fake.session.beforeStep(scope, {
    action: "click",
    app: { key: Computer.appKey(APP), name: "N".repeat(256) },
    target: { name: "L".repeat(80) },
    intent: "MODEL INTENT MUST NOT REACH THE BANNER",
  })
  const state = fake.session.state()
  expect(state.step?.startsWith("Clicking")).toBe(true)
  expect(state.step!.length).toBeLessThanOrEqual(256)
  expect(state.step).not.toContain("MODEL INTENT")
  expect(JSON.stringify(fake.state.published)).not.toContain("MODEL INTENT")
})

test("only one matching scoped legacy Hands reply refreshes native grants", async () => {
  const fake = fixture()
  const scope = await fake.acquire({ rootSessionID: "ses_root", sessionID: "ses_child", directory: ROOT.directory })
  await fake.session.beforeStep(scope)
  const appKey = Computer.appKey(APP)
  const metadata: Computer.AppAskMetadata = {
    action: "use_app",
    level: "interact",
    canAlways: true,
    target: {
      appName: APP.name,
      appKey,
      platform: "macos",
      publisher: "Apple Inc.",
      verified: true,
      category: "office",
      pid: APP.pid,
      path: APP.path,
    },
  }
  const event = (type: string, properties: unknown, directory = scope.directory): KeepAwakeEvent => ({
    directory,
    payload: { type, properties },
  })
  const ask = (id: string, permission = "computer_app", directory = scope.directory) =>
    event(
      "permission.asked",
      {
        id,
        sessionID: scope.sessionID,
        permission,
        patterns: [appKey],
        always: [appKey],
        metadata,
      },
      directory,
    )
  const reply = (id: string, sessionID = scope.sessionID, directory = scope.directory) =>
    event(
      "permission.replied",
      {
        sessionID,
        requestID: id,
        reply: "once",
      },
      directory,
    )
  const start = fake.log.length
  await fake.session.observe(ask("per_ordinary", "read"))
  await fake.session.observe(reply("per_ordinary"))
  await fake.session.observe(ask("per_mcp", "mcp__computer_app"))
  await fake.session.observe(reply("per_mcp"))
  const v2 = ask("per_v2")
  await fake.session.observe({ ...v2, payload: { ...v2.payload, type: "permission.v2.asked" } })
  const v2Reply = reply("per_v2")
  await fake.session.observe({ ...v2Reply, payload: { ...v2Reply.payload, type: "permission.v2.replied" } })
  await fake.session.observe(v2Reply)
  await fake.session.observe(reply("per_unobserved"))
  await fake.session.observe(ask("per_wrong_directory", "computer_app", NEXT.directory))
  await fake.session.observe(reply("per_wrong_directory"))
  const canonical = ask("per_hands")
  await fake.session.observe(canonical)
  await fake.session.observe(reply("per_other"))
  await fake.session.observe(reply("per_hands", "ses_other"))
  await fake.session.observe(reply("per_hands", scope.sessionID, NEXT.directory))
  const nativeWork = () =>
    fake.log.slice(start).filter((entry) => ["cancel", "release", "update", "approved-read"].includes(entry.kind))
  expect(nativeWork()).toEqual([])
  expect(fake.session.state().phase).toBe("working")
  const calculator: Computer.MacIdentity = { ...APP, bundleId: "com.apple.calculator", name: "Calculator", pid: 501 }
  fake.state.approved = [APP, calculator]
  await fake.session.observe(reply("per_hands"))
  expect(nativeWork().filter((entry) => entry.kind === "release")).toHaveLength(1)
  expect(fake.state.native).toMatchObject({ approved: [APP, calculator], paused: false })
  const completed = fake.log.length
  await fake.session.observe(reply("per_hands"))
  await fake.session.observe(canonical)
  await fake.session.observe(reply("per_hands"))
  expect(
    fake.log.slice(completed).filter((entry) => ["cancel", "release", "update", "approved-read"].includes(entry.kind)),
  ).toEqual([])
})

test("composed emoji step lines fit the wire's UTF-16 bound without splitting a character", async () => {
  const fake = fixture()
  const scope = await fake.acquire()
  for (const label of ["😀".repeat(20), `A${"😀".repeat(19)}`]) {
    await fake.session.beforeStep(scope, {
      action: "click",
      app: { key: Computer.appKey(APP), name: "😀".repeat(128) },
      target: { name: label },
    })
    const state = fake.session.state()
    expect(Schema.is(Computer.ComputerState)(state)).toBe(true)
    expect(state.step!.length).toBeLessThanOrEqual(256)
    expect(/\p{Cs}/u.test(state.step!)).toBe(false)
  }
})

test("an old native begin and delayed abort cannot close a successor's overlays or grants", async () => {
  const fake = fixture()
  const oldBegin = deferred()
  const oldAbort = deferred()
  fake.state.beginWait = oldBegin.promise
  fake.state.abortWait = oldAbort.promise
  const first = await fake.acquire()
  const abandoned = fake.session.beforeStep(first).catch((error) => error)
  await flush()
  expect(fake.state.begins).toHaveLength(1)
  const stopped = fake.session.stop()
  await flush()
  expect(fake.state.activeGrants.size).toBe(0)
  fake.state.beginWait = undefined
  const second = await fake.acquire(NEXT)
  const ready = fake.session.beforeStep(second)
  await flush()
  expect(fake.state.begins).toHaveLength(1)
  oldBegin.resolve()
  expect(await abandoned).toMatchObject({ code: "stopped" })
  await ready
  expect(fake.kinds().filter((kind) => ["begin", "end", "end-ack"].includes(kind))).toEqual([
    "begin",
    "end",
    "end-ack",
    "begin",
  ])
  oldAbort.resolve()
  await stopped
  const endCount = fake.kinds().filter((kind) => kind === "end").length
  await fake.advance(2400, second)
  expect(fake.session.state()).toMatchObject({ phase: "working", holder: { sessionID: NEXT.rootSessionID } })
  expect(fake.state.visible).toBe(true)
  expect(fake.state.activeGrants.has(NEXT.rootSessionID)).toBe(true)
  expect(fake.kinds().filter((kind) => kind === "end")).toHaveLength(endCount)
  expect(
    await Promise.resolve()
      .then(() => fake.session.heartbeat(first))
      .catch((error) => error),
  ).toMatchObject({ code: "stopped" })
  expect(
    await Promise.resolve()
      .then(() => fake.session.release(first))
      .catch((error) => error),
  ).toMatchObject({ code: "stopped" })
  expect(fake.session.state().holder?.sessionID).toBe(NEXT.rootSessionID)
})

// D20's two-second timer owns only this exact background typing wait, never a user pause or another lease.
test("a background typing wait inhibits immediately and only its newest token can continue", async () => {
  const fake = fixture({ prefs: { mode: "background" } })
  const scope = await fake.acquire()
  await fake.session.beforeStep(scope, { action: "type", app: { key: Computer.appKey(APP), name: APP.name } })
  const step = fake.session.state().step
  const offset = fake.log.length
  const first = fake.session.waitForInput(APP.name)!
  expect(first.scope).toEqual(scope)
  expect(fake.session.state()).toMatchObject({
    phase: "waiting",
    step: "Waiting while you type in “Notes”",
    escStops: false,
  })
  expect(fake.log.slice(offset).map((entry) => entry.kind)).toContain("cancel")
  expect(fake.log.slice(offset).map((entry) => entry.kind)).toContain("release")
  expect(fake.state.updates.at(-1)).toMatchObject({ paused: true, escStops: false })
  const second = fake.session.waitForInput(APP.name)!
  expect(await fake.session.continueAfterInput(first)).toBe(false)
  expect(fake.session.state().phase).toBe("waiting")
  expect(await fake.session.continueAfterInput(second)).toBe(true)
  expect(fake.session.state()).toMatchObject({ phase: "working", step })
  expect(fake.state.updates.at(-1)).toMatchObject({ paused: false })
  expect(await fake.session.continueAfterInput(second)).toBe(false)
})

for (const phase of ["paused", "asking", "handoff", "successor"] as const)
  test(`a background quiet token cannot resume ${phase}`, async () => {
    const fake = fixture({ prefs: { mode: "background" } })
    await fake.acquire()
    const token = fake.session.waitForInput(APP.name)!
    if (phase === "paused") await fake.session.pause("input")
    if (phase === "asking") await fake.session.transition("asking")
    if (phase === "handoff") await fake.session.transition("handoff")
    if (phase === "successor") {
      await fake.session.stop()
      await fake.acquire(NEXT)
    }
    const current = fake.session.state()
    expect(await fake.session.continueAfterInput(token)).toBe(false)
    expect(fake.session.state()).toEqual(current)
    if (phase !== "successor") expect(fake.session.waitForInput(APP.name)).toBeUndefined()
  })

test("foreground and unrelated waiting phases cannot become automatic typing waits", async () => {
  const foreground = fixture()
  await foreground.acquire()
  expect(foreground.session.waitForInput(APP.name)).toBeUndefined()
  const background = fixture({ prefs: { mode: "background" } })
  await background.acquire()
  await background.session.transition("waiting")
  expect(background.session.waitForInput(APP.name)).toBeUndefined()
})

test("a grant or same-mode refresh preserves the owned quiet-wait token while fencing native input", async () => {
  const fake = fixture({ prefs: { mode: "background" } })
  const scope = await fake.acquire()
  await fake.session.beforeStep(scope)
  const token = fake.session.waitForInput(APP.name)!
  const revision = fake.state.updates.at(-1)!.phaseRevision!
  await fake.session.updateGrants()
  await fake.session.setMode("background")
  expect(fake.state.updates.at(-1)!.phaseRevision).toBeGreaterThan(revision)
  expect(fake.session.state().phase).toBe("waiting")
  expect(await fake.session.continueAfterInput(token)).toBe(true)
  expect(fake.session.state().phase).toBe("working")
})

test("a mode change during typing wait offers explicit Resume instead of stranding a stale timer", async () => {
  const fake = fixture({ prefs: { mode: "background" } })
  await fake.acquire()
  const token = fake.session.waitForInput(APP.name)!
  await fake.session.setMode("foreground")
  expect(fake.session.state()).toMatchObject({ phase: "paused", pause: "button", mode: "foreground" })
  expect(await fake.session.continueAfterInput(token)).toBe(false)
  await fake.session.resume()
  expect(fake.session.state()).toMatchObject({ phase: "working", mode: "foreground" })
})

test("idle settings changes publish truthful Off and Ready without starting the helper", async () => {
  const fake = fixture()
  fake.prefs.enabled = false
  await fake.session.refreshSettings()
  expect(fake.session.state().phase).toBe("off")
  fake.prefs.enabled = true
  await fake.session.refreshSettings()
  expect(fake.session.state().phase).toBe("ready")
  expect(fake.state.begins).toEqual([])
  expect(fake.kinds()).not.toContain("hello")
})

test("turning Hands off revokes a physically paused holder without waiting for another step", async () => {
  const fake = fixture()
  const scope = await fake.acquire()
  await fake.session.beforeStep(scope)
  await fake.session.pause("input")
  fake.prefs.enabled = false
  await fake.session.refreshSettings()
  expect(fake.session.state().phase).toBe("stopped")
  expect(fake.state.activeGrants.size).toBe(0)
  expect(() => fake.session.scope(scope)).toThrow()
  expect(fake.state.aborts).toHaveLength(1)
})

test("synchronous native phase guards reject a pause and a successor before an OS write", async () => {
  const fake = fixture()
  const scope = await fake.acquire()
  await fake.session.beforeStep(scope)
  const phase = fake.session.nativePhase(scope)
  expect(() => fake.session.assertNativePhase(phase)).not.toThrow()
  await fake.session.pause("input")
  expect(() => fake.session.assertNativePhase(phase)).toThrow()
  await fake.session.stop()
  const next = await fake.acquire(NEXT)
  await fake.session.beforeStep(next)
  expect(() => fake.session.assertNativePhase(phase)).toThrow()
  expect(() => fake.session.assertNativePhase(fake.session.nativePhase(next))).not.toThrow()
})

test("the gate-checked current app stays last across native allowlist refreshes", async () => {
  const fake = fixture()
  const other = { ...APP, bundleId: "com.apple.TextEdit", name: "TextEdit", pid: 501 }
  fake.state.approved = [APP, other]
  const scope = await fake.acquire()
  await fake.session.beforeStep(scope)
  expect(fake.session.state().apps.at(-1)?.name).toBe("TextEdit")
  await fake.session.target(scope, APP)
  expect(fake.session.state().apps.at(-1)?.name).toBe("Notes")
  await fake.session.beforeStep(scope)
  expect(fake.session.state().apps.at(-1)?.name).toBe("Notes")
  await fake.session.target(scope, other)
  expect(fake.session.state().apps.at(-1)?.name).toBe("TextEdit")
  await fake.session.pause("input")
  expect(await fake.session.target(scope, APP).catch((error) => error)).toMatchObject({ code: "paused" })
  expect(fake.session.state().apps.at(-1)?.name).toBe("TextEdit")
})

test("actual session.deleted info stops only matching directory holders and queued conversations", async () => {
  const fake = fixture()
  const scope = await fake.acquire()
  const next = fake.request(NEXT, true)
  const queued = fake.session.acquire(next.body, next.key).catch((error) => error)
  await flush()
  await fake.session.observe({
    directory: NEXT.directory,
    payload: {
      type: "session.deleted",
      properties: { info: { id: ROOT.rootSessionID, directory: ROOT.directory } },
    },
  })
  expect(fake.session.state().holder?.sessionID).toBe(ROOT.rootSessionID)
  expect(fake.session.state().queue).toHaveLength(1)
  await fake.session.observe({
    directory: NEXT.directory,
    payload: {
      type: "session.deleted",
      properties: { info: { id: NEXT.rootSessionID, directory: NEXT.directory } },
    },
  })
  expect(await queued).toMatchObject({ code: "stopped" })
  expect(fake.session.state().queue).toEqual([])
  expect(fake.session.state().holder?.sessionID).toBe(ROOT.rootSessionID)
  await fake.session.observe({
    directory: ROOT.directory,
    payload: {
      type: "session.deleted",
      properties: { sessionID: NEXT.rootSessionID, info: { id: ROOT.rootSessionID, directory: ROOT.directory } },
    },
  })
  expect(fake.session.state().holder?.sessionID).toBe(ROOT.rootSessionID)
  await fake.session.observe({
    directory: ROOT.directory,
    payload: {
      type: "session.deleted",
      properties: { info: { id: ROOT.sessionID, parentID: ROOT.rootSessionID, directory: ROOT.directory } },
    },
  })
  expect(fake.session.state().holder).toBeUndefined()
  expect(() => fake.session.scope(scope)).toThrow()
  expect(fake.state.activeGrants.size).toBe(0)
})
