import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test"
import { createVectorClient } from "@vectordevai/sdk/v2/client"
import type { useZdrStatus, ZdrReader } from "./use-zdr"

// The reader every conversation opens with, on a page that waits for what it loads as the app's pages do (Suspense).
// The engine asks each model server on this computer before it answers GET /zdr, so an answer can take seconds: here it
// comes when the test gives it. The real SDK client reads the answers; only the app's contexts are stand-ins.
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)
const browserWeb = "solid-js/web/dist/web.js"
const web: typeof import("solid-js/web") = await import(browserWeb)
mock.module("solid-js/web", () => web)

const status = {
  enabled: true,
  web: false,
  attested: [],
  forced: false,
  locked: false,
  held: [],
  problems: [],
  unreadable: [],
  legacy: [],
  review: { privacy: "zdr", attested: [] },
  models: [],
}
/** Each GET /zdr the app sent, oldest first; one ends unanswered when the app gives it up. */
const asked: ((response: Response) => void)[] = []
const fetcher = (request: Request) =>
  new Promise<Response>((resolve, reject) => {
    asked.push(resolve)
    request.signal.addEventListener("abort", () => reject(request.signal.reason))
  })
const client = createVectorClient({ baseUrl: "http://127.0.0.1:9", fetch: fetcher as unknown as typeof fetch })
const [engine, setEngine] = solid.createSignal({ state: "answered", answered: true, zeroDataRetention: true })
const listeners = new Set<(event: { details: { type: string } }) => void>()
const listen = (listener: (event: { details: { type: string } }) => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
/** An event from the engine. */
const say = (type: string) => listeners.forEach((listener) => listener({ details: { type } }))
const cleanups: (() => void)[] = []
let read: typeof useZdrStatus

beforeAll(async () => {
  mock.module("@/context/server-sdk", () => ({ useServerSDK: () => () => ({ client, event: { listen } }) }))
  mock.module("@/context/server-sync", () => ({
    useServerSync: () => () => ({ capabilities: engine, capabilitiesState: () => engine().state }),
  }))
  read = (await import("./use-zdr")).useZdrStatus
})
beforeEach(() => {
  setEngine({ state: "answered", answered: true, zeroDataRetention: true })
})
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  asked.length = 0
})
afterAll(() => {
  mock.restore()
})

/** A page that shows once what it reads has loaded, and the reader it opened with. */
function open(options?: Parameters<typeof useZdrStatus>[0]) {
  const root = document.createElement("div")
  const page: { reader?: ZdrReader } = {}
  const Page = () => {
    const reader = (page.reader = read(options))
    return solid.createMemo(() => (reader.status()?.enabled ? "ZDR is on" : "Ask anything")) as never
  }
  const close = web.render(
    () =>
      solid.createComponent(solid.Suspense, {
        fallback: "Waiting",
        get children() {
          return solid.createComponent(Page, {})
        },
      }),
    root,
  )
  cleanups.push(close)
  return { reader: page.reader!, text: () => root.textContent, close }
}

/** What a promise settled with, or "waiting". */
async function outcome(promise: Promise<boolean>) {
  await Bun.sleep(0)
  return Promise.race([promise, Promise.resolve("waiting" as const)])
}

test("a page opens before the engine has answered, and what it says is not known until then", async () => {
  const page = open()
  await Bun.sleep(0)
  expect(asked).toHaveLength(1)
  expect(page.text()).toBe("Ask anything")
  expect(page.reader.status()).toBeUndefined()
  expect(page.reader.settled()).toBe(false)
  expect(page.reader.hold()).toBe("unknown")
  expect(page.reader.answer()).toBe("reading")
  const known = page.reader.known()
  expect(await outcome(known)).toBe("waiting")

  asked[0]!(Response.json(status))
  expect(await known).toBe(true)
  expect(page.text()).toBe("ZDR is on")
  expect(page.reader.answer()).toBe("known")
  expect(page.reader.hold()).toBe("on")
  expect(await outcome(page.reader.known())).toBe(true)
  expect(asked).toHaveLength(1)
})

test("an answer that fails is not known, and waiting again asks again", async () => {
  const page = open()
  const first = page.reader.known()
  await Bun.sleep(0)
  asked[0]!(Response.json({}, { status: 500 }))
  expect(await first).toBe(false)
  expect(page.reader.answer()).toBe("failed")
  expect(page.reader.hold()).toBe("unknown")

  const second = page.reader.known()
  expect(page.reader.answer()).toBe("reading")
  expect(await outcome(second)).toBe("waiting")
  expect(asked).toHaveLength(2)
  asked[1]!(Response.json({ ...status, enabled: false }))
  expect(await second).toBe(true)
  expect(page.reader.hold()).toBeUndefined()
})

test("an engine without zero data retention is known once it has said what it supports", async () => {
  setEngine({ state: "reading", answered: false, zeroDataRetention: false })
  const page = open()
  const known = page.reader.known()
  expect(await outcome(known)).toBe("waiting")
  expect(page.reader.answer()).toBe("reading")
  setEngine({ state: "answered", answered: true, zeroDataRetention: false })
  expect(await known).toBe(true)
  expect(asked).toHaveLength(0)
})

test("nothing that waited goes on once its page has closed", async () => {
  const page = open()
  const known = page.reader.known()
  await Bun.sleep(0)
  page.close()
  asked[0]!(Response.json(status))
  expect(await known).toBe(false)
  // Asked again once closed, as a send that outlasts its page does, it says the same instead of never answering.
  expect(await page.reader.known()).toBe(false)
})

test("an answer that may have changed is not known until it is read again", async () => {
  const page = open()
  await Bun.sleep(0)
  asked[0]!(Response.json({ ...status, enabled: false }))
  expect(await page.reader.known()).toBe(true)

  // Another client or the owner's own edit turned it on: the engine reloads, and asks the silent local server first.
  say("global.disposed")
  await Bun.sleep(0)
  expect(asked).toHaveLength(2)
  expect(page.reader.answer()).toBe("reading")
  const known = page.reader.known()
  expect(await outcome(known)).toBe("waiting")
  // The page keeps showing what it last read meanwhile.
  expect(page.reader.status()?.enabled).toBe(false)

  asked[1]!(Response.json(status))
  expect(await known).toBe(true)
  expect(page.reader.hold()).toBe("on")
})

test("an answer that never comes fails at the deadline, and waiting again asks again", async () => {
  const page = open({ deadline: 30 })
  const first = page.reader.known()
  await Bun.sleep(0)
  expect(asked).toHaveLength(1)
  expect(await first).toBe(false)
  expect(page.reader.answer()).toBe("failed")

  const second = page.reader.known()
  await Bun.sleep(0)
  expect(asked).toHaveLength(2)
  asked[1]!(Response.json({ ...status, enabled: false }))
  expect(await second).toBe(true)
})

test("a reader nothing here needs yet asks only once somebody waits for it", async () => {
  const page = open({ when: () => false })
  await Bun.sleep(0)
  expect(asked).toHaveLength(0)
  const known = page.reader.known()
  await Bun.sleep(0)
  expect(asked).toHaveLength(1)
  asked[0]!(Response.json({ ...status, enabled: false }))
  expect(await known).toBe(true)
})
