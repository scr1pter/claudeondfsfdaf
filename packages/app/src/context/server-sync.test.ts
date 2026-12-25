import { describe, expect, test } from "bun:test"
import { canDisposeDirectory, pickDirectoriesToEvict } from "./global-sync/eviction"
import {
  estimateRootSessionCount,
  estimateRootSessionTotal,
  loadRootSessionsWithFallback,
} from "./global-sync/session-load"

describe("pickDirectoriesToEvict", () => {
  test("keeps pinned stores and evicts idle stores", () => {
    const now = 5_000
    const picks = pickDirectoriesToEvict({
      stores: ["a", "b", "c", "d"],
      state: new Map([
        ["a", { lastAccessAt: 1_000 }],
        ["b", { lastAccessAt: 4_900 }],
        ["c", { lastAccessAt: 4_800 }],
        ["d", { lastAccessAt: 3_000 }],
      ]),
      pins: new Set(["a"]),
      max: 2,
      ttl: 1_500,
      now,
    })

    expect(picks).toEqual(["d", "c"])
  })
})

describe("loadRootSessionsWithFallback", () => {
  test("uses limited roots query when supported", async () => {
    const calls: Array<{ directory: string; roots: true; limit?: number }> = []

    const result = await loadRootSessionsWithFallback({
      directory: "dir",
      limit: 10,
      list: async (query) => {
        calls.push(query)
        return { data: [] }
      },
    })

    expect(result.data).toEqual([])
    expect(result.limited).toBe(true)
    expect(calls).toEqual([{ directory: "dir", roots: true, limit: 10 }])
  })

  test("falls back to full roots query on limited-query failure", async () => {
    const calls: Array<{ directory: string; roots: true; limit?: number }> = []

    const result = await loadRootSessionsWithFallback({
      directory: "dir",
      limit: 25,
      list: async (query) => {
        calls.push(query)
        if (query.limit) throw new Error("unsupported")
        return { data: [] }
      },
    })

    expect(result.data).toEqual([])
    expect(result.limited).toBe(false)
    expect(calls).toEqual([
      { directory: "dir", roots: true, limit: 25 },
      { directory: "dir", roots: true },
    ])
  })

  test("names archived sessions only for the new sidebar: today's request stays as it was", async () => {
    const asked = async (active: boolean) => {
      const calls: string[][] = []
      await loadRootSessionsWithFallback({
        directory: "dir",
        limit: 25,
        active,
        list: async (query) => {
          calls.push(Object.entries(query).map(([key, value]) => `${key}=${value}`))
          if (query.limit) throw new Error("unsupported")
          return { data: [] }
        },
      })
      return calls
    }

    expect(await asked(false)).toEqual([
      ["directory=dir", "roots=true", "limit=25"],
      ["directory=dir", "roots=true"],
    ])
    expect(await asked(true)).toEqual([
      ["directory=dir", "roots=true", "archived=false", "limit=25"],
      ["directory=dir", "roots=true", "archived=false"],
    ])
  })
})

describe("estimateRootSessionTotal", () => {
  test("keeps exact total for full fetches", () => {
    expect(estimateRootSessionTotal({ count: 42, limit: 10, limited: false })).toBe(42)
  })

  test("marks has-more for full-limit limited fetches", () => {
    expect(estimateRootSessionTotal({ count: 10, limit: 10, limited: true })).toBe(11)
  })

  test("keeps exact total when limited fetch is under limit", () => {
    expect(estimateRootSessionTotal({ count: 9, limit: 10, limited: true })).toBe(9)
  })

  test("stays today's number: archived rows and the engine's own limit do not change it", () => {
    expect(estimateRootSessionTotal({ count: 3, rows: 10, limit: 10, limited: true })).toBe(3)
    expect(estimateRootSessionTotal({ count: 100, limit: 255, limited: false })).toBe(100)
  })
})

describe("estimateRootSessionCount", () => {
  test("marks has-more for a full limited fetch only", () => {
    expect(estimateRootSessionCount({ count: 10, limit: 10, limited: true })).toBe(11)
    expect(estimateRootSessionCount({ count: 9, limit: 10, limited: true })).toBe(9)
    expect(estimateRootSessionCount({ count: 42, limit: 10, limited: false })).toBe(42)
  })

  test("marks has-more when archived rows filled the limit, which an older engine sends too", () => {
    expect(estimateRootSessionCount({ count: 3, rows: 10, limit: 10, limited: true })).toBe(4)
    expect(estimateRootSessionCount({ count: 3, rows: 9, limit: 10, limited: true })).toBe(3)
  })

  test("marks has-more when a fetch without a limit came back at the engine's own", () => {
    expect(estimateRootSessionCount({ count: 100, limit: 255, limited: false })).toBe(101)
    expect(estimateRootSessionCount({ count: 99, limit: 255, limited: false })).toBe(99)
  })
})

describe("canDisposeDirectory", () => {
  test("rejects pinned or inflight directories", () => {
    expect(
      canDisposeDirectory({
        directory: "dir",
        hasStore: true,
        pinned: true,
        booting: false,
        loadingSessions: false,
      }),
    ).toBe(false)
    expect(
      canDisposeDirectory({
        directory: "dir",
        hasStore: true,
        pinned: false,
        booting: true,
        loadingSessions: false,
      }),
    ).toBe(false)
    expect(
      canDisposeDirectory({
        directory: "dir",
        hasStore: true,
        pinned: false,
        booting: false,
        loadingSessions: true,
      }),
    ).toBe(false)
  })

  test("accepts idle unpinned directory store", () => {
    expect(
      canDisposeDirectory({
        directory: "dir",
        hasStore: true,
        pinned: false,
        booting: false,
        loadingSessions: false,
      }),
    ).toBe(true)
  })
})
