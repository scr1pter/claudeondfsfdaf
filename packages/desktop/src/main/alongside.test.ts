import { describe, expect, test } from "bun:test"
import { Computer } from "@vectordevai/schema/computer"
import { createRunSkin } from "./computer-overlay"
import { createAlongside, readAlongside, reopenedBounds, type AlongsideSaved } from "./alongside"

const BEFORE = { x: 100, y: 60, width: 1400, height: 900 }
const DOCKED = { x: 40, y: 60, width: 1180, height: 900 }
const NOTES = { x: 1010, y: 170, width: 520, height: 600 }

function state(patch: Partial<Computer.ComputerState> = {}): Computer.ComputerState {
  return {
    phase: "working",
    backend: "local-macos",
    mode: "background",
    apps: [{ key: "app:macos:com.apple.notes", name: "Notes" }],
    queue: [],
    escStops: false,
    stopChord: "Command+Shift+Escape",
    lease: 1,
    reduceMotion: false,
    ...patch,
  }
}

function fixture(patch: Partial<Parameters<typeof createAlongside>[0]> = {}) {
  const window = { bounds: { ...BEFORE }, normal: true, destroyed: false, moves: 0, normalAgain: [] as (() => void)[] }
  const store: { value?: AlongsideSaved; writes: (AlongsideSaved | undefined)[] } = { writes: [] }
  const asked: string[] = []
  const alongside = createAlongside({
    window: () => ({
      id: "main",
      isDestroyed: () => window.destroyed,
      isNormal: () => window.normal,
      getBounds: () => ({ ...window.bounds }),
      setBounds(bounds) {
        // The record is on disk before the window moves.
        if (window.moves === 0) expect(store.value).toEqual({ before: BEFORE, docked: DOCKED })
        window.moves++
        window.bounds = { ...bounds }
      },
      whenNormal: (callback) => void window.normalAgain.push(callback),
    }),
    target: async (current) => {
      asked.push(current.apps.at(-1)!.key)
      return NOTES
    },
    workArea: () => ({ x: 0, y: 25, width: 1600, height: 975 }),
    skin: () => "signature",
    saved: {
      read: () => store.value,
      write(_id, value) {
        store.value = value
        store.writes.push(value)
      },
    },
    ...patch,
  })
  return {
    window,
    store,
    asked,
    alongside,
    async state(patch: Partial<Computer.ComputerState> = {}) {
      alongside.state(state(patch))
      for (let index = 0; index < 5; index++) await Promise.resolve()
    },
  }
}

describe("createAlongside", () => {
  test("docks once on the first background work, stays through a pause and goes back when the run ends", async () => {
    for (const phase of ["done", "stopped", "ready", "off"] as const) {
      const f = fixture()
      await f.state()
      expect(f.window.bounds).toEqual(DOCKED)
      await f.state({ step: "Typing in Notes" })
      await f.state({ phase: "paused", pause: "button" })
      await f.state({ phase: "asking" })
      // The person signs in in the other app: Vector's window stays off it.
      await f.state({ phase: "handoff" })
      await f.state({ apps: [{ key: "app:macos:com.apple.mail", name: "Mail" }] })
      expect(f.asked).toHaveLength(1)
      expect(f.window.bounds).toEqual(DOCKED)
      await f.state({ phase })
      expect(f.window.bounds, phase).toEqual(BEFORE)
      expect(f.store.value).toBeUndefined()
      // A late word from the same run moves nothing any more.
      await f.state()
      expect(f.window.moves, phase).toBe(2)
    }
  })

  test("a new run docks again", async () => {
    const f = fixture()
    await f.state()
    await f.state({ lease: 2 })
    expect(f.window.moves).toBe(3)
    expect(f.window.bounds).toEqual(DOCKED)
    expect(f.store.value?.before).toEqual(BEFORE)
  })

  test("never in the foreground, in the classic look, or before an app is in use", async () => {
    const foreground = fixture()
    await foreground.state({ mode: "foreground" })
    const classic = fixture({ skin: () => "classic" })
    await classic.state()
    const early = fixture()
    await early.state({ apps: [] })
    await early.state({ phase: "waiting" })
    for (const f of [foreground, classic, early]) expect([f.asked, f.window.moves]).toEqual([[], 0])
    await early.state()
    expect(early.window.bounds).toEqual(DOCKED)
  })

  test("a look that changes during a run waits for the next one", async () => {
    const look: { skin: Computer.Appearance } = { skin: "classic" }
    const f = fixture({ skin: createRunSkin(() => look.skin) })
    await f.state()
    look.skin = "signature"
    await f.state({ step: "Typing in Notes" })
    expect(f.window.moves).toBe(0)
    await f.state({ lease: 2 })
    expect(f.window.bounds).toEqual(DOCKED)
  })

  test("a window the person moved stays theirs", async () => {
    const moved = fixture()
    await moved.state()
    moved.window.bounds = { ...DOCKED, x: 60 }
    await moved.state({ phase: "done" })
    expect(moved.window.bounds).toEqual({ ...DOCKED, x: 60 })
    expect(moved.store.value).toBeUndefined()
  })

  test("a window minimized or full screen when the run ends gets its size back when it shows again", async () => {
    const f = fixture()
    await f.state()
    f.window.normal = false
    await f.state({ phase: "done" })
    expect(f.window.bounds).toEqual(DOCKED)
    // Kept until then, so a quit meanwhile gives the size back too.
    expect(f.store.value?.before).toEqual(BEFORE)
    f.window.normal = true
    f.window.normalAgain.forEach((callback) => callback())
    expect(f.window.bounds).toEqual(BEFORE)
    expect(f.store.value).toBeUndefined()
  })

  test("a minimized window still gets its size back when the next run docks another window", async () => {
    const open = (id: string) => ({ id, bounds: { ...BEFORE }, normal: true, again: [] as (() => void)[] })
    const windows = { a: open("a"), b: open("b") }
    const front = { current: windows.a }
    const records = new Map<string, AlongsideSaved>()
    const f = fixture({
      window: () => {
        const window = front.current
        return {
          id: window.id,
          isDestroyed: () => false,
          isNormal: () => window.normal,
          getBounds: () => window.bounds,
          setBounds: (bounds) => void (window.bounds = bounds),
          whenNormal: (callback) => void window.again.push(callback),
        }
      },
      saved: {
        read: (id) => records.get(id),
        write: (id, value) => void (value ? records.set(id, value) : records.delete(id)),
      },
    })
    await f.state()
    windows.a.normal = false
    await f.state({ phase: "done" })
    front.current = windows.b
    await f.state({ lease: 2 })
    expect([windows.a.bounds, windows.b.bounds]).toEqual([DOCKED, DOCKED])
    windows.a.normal = true
    windows.a.again.forEach((callback) => callback())
    expect([windows.a.bounds, windows.b.bounds]).toEqual([BEFORE, DOCKED])
    await f.state({ lease: 2, phase: "done" })
    expect(windows.b.bounds).toEqual(BEFORE)
    expect(records.size).toBe(0)
  })

  test("nothing moves when the person took over, or was asked, while the app was looked up", async () => {
    for (const patch of [{ phase: "paused" }, { phase: "asking" }, { mode: "foreground" }] as const) {
      const lookups = [Promise.withResolvers<typeof NOTES>(), Promise.withResolvers<typeof NOTES>()]
      const pending = [...lookups]
      const f = fixture({ target: () => pending.shift()!.promise })
      await f.state()
      await f.state(patch)
      lookups[0]!.resolve(NOTES)
      await f.state(patch)
      expect(f.window.moves).toBe(0)
      // Back at work behind the windows, it looks again.
      await f.state()
      lookups[1]!.resolve(NOTES)
      await f.state()
      expect(f.window.bounds).toEqual(DOCKED)
    }
  })

  test("a quit puts it back, and a run that ended while the app was looked up moves nothing", async () => {
    const quit = fixture()
    await quit.state()
    quit.alongside.dispose()
    expect(quit.window.bounds).toEqual(BEFORE)
    await quit.state({ lease: 9 })
    expect(quit.window.moves).toBe(2)

    const late = Promise.withResolvers<typeof NOTES>()
    const ended = fixture({ target: () => late.promise })
    await ended.state()
    await ended.state({ phase: "stopped" })
    late.resolve(NOTES)
    await ended.state({ phase: "stopped" })
    expect(ended.window.moves).toBe(0)
    expect(ended.store.writes).toEqual([])
  })

  test("a failed lookup leaves the window alone and does not break the run", async () => {
    const f = fixture({ target: () => Promise.reject(new Error("helper stopped")) })
    await f.state()
    await f.state({ phase: "done" })
    expect(f.window.moves).toBe(0)
  })

  test("a window closed while docked keeps its record for the next time it opens", async () => {
    const f = fixture()
    await f.state()
    f.window.destroyed = true
    await f.state({ phase: "done" })
    expect(f.store.value).toEqual({ before: BEFORE, docked: DOCKED })
  })
})

describe("after a crash or a restart", () => {
  const store = (value: AlongsideSaved) => {
    const held = new Map([["main", value]])
    return {
      held,
      read: (id: string) => held.get(id),
      write: (id: string, next: AlongsideSaved | undefined) => void (next ? held.set(id, next) : held.delete(id)),
    }
  }
  const record = { before: BEFORE, docked: DOCKED }

  test("a window that closed docked opens at its old size, until its own file has that size", () => {
    const saved = store(record)
    // Opened maximized, the file keeps the docked size, so the next launch asks again.
    expect(reopenedBounds("main", DOCKED, saved)).toEqual(BEFORE)
    expect(reopenedBounds("main", DOCKED, saved)).toEqual(BEFORE)
    expect(reopenedBounds("main", BEFORE, saved)).toBeUndefined()
    expect(saved.held.size).toBe(0)
  })

  test("a window moved since keeps its place, and another window leaves the record alone", () => {
    const saved = store(record)
    expect(reopenedBounds("other", DOCKED, saved)).toBeUndefined()
    expect(saved.held.get("main")).toEqual(record)
    expect(reopenedBounds("main", { ...DOCKED, x: 90 }, saved)).toBeUndefined()
    expect(saved.held.size).toBe(0)
  })

  test("a damaged record counts as none", () => {
    expect(readAlongside(record)).toEqual(record)
    for (const value of [
      undefined,
      "x",
      {},
      { ...record, before: { ...BEFORE, width: 0 } },
      { ...record, docked: { ...DOCKED, x: "40" } },
    ])
      expect(readAlongside(value)).toBeUndefined()
  })
})
