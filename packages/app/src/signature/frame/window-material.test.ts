import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import type { WindowMaterial, WindowMaterialPlatform } from "@/context/platform"

// The page's half of the see-through sidebar, against a stand-in for the desktop window. Solid's browser build runs the
// effects, which the server build that Bun resolves does not.
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)
const browserStore = "solid-js/store/dist/store.js"
const store: typeof import("solid-js/store") = await import(browserStore)
mock.module("solid-js/store", () => store)

const contexts: { platform: { windowMaterial?: WindowMaterialPlatform } } = { platform: {} }
const [ready, setReady] = solid.createSignal(false)
const [signature, setSignature] = solid.createSignal(true)
mock.module("@/context/platform", () => ({ usePlatform: () => contexts.platform }))
mock.module("@/context/settings", () => ({ useSettings: () => ({ ready, shell: { signature } }) }))
const { SignatureWindowMaterial, useWindowMaterialAttribute } = await import("./window-material")
const { useShellAppearance } = await import("./stores")
afterAll(() => mock.restore())

const root = document.documentElement
const told: { signature: boolean; translucent: boolean }[] = []
const listeners = new Set<(material: WindowMaterial) => void>()
const answer = (material: WindowMaterial) => listeners.forEach((listener) => listener(material))
const desktop = (): WindowMaterialPlatform => ({
  set: async (design) => void told.push(design),
  onChange(listener) {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  },
})
const disposers: (() => void)[] = []
/** Runs a component or a hook until the returned function ends it. */
const run = (body: () => unknown) =>
  solid.createRoot((dispose) => {
    disposers.push(dispose)
    body()
    return dispose
  })

beforeEach(() => {
  contexts.platform = { windowMaterial: desktop() }
  setReady(true)
  setSignature(true)
  useShellAppearance().setTranslucent(true)
  told.length = 0
})
afterEach(() => disposers.splice(0).forEach((dispose) => dispose()))

describe("what the page says", () => {
  test("waits for the saved settings, then says each change once", () => {
    setReady(false)
    run(SignatureWindowMaterial)
    expect(told).toEqual([])
    setReady(true)
    expect(told).toEqual([{ signature: true, translucent: true }])
    useShellAppearance().setTranslucent(false)
    useShellAppearance().setTranslucent(false)
    setSignature(false)
    expect(told.slice(1)).toEqual([
      { signature: true, translucent: false },
      { signature: false, translucent: false },
    ])
  })
})

describe("html[data-vxs-material]", () => {
  test("is solid until the window answers, follows it, and goes with the frame", () => {
    run(SignatureWindowMaterial)
    expect(root.dataset.vxsMaterial).toBeUndefined()
    const leave = run(useWindowMaterialAttribute)
    expect(root.dataset.vxsMaterial).toBe("solid")
    for (const material of ["vibrancy", "solid", "mica"] as const) {
      answer(material)
      expect(root.dataset.vxsMaterial).toBe(material)
    }
    leave()
    expect(root.hasAttribute("data-vxs-material")).toBe(false)
    // An answer that comes late reaches no page without the frame.
    answer("vibrancy")
    expect(root.hasAttribute("data-vxs-material")).toBe(false)
    run(useWindowMaterialAttribute)
    expect(root.dataset.vxsMaterial).toBe("vibrancy")
  })

  test("is never there in the web build or in a second copy of the app", () => {
    contexts.platform = {}
    run(SignatureWindowMaterial)
    run(useWindowMaterialAttribute)
    expect(root.hasAttribute("data-vxs-material")).toBe(false)
    expect(told).toEqual([])
    expect(listeners.size).toBe(0)
  })

  test("the page stops listening when it goes", () => {
    const leave = run(SignatureWindowMaterial)
    run(useWindowMaterialAttribute)
    answer("vibrancy")
    leave()
    expect(listeners.size).toBe(0)
    expect(root.hasAttribute("data-vxs-material")).toBe(false)
  })
})
