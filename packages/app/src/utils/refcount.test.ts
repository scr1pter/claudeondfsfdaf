import { describe, expect, test } from "bun:test"
import { createRoot, onCleanup } from "solid-js"
import { createRefCountMap } from "./refcount"
import { pathKey } from "./path-key"

describe("createRefCountMap", () => {
  test("removes an item after its last owner is disposed", () => {
    const removed: string[] = []
    const map = createRefCountMap(
      (key) => key,
      (key) => removed.push(key),
    )
    const first = createRoot((dispose) => {
      map("/project")
      return dispose
    })
    const second = createRoot((dispose) => {
      map("/project")
      return dispose
    })

    first()
    expect(removed).toEqual([])
    second()
    expect(removed).toEqual(["/project"])
  })

  test("keeps equivalent path consumers until the last owner is disposed", () => {
    const removed: string[] = []
    const map = createRefCountMap(
      (key) => key,
      (key) => removed.push(key),
      pathKey,
    )
    const first = createRoot((dispose) => {
      map("C:\\repo")
      return dispose
    })
    const second = createRoot((dispose) => {
      map("C:/repo/")
      return dispose
    })

    first()
    expect(removed).toEqual([])
    second()
    expect(removed).toEqual(["C:/repo"])
  })

  // The new chat page asks for a folder's events first and the session page second, then the first page goes.
  test("keeps an item's own subscriptions while a later owner still uses it", () => {
    const ended: string[] = []
    const map = createRefCountMap((key) => {
      onCleanup(() => ended.push(key))
      return key
    })
    const first = createRoot((dispose) => {
      map("/project")
      return dispose
    })
    const second = createRoot((dispose) => {
      map("/project")
      return dispose
    })

    first()
    expect(ended).toEqual([])
    second()
    expect(ended).toEqual(["/project"])
  })

  test("a lookup outside any owner does not keep an item from being removed", () => {
    const ended: string[] = []
    const map = createRefCountMap((key) => {
      onCleanup(() => ended.push(key))
      return key
    })
    const page = createRoot((dispose) => {
      map("/project")
      return dispose
    })
    map("/project")

    page()
    expect(ended).toEqual(["/project"])

    map("/other")
    createRoot((dispose) => {
      map("/other")
      return dispose
    })()
    expect(ended).toEqual(["/project", "/other"])
  })

  test("an owner whose item could not be made is not counted", () => {
    const removed: string[] = []
    const tries: string[] = []
    const map = createRefCountMap(
      (key) => {
        if (tries.push(key) === 1) throw new Error("not yet")
        return key
      },
      (key) => removed.push(key),
    )
    const failed = createRoot((dispose) => {
      expect(() => map("/project")).toThrow("not yet")
      return dispose
    })
    const working = createRoot((dispose) => {
      map("/project")
      return dispose
    })

    failed()
    expect(removed).toEqual([])
    working()
    expect(removed).toEqual(["/project"])
  })
})
