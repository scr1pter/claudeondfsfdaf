import { afterAll, beforeEach, expect, mock, test } from "bun:test"

// Clearing what Vector's browser keeps, against a stand-in for Electron's session.
type Cookie = { name: string; domain: string; path: string; secure: boolean }
const state = { cookies: [] as Cookie[], cleared: [] as (string | undefined)[], partitions: new Set<string>() }
const stored = new Map<string, unknown>()
const profile = {
  cookies: {
    get: async () => state.cookies,
    remove: async (url: string, name: string) => {
      const at = new URL(url)
      state.cookies = state.cookies.filter(
        (item) =>
          !(item.name === name && item.domain.replace(/^\./, "") === at.hostname && item.path === at.pathname),
      )
    },
    flushStore: async () => {},
  },
  clearStorageData: async (options?: { origin?: string }) => {
    state.cleared.push(options?.origin)
    if (!options) state.cookies = []
  },
  clearCache: async () => {},
}
mock.module("electron", () => ({
  session: { fromPartition: (name: string) => (state.partitions.add(name), profile) },
}))
mock.module("./store", () => ({
  getStore: () => ({ get: (key: string) => stored.get(key), set: (key: string, value: unknown) => stored.set(key, value) }),
}))
const data = await import("./browser-data")
afterAll(() => mock.restore())

const cookie = (domain: string, name = "id"): Cookie => ({ name, domain, path: "/", secure: true })
beforeEach(() => {
  stored.clear()
  state.cleared = []
  state.cookies = [cookie(".google.com"), cookie("www.google.com", "a"), cookie("notgoogle.com"), cookie("localhost")]
})

test("lists each site once, under the domain its cookies share", async () => {
  expect(await data.browserSites()).toEqual({ sites: ["google.com", "localhost", "notgoogle.com"], remember: true })
})

test("clears one site and its hosts, and leaves a site with a similar name alone", async () => {
  expect((await data.clearBrowserData("google.com")).sites).toEqual(["localhost", "notgoogle.com"])
  expect(state.cleared).toContain("https://www.google.com")
  expect(state.cleared.some((origin) => origin === undefined || origin.includes("notgoogle"))).toBe(false)
})

test("refuses a site it did not list, and an empty name is not every site", async () => {
  await expect(data.clearBrowserData("example.com")).rejects.toThrow("keeps nothing")
  await expect(data.clearBrowserData("")).rejects.toThrow("keeps nothing")
  expect(state.cookies).toHaveLength(4)
})

test("clears everything only when no site is named, in Vector's own profile only", async () => {
  expect((await data.clearBrowserData()).sites).toEqual([])
  expect([...state.partitions]).toEqual(["persist:vector-browser"])
})

test("sign-ins are kept until the user turns that off, and then go at the next start", async () => {
  await data.forgetSignIns()
  expect(state.cookies).toHaveLength(4)
  expect((await data.setRememberSignIns(false)).remember).toBe(false)
  expect(state.cookies).toHaveLength(4)
  await data.forgetSignIns()
  expect(state.cookies).toEqual([])
})
