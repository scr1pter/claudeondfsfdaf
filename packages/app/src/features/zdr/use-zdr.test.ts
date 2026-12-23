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
/** Each GET /zdr the app sent and has no answer to yet, oldest first. */
const asked: ((response: Response) => void)[] = []
const fetcher = () => new Promise<Response>((resolve) => asked.push(resolve))
const client = createVectorClient({ baseUrl: "http://127.0.0.1:9", fetch: fetcher as unknown as typeof fetch })
const [engine, setEngine] = solid.createSignal({ read: true, zeroDataRetention: true })
const cleanups: (() => void)[] = []
let read: typeof useZdrStatus

beforeAll(async () => {
  mock.module("@/context/global", () => ({
    useGlobal: () => ({ ensureServerCtx: () => ({ sdk: { client, event: { listen: () => () => undefined } } }) }),
  }))
  mock.module("@/context/server", () => ({ useServer: () => ({ current: {} }) }))
  mock.module("@/context/server-sync", () => ({
    useServerSync: () => () => ({ capabilities: engine, capabilitiesRead: () => engine().read }),
  }))
  read = (await import("./use-zdr")).useZdrStatus
})
beforeEach(() => {
  setEngine({ read: true, zeroDataRetention: true })
})
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  asked.length = 0
})
afterAll(() => {
  mock.restore()
})

/** A page that shows once what it reads has loaded, and the reader it opened with. */
function open() {
  const root = document.createElement("div")
  const page: { reader?: ZdrReader } = {}
  const Page = () => {
    const reader = (page.reader = read())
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
  setEngine({ read: false, zeroDataRetention: false })
  const page = open()
  const known = page.reader.known()
  expect(await outcome(known)).toBe("waiting")
  expect(page.reader.answer()).toBe("reading")
  setEngine({ read: true, zeroDataRetention: false })
  expect(await known).toBe(true)
  expect(asked).toHaveLength(0)
})

test("nothing that waited goes on once its page has closed", async () => {
  const page = open()
  const known = page.reader.known()
  await Bun.sleep(0)
  page.close()
  asked[0]!(Response.json(status))
  await Bun.sleep(5)
  expect(await outcome(known)).toBe("waiting")
})
