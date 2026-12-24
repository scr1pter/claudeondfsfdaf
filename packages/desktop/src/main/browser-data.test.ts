import { afterAll, beforeEach, expect, mock, test } from "bun:test"

// Clearing what Vector's browser keeps, against a stand-in for Electron's session.
type Cookie = { name: string; domain: string; path: string; secure: boolean }
const state = {
  cookies: [] as Cookie[],
  cleared: [] as (string | undefined)[],
  partitions: new Set<string>(),
  logins: 1,
  /** How many pages had loaded again when the stored web files were cleared. */
  cache: [] as number[],
}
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
  clearCache: async () => void state.cache.push(pages.reduce((sum, page) => sum + page.reloads, 0)),
  clearAuthCache: async () => void (state.logins = 0),
}
type Page = { session: unknown; url: string; reloads: number; posted: boolean; go(url: string): void }
const pages: Page[] = []
const created: ((event: unknown, contents: unknown) => void)[] = []
const open = (owner: unknown, first: string) => {
  const heard: ((event: unknown, url: string) => void)[] = []
  const page = {
    session: owner,
    url: "",
    reloads: 0,
    /** Whether it answers a form, which Electron does not reload. */
    posted: false,
    waiting: true,
    isDestroyed: () => false,
    getURL: () => page.url,
    stop: () => void (page.waiting = false),
    reload: () => {
      if (page.posted) return
      page.waiting = true
      page.reloads++
    },
    isWaitingForResponse: () => page.waiting,
    loadURL: async (url: string) => page.go(url),
    on: (_name: string, fn: (event: unknown, url: string) => void) => void heard.push(fn),
    go: (url: string) => {
      page.url = url
      heard.forEach((fn) => fn({}, url))
    },
  }
  created.forEach((fn) => fn({}, page))
  pages.push(page)
  page.go(first)
  return page
}
mock.module("electron", () => ({
  app: { on: (_name: string, fn: (event: unknown, contents: unknown) => void) => void created.push(fn) },
  webContents: { getAllWebContents: () => pages },
  session: { fromPartition: (name: string) => (state.partitions.add(name), profile) },
}))
mock.module("./store", () => ({
  getStore: () => ({ get: (key: string) => stored.get(key), set: (key: string, value: unknown) => stored.set(key, value), delete: (key: string) => stored.delete(key) }),
}))
const data = await import("./browser-data")
data.watchOrigins()
afterAll(() => mock.restore())

const cookie = (domain: string, name = "id"): Cookie => ({ name, domain, path: "/", secure: true })
beforeEach(() => {
  stored.clear()
  pages.length = 0
  state.cleared = []
  state.logins = 1
  state.cache = []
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

test("clearing a site reaches the hosts and ports that were opened, and loads its pages again", async () => {
  const app = open(profile, "https://app.google.com/inbox")
  app.go("about:blank")
  app.go("https://app.google.com/inbox")
  const local = open(profile, "http://localhost:3000/")
  const other = open(profile, "https://notgoogle.com/")
  const own = open({}, "https://google.com/")
  expect((await data.clearBrowserData("google.com")).sites).toEqual(["localhost", "notgoogle.com"])
  expect(state.cleared).toContain("https://app.google.com")
  expect(state.cleared).not.toContain("http://localhost:3000")
  expect([app.reloads, local.reloads, other.reloads, own.reloads]).toEqual([1, 0, 0, 0])
  // The agent's browser hears of each page before it loads again.
  const heard: unknown[] = []
  data.onReload((contents) => void heard.push([contents, local.reloads]))
  await data.clearBrowserData("localhost")
  expect(state.cleared).toContain("http://localhost:3000")
  expect(heard).toEqual([[local, 0]])
  expect(stored.get("browserOrigins")).toEqual(["https://notgoogle.com"])
  await data.clearBrowserData()
  expect(stored.has("browserOrigins")).toBe(false)
  expect([app.reloads, local.reloads, other.reloads, own.reloads]).toEqual([2, 2, 1, 0])
})

test("a page opened after a clear asks for everything again, since nothing stored is left", async () => {
  open(profile, "https://app.google.com/inbox")
  await data.clearBrowserData("google.com")
  await data.clearBrowserSites(["notgoogle.com"])
  await data.clearBrowserData()
  // Each time before a page loads again, which would show and store it anew.
  expect(state.cache).toEqual([0, 1, 1])
})

test("clearing imported sites leaves a site apart from them beneath one alone", async () => {
  state.cookies = [cookie(".blogspot.com"), cookie("www.blogspot.com"), cookie("someone.blogspot.com"), cookie("a.org")]
  const apart = open(profile, "https://someone.blogspot.com/")
  const own = open(profile, "https://www.a.org/")
  await data.clearBrowserSites(["a.org", "example.com"])
  expect(state.cookies.map((item) => item.domain)).not.toContain("a.org")
  await data.clearBrowserSites(["blogspot.com"])
  expect(state.cookies.map((item) => item.domain)).toEqual(["www.blogspot.com", "someone.blogspot.com"])
  expect(state.cleared).not.toContain("https://someone.blogspot.com")
  expect([apart.reloads, own.reloads]).toEqual([0, 1])
})

test("an imported site without a cookie left still loses what its pages stored", async () => {
  state.cookies = []
  open(profile, "https://www.a.org/")
  open(profile, "https://b.org/")
  await data.clearBrowserSites(["a.org"])
  expect(state.cleared).toEqual(["https://www.a.org"])
})

test("a page that answered a form is opened anew, since a reload does nothing there", async () => {
  const page = open(profile, "https://app.google.com/login#help")
  page.posted = true
  await data.clearBrowserData("google.com")
  expect([page.reloads, page.url]).toEqual([0, "https://app.google.com/login"])
})

test("refuses a site it did not list, and an empty name is not every site", async () => {
  await expect(data.clearBrowserData("example.com")).rejects.toThrow("keeps nothing")
  await expect(data.clearBrowserData("")).rejects.toThrow("keeps nothing")
  expect(state.cookies).toHaveLength(4)
})

test("clears everything only when no site is named, in Vector's own profile only", async () => {
  expect((await data.clearBrowserData()).sites).toEqual([])
  expect(state.logins).toBe(0)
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

test("a page opened while one site is cleared is still known afterwards", async () => {
  state.cookies = [cookie("shop.example")]
  const page = open(profile, "https://shop.example/cart")
  const clear = profile.clearStorageData
  profile.clearStorageData = async (options) => {
    // The person goes on in another tab meanwhile.
    page.go("https://notes.example/today")
    await clear(options)
  }
  await data.clearBrowserData("shop.example").finally(() => (profile.clearStorageData = clear))
  expect(stored.get("browserOrigins")).toEqual(["https://notes.example"])
  // So clearing that one later also clears what its pages stored.
  state.cookies = [cookie("notes.example")]
  state.cleared.length = 0
  await data.clearBrowserData("notes.example")
  expect(state.cleared).toContain("https://notes.example")
})
