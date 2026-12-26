import { expect, test } from "bun:test"
import { createStoreSync, readSurface, surfaceStorage } from "./surface"

const channels = () => {
  const ends: EventTarget[] = []
  return () => {
    const end = new EventTarget()
    ends.push(end)
    return Object.assign(end, {
      posted: [] as unknown[],
      postMessage(data: unknown) {
        this.posted.push(data)
        ends.filter((other) => other !== end).forEach((other) => other.dispatchEvent(new MessageEvent("message", { data })))
      },
    })
  }
}
const as = (end: object) => end as BroadcastChannel

test("only a known surface with one of the app's own paths is read", () => {
  expect(readSurface("?surface=chat&route=%2Fserver%2Fx%2Fsession%2Fses_1")).toEqual({
    kind: "chat",
    route: "/server/x/session/ses_1",
  })
  expect(readSurface("")).toBeUndefined()
  expect(readSurface("?surface=other&route=%2Fa")).toBeUndefined()
  expect(readSurface("?surface=chat&route=%2F%2Fexample.com")).toBeUndefined()
})

test("the main window says nothing until a second copy is there, then each shows what the other saved", () => {
  const join = channels()
  const home = join()
  const main = createStoreSync(false, as(home))("vector.workspace.a.dat", "prompt")!
  main[1]("prompt", "before")
  // It asks once whether a second copy is open, and tells nothing.
  expect(home.posted).toEqual([{ type: "who" }])
  const card = createStoreSync(true, as(join()))("vector.workspace.a.dat", "prompt")!
  const seen: string[] = []
  main[0]((data) => seen.push(`main ${data.newValue}`))
  card[0]((data) => seen.push(`card ${data.newValue}`))
  card[1]("prompt", "typed")
  main[1]("prompt", "sent")
  expect(seen).toEqual(["main typed", "card sent"])
})

test("a main window that starts anew finds the copy that is open", () => {
  const join = channels()
  createStoreSync(true, as(join()))
  const home = join()
  createStoreSync(false, as(home))("vector.workspace.a.dat", "prompt")![1]("prompt", "typed")
  expect(home.posted.at(-1)).toMatchObject({ type: "store", value: "typed" })
})

test("a second copy keeps its layout to itself", async () => {
  const saved: string[] = []
  const storage = surfaceStorage("vector.global.dat", {
    getItem: async () => null,
    setItem: async (key) => void saved.push(key),
    removeItem: async (key) => void saved.push(`-${key}`),
  })
  await storage.setItem("layout", "{}")
  await storage.removeItem("layout")
  await storage.setItem("model", "{}")
  expect(saved).toEqual(["model"])
  const sync = createStoreSync(true, as(channels()()))
  expect(sync("vector.global.dat", "layout")).toBeUndefined()
  expect(sync("vector.window.one.dat", "tabs")).toBeUndefined()
})
