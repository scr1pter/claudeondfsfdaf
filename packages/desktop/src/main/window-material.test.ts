import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test"
import type { BrowserWindow, WebContentsView } from "electron"
import type { WindowDesign } from "../preload/types"
import { setNativeView } from "./native-views"
import { createWindowMaterials, liteMachine, readDesign, resolveMaterial, type MaterialInput } from "./window-material"

const mac: MaterialInput = {
  platform: "darwin",
  release: "24.5.0",
  signature: true,
  translucent: true,
  reducedTransparency: false,
  highContrast: false,
  forcedColors: false,
  lite: false,
  nativeView: false,
}
const windows: MaterialInput = { ...mac, platform: "win32", release: "10.0.22631" }

describe("resolveMaterial", () => {
  test("a Mac has vibrancy, Windows 11 has Mica", () => {
    expect(resolveMaterial(mac)).toBe("vibrancy")
    expect(resolveMaterial(windows)).toBe("mica")
  })

  test("Windows has Mica from build 22621 on", () => {
    expect(resolveMaterial({ ...windows, release: "10.0.22621" })).toBe("mica")
    expect(resolveMaterial({ ...windows, release: "10.0.26100" })).toBe("mica")
    expect(resolveMaterial({ ...windows, release: "10.0.22620" })).toBe("solid")
    expect(resolveMaterial({ ...windows, release: "10.0.19045" })).toBe("solid")
  })

  test.each(["", "10.0", "10.0.x", "unknown"])("a Windows release of %p cannot be read, so it is solid", (release) => {
    expect(resolveMaterial({ ...windows, release })).toBe("solid")
  })

  test.each(["linux", "freebsd", ""])("the platform %p is solid", (platform) => {
    expect(resolveMaterial({ ...mac, platform })).toBe("solid")
    expect(resolveMaterial({ ...windows, platform })).toBe("solid")
  })

  test.each(["reducedTransparency", "highContrast", "forcedColors", "lite"] as const)(
    "%s is solid when it is on or cannot be read",
    (key) => {
      for (const value of [true, undefined]) {
        expect(resolveMaterial({ ...mac, [key]: value })).toBe("solid")
        expect(resolveMaterial({ ...windows, [key]: value })).toBe("solid")
      }
    },
  )

  test.each(["signature", "translucent"] as const)("%s is solid when it is off or cannot be read", (key) => {
    for (const value of [false, undefined]) {
      expect(resolveMaterial({ ...mac, [key]: value })).toBe("solid")
      expect(resolveMaterial({ ...windows, [key]: value })).toBe("solid")
    }
  })

  test("a native view in the window is solid on a Mac only", () => {
    expect(resolveMaterial({ ...mac, nativeView: true })).toBe("solid")
    expect(resolveMaterial({ ...mac, nativeView: undefined })).toBe("solid")
    expect(resolveMaterial({ ...windows, nativeView: true })).toBe("mica")
  })
})

test("a machine is lite with 4 cores or 4 GB, or when it does not say", () => {
  const gigabyte = 1024 ** 3
  expect(liteMachine(8, 16 * gigabyte)).toBe(false)
  expect(liteMachine(5, 4 * gigabyte + 1)).toBe(false)
  expect(liteMachine(4, 16 * gigabyte)).toBe(true)
  expect(liteMachine(8, 4 * gigabyte)).toBe(true)
  expect(liteMachine(0, 16 * gigabyte)).toBe(true)
  expect(liteMachine(8, NaN)).toBe(true)
})

test("a design is two plain booleans or nothing", () => {
  expect(readDesign({ signature: true, translucent: false, extra: 1 })).toEqual({ signature: true, translucent: false })
  for (const value of [undefined, null, "on", true, {}, { signature: true }, { signature: 1, translucent: true }])
    expect(readDesign(value)).toBeUndefined()
})

const on = { signature: true, translucent: true }
const solid = { signature: true, translucent: false }
const off = { signature: false, translucent: true }
const FAILED = [{}, -105, "", "oc://renderer/index.html", true]

/** A window that writes down what is done to it, in order; `events` are the ones the app listens to. */
function fakeWindow(calls: unknown[][]) {
  const events = new Map<string, ((...args: unknown[]) => void)[]>()
  const listen = (scope: string) => (event: string, fn: (...args: unknown[]) => void) => {
    const key = scope + event
    events.set(key, [...(events.get(key) ?? []), fn])
  }
  const once = (scope: string) => (event: string, fn: (...args: unknown[]) => void) => {
    const key = scope + event
    const first = (...args: unknown[]) => {
      events.set(
        key,
        events.get(key)!.filter((item) => item !== first),
      )
      fn(...args)
    }
    events.set(key, [...(events.get(key) ?? []), first])
  }
  const state = { fullScreen: false, destroyed: false, crashed: false }
  const record =
    (name: string) =>
    (...args: unknown[]) =>
      void calls.push([name, ...args])
  const win = {
    on: listen("window:"),
    once: once("window:"),
    isDestroyed: () => state.destroyed,
    isFullScreen: () => state.fullScreen,
    setVibrancy: record("vibrancy"),
    setBackgroundMaterial: record("mica"),
    setBackgroundColor: record("color"),
    setWindowButtonPosition: record("lights"),
    webContents: {
      on: listen("page:"),
      once: once("page:"),
      isDestroyed: () => state.destroyed,
      isCrashed: () => state.crashed,
      send: record("send"),
    },
  } as unknown as BrowserWindow
  return {
    win,
    state,
    emit: (event: string, ...args: unknown[]) => [...(events.get(event) ?? [])].forEach((fn) => fn(...args)),
  }
}

function setup(input: { platform?: string; release?: string; stored?: unknown; byDefault?: boolean } = {}) {
  const system = { reducedTransparency: false, highContrast: false, forcedColors: false, dark: true }
  const store = { value: input.stored, writes: [] as (WindowDesign | undefined)[], full: false }
  const materials = createWindowMaterials({
    platform: input.platform ?? "darwin",
    release: input.release ?? "10.0.22631",
    lite: false,
    system: () => system,
    dark: () => system.dark,
    background: () => "#today",
    updateTitlebar: () => void calls.push(["titlebar"]),
    signatureByDefault: input.byDefault,
    read: () => store.value,
    write(design) {
      if (store.full) throw new Error("ENOSPC")
      store.value = design
      store.writes.push(design)
    },
  })
  const calls: unknown[][] = []
  const open = () => {
    const look = materials.opening()
    const fake = fakeWindow(calls)
    materials.follow(fake.win, look)
    opened.push(fake)
    return { ...fake, look }
  }
  const taken = () => calls.splice(0)
  return { materials, system, store, open, taken }
}

const opened: { emit: (event: string) => void }[] = []
beforeEach(() => void jest.useFakeTimers())
afterEach(() => {
  opened.splice(0).forEach((item) => item.emit("window:closed"))
  jest.useRealTimers()
})

describe("a window without the new design", () => {
  test.each([
    ["darwin", { backgroundColor: "#today", trafficLightPosition: { x: 12, y: 14 } }],
    ["win32", { backgroundColor: "#today" }],
    ["linux", { backgroundColor: "#today" }],
  ])("opens on %s with today's options and is never touched", (platform, options) => {
    const { materials, system, store, open, taken } = setup({ platform })
    const window = open()
    expect(window.look.options).toEqual(options)
    materials.set(window.win, off)
    system.dark = false
    materials.refreshAll()
    window.emit("window:focus")
    window.emit("window:leave-full-screen")
    window.emit("page:render-process-gone")
    jest.advanceTimersByTime(60_000)
    expect(taken()).toEqual([["send", "window-material", "solid"]])
    expect(store.writes).toEqual([])
    expect(materials.background(window.win)).toBeUndefined()
    expect(materials.signature(window.win)).toBe(false)
  })

  test.each([undefined, null, "on", { signature: true }, { signature: "yes", translucent: true }])(
    "opens the same when %p was stored",
    (stored) => {
      expect(setup({ stored }).open().look.options).toEqual({
        backgroundColor: "#today",
        trafficLightPosition: { x: 12, y: 14 },
      })
    },
  )
})

describe("the switch at run time", () => {
  test("on a Mac the window changes before the page hears of it, and back again", () => {
    const { materials, store, open, taken } = setup()
    const { win } = open()
    materials.set(win, on)
    expect(taken()).toEqual([
      ["vibrancy", "sidebar"],
      ["color", "#00000000"],
      ["lights", { x: 16, y: 18 }],
      ["titlebar"],
      ["send", "window-material", "vibrancy"],
    ])
    expect(store.value).toEqual(on)
    materials.set(win, off)
    expect(taken()).toEqual([
      ["vibrancy", null],
      ["color", "#today"],
      ["lights", { x: 12, y: 14 }],
      ["titlebar"],
      ["send", "window-material", "solid"],
    ])
    expect(store.value).toBeUndefined()
  })

  test("on Windows 11 it is Mica and the caption buttons", () => {
    const { materials, open, taken } = setup({ platform: "win32" })
    const { win } = open()
    materials.set(win, on)
    expect(taken()).toEqual([
      ["mica", "mica"],
      ["color", "#00000000"],
      ["titlebar"],
      ["send", "window-material", "mica"],
    ])
    materials.set(win, off)
    expect(taken()).toEqual([["mica", "none"], ["color", "#today"], ["titlebar"], ["send", "window-material", "solid"]])
  })

  test("on Windows 10 and Linux only the colour and the buttons change", () => {
    for (const input of [{ platform: "win32", release: "10.0.19045" }, { platform: "linux" }]) {
      const { materials, open, taken } = setup(input)
      const { win } = open()
      materials.set(win, on)
      expect(taken()).toEqual([["color", "#17151e"], ["titlebar"], ["send", "window-material", "solid"]])
    }
  })

  test("Translucent sidebar takes the material and leaves the rest", () => {
    const { materials, store, open, taken } = setup({ stored: on })
    const { win } = open()
    materials.set(win, solid)
    expect(taken()).toEqual([
      ["vibrancy", null],
      ["color", "#17151e"],
      ["send", "window-material", "solid"],
    ])
    expect(store.value).toEqual(solid)
  })

  test("flipped twice quickly it ends where the last word puts it, and every word has an answer", () => {
    const { materials, store, open, taken } = setup()
    const { win } = open()
    for (const design of [on, off, on, off, on]) materials.set(win, design)
    const calls = taken()
    expect(calls.filter((call) => call[0] === "send").map((call) => call[2])).toEqual([
      "vibrancy",
      "solid",
      "vibrancy",
      "solid",
      "vibrancy",
    ])
    expect(calls.filter((call) => call[0] === "color").at(-1)).toEqual(["color", "#00000000"])
    expect(calls.filter((call) => call[0] === "lights").at(-1)).toEqual(["lights", { x: 16, y: 18 }])
    expect(store.value).toEqual(on)
  })

  test("the choice is stored only when it changes", () => {
    const { materials, store, open } = setup()
    const { win } = open()
    for (const design of [on, on, solid, solid, off, off]) materials.set(win, design)
    expect(store.writes).toEqual([on, solid, undefined])
  })

  test("a choice that cannot be stored still reaches the window and its page", () => {
    const { materials, store, open, taken } = setup()
    const { win } = open()
    store.full = true
    expect(() => materials.set(win, on)).toThrow("ENOSPC")
    // Without this answer the page would stay opaque for good, over a window that is see-through already.
    expect(taken().at(-1)).toEqual(["send", "window-material", "vibrancy"])
  })

  test("a full-screen Mac window moves its traffic lights once it is out of full screen", () => {
    const { materials, open, taken } = setup()
    const { win, state, emit } = open()
    state.fullScreen = true
    materials.set(win, on)
    expect(taken()).toEqual([
      ["vibrancy", "sidebar"],
      ["color", "#00000000"],
      ["send", "window-material", "vibrancy"],
    ])
    state.fullScreen = false
    emit("window:leave-full-screen")
    expect(taken()).toEqual([["lights", { x: 16, y: 18 }], ["titlebar"]])
  })
})

describe("a build that opens in the new design", () => {
  test("the first window has it before its page says a word, and nothing is stored twice", () => {
    const { materials, store, open, taken } = setup({ byDefault: true })
    const { win, look } = open()
    expect(look.options).toEqual({
      backgroundColor: "#00000000",
      vibrancy: "sidebar",
      visualEffectState: "followWindow",
      trafficLightPosition: { x: 16, y: 18 },
    })
    for (const design of [on, on]) materials.set(win, design)
    expect(taken()).toEqual([
      ["send", "window-material", "vibrancy"],
      ["send", "window-material", "vibrancy"],
    ])
    expect(store.writes).toEqual([on])
  })

  test("a page that has it off is remembered, so the next window opens without it", () => {
    const { materials, store, open } = setup({ byDefault: true })
    const { win } = open()
    for (const design of [off, off]) materials.set(win, design)
    expect(store.writes).toEqual([off])
    expect(open().look.options).toEqual({ backgroundColor: "#today", trafficLightPosition: { x: 12, y: 14 } })
  })
})

describe("a window that opens with the stored choice", () => {
  test("has its material, colour and buttons from the start and changes nothing when the page agrees", () => {
    const { materials, store, open, taken } = setup({ stored: on })
    const { win, look, emit } = open()
    expect(look.options).toEqual({
      backgroundColor: "#00000000",
      vibrancy: "sidebar",
      visualEffectState: "followWindow",
      trafficLightPosition: { x: 16, y: 18 },
    })
    emit("page:did-navigate")
    materials.set(win, on)
    jest.advanceTimersByTime(60_000)
    expect(taken()).toEqual([["send", "window-material", "vibrancy"]])
    expect(store.writes).toEqual([])
  })

  test("has Mica on Windows 11, and the solid colour of its theme elsewhere", () => {
    expect(setup({ platform: "win32", stored: on }).open().look.options).toEqual({
      backgroundColor: "#00000000",
      backgroundMaterial: "mica",
    })
    const light = setup({ platform: "linux", stored: on })
    light.system.dark = false
    expect(light.open().look.options).toEqual({ backgroundColor: "#FFFFFF" })
    expect(setup({ stored: solid }).open().look.options).toEqual({
      backgroundColor: "#17151e",
      trafficLightPosition: { x: 16, y: 18 },
    })
  })

  test("never sees through for a page that says nothing", () => {
    const { materials, open, taken } = setup({ stored: on })
    const { win } = open()
    jest.advanceTimersByTime(4_999)
    expect(taken()).toEqual([])
    jest.advanceTimersByTime(1)
    const gone = [
      ["vibrancy", null],
      ["color", "#17151e"],
      ["send", "window-material", "solid"],
    ]
    expect(taken()).toEqual(gone)
    materials.refreshAll()
    expect(taken()).toEqual([])
    materials.set(win, on)
    expect(taken().at(-1)).toEqual(["send", "window-material", "vibrancy"])
  })
})

describe("the system", () => {
  test.each(["reducedTransparency", "highContrast", "forcedColors"] as const)(
    "%s is read again when it changes and at every focus",
    (key) => {
      const { materials, system, open, taken } = setup({ stored: on })
      const { win, emit } = open()
      materials.set(win, on)
      taken()
      system[key] = true
      materials.refreshAll()
      expect(taken()).toEqual([
        ["vibrancy", null],
        ["color", "#17151e"],
        ["send", "window-material", "solid"],
      ])
      system[key] = false
      emit("window:focus")
      expect(taken()).toEqual([
        ["vibrancy", "sidebar"],
        ["color", "#00000000"],
        ["send", "window-material", "vibrancy"],
      ])
      emit("window:focus")
      expect(taken()).toEqual([])
    },
  )

  test("a theme change keeps the clear colour under a material and changes the solid one", () => {
    const { materials, system, open, taken } = setup({ stored: on })
    const { win } = open()
    materials.set(win, on)
    taken()
    system.dark = false
    materials.refreshAll()
    expect(taken()).toEqual([])
    expect(materials.background(win)).toBe("#00000000")
    materials.set(win, solid)
    expect(taken()).toContainEqual(["color", "#FFFFFF"])
    system.dark = true
    materials.refreshAll()
    expect(taken()).toEqual([["color", "#17151e"]])
    expect(materials.background(win)).toBe("#17151e")
  })
})

describe("a native view in the window", () => {
  const view = {} as WebContentsView
  const other = {} as WebContentsView

  test("a Mac window is solid before the view shows and has its material back after it has gone", () => {
    const { materials, open, taken } = setup({ stored: on })
    const { win } = open()
    materials.set(win, on)
    taken()
    setNativeView(view, win)
    expect(taken()).toEqual([
      ["vibrancy", null],
      ["color", "#17151e"],
      ["send", "window-material", "solid"],
    ])
    setNativeView(view, undefined)
    expect(taken()).toEqual([])
    jest.advanceTimersByTime(200)
    expect(taken()).toEqual([
      ["vibrancy", "sidebar"],
      ["color", "#00000000"],
      ["send", "window-material", "vibrancy"],
    ])
  })

  test("nothing that happens while a view makes room for the next one makes the sidebar blink", () => {
    const { materials, open, taken } = setup({ stored: on })
    const { win, emit } = open()
    materials.set(win, on)
    const events = {
      focus: () => emit("window:focus"),
      "full screen": () => emit("window:leave-full-screen"),
      system: () => materials.refreshAll(),
      theme: () => materials.refresh(win),
      page: () => materials.set(win, on),
    }
    for (const [name, event] of Object.entries(events)) {
      setNativeView(view, win)
      taken()
      setNativeView(view, undefined)
      jest.advanceTimersByTime(100)
      event()
      setNativeView(other, win)
      jest.advanceTimersByTime(1_000)
      const changed = taken().filter((call) => call[0] !== "send" || call[2] !== "solid")
      expect({ name, changed }).toEqual({ name, changed: [] })
      // With no other view it comes back, in its own time.
      setNativeView(other, undefined)
      event()
      expect(taken().filter((call) => call[0] === "vibrancy")).toEqual([])
      jest.advanceTimersByTime(200)
      expect(taken()).toContainEqual(["send", "window-material", "vibrancy"])
    }
  })

  test("a view that takes the place of another keeps the window solid throughout", () => {
    const { materials, open, taken } = setup({ stored: on })
    const { win } = open()
    materials.set(win, on)
    setNativeView(view, win)
    taken()
    setNativeView(view, undefined)
    jest.advanceTimersByTime(150)
    setNativeView(other, win)
    jest.advanceTimersByTime(1_000)
    expect(taken()).toEqual([])
    setNativeView(other, undefined)
    jest.advanceTimersByTime(1_000)
    expect(taken()).toHaveLength(3)
  })

  test("only the window that holds the view changes, and it can move to another", () => {
    const { materials, open, taken } = setup({ stored: on })
    const first = open()
    const second = open()
    materials.set(first.win, on)
    materials.set(second.win, on)
    taken()
    setNativeView(view, first.win)
    expect(materials.background(first.win)).toBe("#17151e")
    expect(materials.background(second.win)).toBe("#00000000")
    setNativeView(view, second.win)
    jest.advanceTimersByTime(200)
    expect(materials.background(first.win)).toBe("#00000000")
    expect(materials.background(second.win)).toBe("#17151e")
    setNativeView(view, undefined)
  })

  test("a page that starts while a view shows does not bring the material back, and Windows keeps its Mica", () => {
    const { materials, open } = setup({ stored: on })
    const { win } = open()
    setNativeView(view, win)
    materials.set(win, on)
    expect(materials.background(win)).toBe("#17151e")
    setNativeView(view, undefined)
    const windows = setup({ platform: "win32", stored: on })
    const pc = windows.open()
    windows.materials.set(pc.win, on)
    windows.taken()
    setNativeView(view, pc.win)
    setNativeView(view, undefined)
    jest.advanceTimersByTime(1_000)
    expect(windows.taken()).toEqual([])
  })
})

describe("a page that goes", () => {
  const gone = [
    ["vibrancy", null],
    ["color", "#17151e"],
  ]

  test("a crash is solid at once, says nothing to the dead page, and the next page brings it back", () => {
    const { materials, open, taken } = setup({ stored: on })
    const { win, state, emit } = open()
    emit("page:did-navigate")
    materials.set(win, on)
    taken()
    state.crashed = true
    emit("page:render-process-gone")
    expect(taken()).toEqual(gone)
    emit("window:focus")
    expect(taken()).toEqual([])
    state.crashed = false
    emit("page:did-navigate")
    materials.set(win, on)
    expect(taken().at(-1)).toEqual(["send", "window-material", "vibrancy"])
  })

  test("a reload is solid until the new page speaks, and the buttons stay where they are", () => {
    const { materials, open, taken } = setup({ stored: on })
    const { win, emit } = open()
    emit("page:did-navigate")
    materials.set(win, on)
    taken()
    emit("page:did-navigate")
    expect(taken()).toEqual([...gone, ["send", "window-material", "solid"]])
    materials.set(win, on)
    expect(taken()).toEqual([
      ["vibrancy", "sidebar"],
      ["color", "#00000000"],
      ["send", "window-material", "vibrancy"],
    ])
  })

  test.each(["page:did-fail-load", "page:did-fail-provisional-load"])("%s is solid for the main page only", (event) => {
    const { materials, open, taken } = setup({ stored: on })
    const { win, emit } = open()
    materials.set(win, on)
    taken()
    emit(event, ...FAILED.with(1, -3))
    emit(event, ...FAILED.with(4, false))
    expect(taken()).toEqual([])
    emit(event, ...FAILED)
    expect(taken()).toEqual([...gone, ["send", "window-material", "solid"]])
  })

  test("nothing touches a window that has closed", () => {
    const { materials, open, taken } = setup({ stored: on })
    const { win, state, emit } = open()
    materials.set(win, on)
    taken()
    state.destroyed = true
    emit("window:closed")
    materials.set(win, off)
    materials.refreshAll()
    jest.advanceTimersByTime(60_000)
    expect(taken()).toEqual([])
    expect(materials.background(win)).toBeUndefined()
  })
})

test("every window has its own page's word", () => {
  const { materials, open } = setup()
  const first = open()
  const second = open()
  materials.set(first.win, on)
  expect(materials.background(first.win)).toBe("#00000000")
  expect(materials.background(second.win)).toBeUndefined()
  expect(materials.signature(second.win)).toBe(false)
})

test("a window that is no main window is left alone", () => {
  const { materials, taken } = setup({ stored: on })
  const { win } = fakeWindow([])
  materials.set(win, on)
  setNativeView({} as WebContentsView, win)
  materials.refresh(win)
  expect(taken()).toEqual([])
  expect(materials.background(win)).toBeUndefined()
})
