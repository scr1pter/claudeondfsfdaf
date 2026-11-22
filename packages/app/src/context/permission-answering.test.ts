import { expect, test } from "bun:test"
import { clearAnswering, createAnsweringRegistry, isAnswering, markAnswering } from "./permission-answering"

// Track B B09a-1: the requests auto-accept is answering, read by the helper path's phone alerts. Bounded by count and
// by age, so a long-running app never grows it.

test("a marked request is answering until cleared; others never are", () => {
  markAnswering("per_registry_1")
  expect(isAnswering("per_registry_1")).toBe(true)
  expect(isAnswering("per_registry_2")).toBe(false)
  clearAnswering("per_registry_1")
  expect(isAnswering("per_registry_1")).toBe(false)
})

test("the registry keeps at most its limit, dropping the oldest marks first", () => {
  const registry = createAnsweringRegistry({ limit: 3, now: () => 1_000 })
  for (const id of ["per_1", "per_2", "per_3"]) registry.mark(id)
  // Marking again moves an id to the newest end.
  registry.mark("per_1")
  registry.mark("per_4")
  expect(registry.size()).toBe(3)
  expect(["per_1", "per_2", "per_3", "per_4"].map((id) => registry.has(id))).toEqual([true, false, true, true])
  const full = createAnsweringRegistry()
  for (let index = 0; index < 1_001; index++) full.mark(`per_${index}`)
  expect(full.size()).toBe(1_000)
  expect(full.has("per_0")).toBe(false)
  expect(full.has("per_1000")).toBe(true)
})

test("a mark lasts an hour", () => {
  let now = 0
  const registry = createAnsweringRegistry({ now: () => now })
  registry.mark("per_old")
  now = 60 * 60 * 1000 - 1
  expect(registry.has("per_old")).toBe(true)
  now += 1
  expect(registry.has("per_old")).toBe(false)
  expect(registry.size()).toBe(0)
  // An old mark is pruned when a new one is made, read or not.
  registry.mark("per_a")
  now += 60 * 60 * 1000
  registry.mark("per_b")
  expect(registry.size()).toBe(1)
})
