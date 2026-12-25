import { afterEach, beforeEach, expect, mock, test } from "bun:test"
import { ServerScope } from "@/utils/server-scope"
import type { VectorscopeRun } from "./runs"

// The kept runs on their real store and storage. Two windows of the browser are two stores over one localStorage; the
// desktop's storage answers later, when the test lets it.
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)
const browserStore = "solid-js/store/dist/store.js"
const store: typeof import("solid-js/store") = await import(browserStore)
mock.module("solid-js/store", () => store)

const platform: { platform: string; storage?: (name?: string) => object } = { platform: "web" }
let createRunsStore: typeof import("./runs-store").createRunsStore
const cleanups: (() => void)[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  mock.module("@/context/platform", () => ({ usePlatform: () => platform }))
  createRunsStore = (await import("./runs-store")).createRunsStore
}
beforeEach(() => {
  localStorage.clear()
  Object.assign(platform, { platform: "web", storage: undefined })
})
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

const open = () =>
  solid.createRoot((dispose) => {
    cleanups.push(dispose)
    return createRunsStore()
  })
const run = (id: string, at: number): VectorscopeRun => ({ id, at, verdict: "clean", changes: { files: 1 }, sends: [] })
const ids = (runs: ReturnType<typeof open>, directory: string) =>
  runs.list(ServerScope.local, directory).map((item) => item.id)

test("a run kept in one window stays when another window keeps one", () => {
  const directory = "/repositories/two-windows"
  const [first, second] = [open(), open()]
  expect([ids(first, directory), ids(second, directory)]).toEqual([[], []])
  first.add(ServerScope.local, directory, run("one", 1))
  second.add(ServerScope.local, directory, run("two", 2))
  expect(ids(second, directory)).toEqual(["two", "one"])
  first.change(ServerScope.local, directory, "one", { done: { dismissed: { finding: "Known" } } })
  expect(ids(first, directory)).toEqual(["two", "one"])
  second.change(ServerScope.local, directory, "two", { done: { dismissed: {} } })

  const later = open()
  expect(ids(later, directory)).toEqual(["two", "one"])
  expect(later.list(ServerScope.local, directory).map((item) => item.done)).toEqual([
    { dismissed: {} },
    { dismissed: { finding: "Known" } },
  ])
})

test("a run that ends before the desktop has read the kept ones is added to them", async () => {
  const directory = "/repositories/desktop"
  const kept = new Map<string, string>()
  const reading = Promise.withResolvers<void>()
  const storage = {
    getItem: async (key: string) => {
      await reading.promise
      return kept.get(key) ?? null
    },
    setItem: async (key: string, value: string) => void kept.set(key, value),
    removeItem: async (key: string) => void kept.delete(key),
  }
  Object.assign(platform, { platform: "desktop", storage: () => storage })
  const before = open()
  reading.resolve()
  ids(before, directory)
  await new Promise((resolve) => setTimeout(resolve, 5))
  before.add(ServerScope.local, directory, run("one", 1))
  await new Promise((resolve) => setTimeout(resolve, 5))

  const now = open()
  const added = now.add(ServerScope.local, directory, run("two", 2))
  await new Promise((resolve) => setTimeout(resolve, 5))
  expect(ids(now, directory)).toEqual(["two", "one"])
  // It was not on the list yet, so the caller holds on to the review itself.
  expect(added).toBe(false)
  expect(now.add(ServerScope.local, directory, run("three", 3))).toBe(true)
})
