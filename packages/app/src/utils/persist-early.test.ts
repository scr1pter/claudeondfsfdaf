// A desktop store answers a moment after it is made, and the app may write to it before that.
import { expect, test } from "bun:test"
import { makePersisted } from "@solid-primitives/storage"
import { createStore } from "solid-js/store"
import { PersistTesting } from "./persist"

function desktop(saved: string | null, keep: boolean) {
  const disk = { value: saved }
  const read = Promise.withResolvers<void>()
  const store = createStore({ sidebar: { opened: true }, tabs: [] as string[], panel: false })
  const [state, save, init] = makePersisted(store, {
    name: "layout",
    storage: {
      getItem: () => read.promise.then(() => disk.value),
      setItem: async (_: string, value: string) => void (disk.value = value),
      removeItem: async () => {},
    },
  })
  const answer = async () => {
    read.resolve()
    await init
    await Bun.sleep(1)
    return JSON.parse(disk.value ?? "null")
  }
  return { state, disk, answer, set: keep ? PersistTesting.keepSaved(store[1], save, init) : save }
}

const saved = JSON.stringify({ sidebar: { opened: true }, tabs: ["src/cart.ts"], panel: true })

test("a write before the saved values are read changes only what it names", async () => {
  const it = desktop(saved, true)
  it.set("sidebar", "opened", false)
  expect(it.state.sidebar.opened).toBe(false)
  expect(it.disk.value).toBe(saved)
  const kept = { sidebar: { opened: false }, tabs: ["src/cart.ts"], panel: true }
  expect(await it.answer()).toEqual(kept)
  expect<unknown>(it.state).toEqual(kept)
  it.set("panel", false)
  expect(JSON.parse(it.disk.value!)).toEqual({ ...kept, panel: false })
})

test("without it the storage library drops everything that was saved", async () => {
  const it = desktop(saved, false)
  it.set("sidebar", "opened", false)
  expect(await it.answer()).toEqual({ sidebar: { opened: false }, tabs: [], panel: false })
})

test("with nothing saved, the early writes are what is saved", async () => {
  const it = desktop(null, true)
  it.set("tabs", ["a"])
  it.set("tabs", (tabs) => [...tabs, "b"])
  expect(await it.answer()).toEqual({ sidebar: { opened: true }, tabs: ["a", "b"], panel: false })
})
