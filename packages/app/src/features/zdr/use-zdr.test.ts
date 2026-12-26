import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test"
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

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  const sync = {
    capabilities: engine,
    capabilitiesState: () => engine().state,
    rereadCapabilities: async () => undefined,
  }
  const context = (used: { client: typeof client }) => ({ sdk: { client: used.client, event: { listen } }, sync })
  mock.module("@/context/global", () => ({
    useGlobal: () => ({ ensureServerCtx: (server: { client?: typeof client }) => context({ client, ...server }) }),
  }))
  mock.module("@/context/server", () => ({ useServer: () => ({ current: {} }) }))
  mock.module("@/context/server-sync", () => ({ useServerSync: () => () => sync }))
  read = (await import("./use-zdr")).useZdrStatus
}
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

/** The answers to whatever is asked from now on, in order, and how many were given. */
const reply = (...answers: (() => Response)[]) => {
  const count = { asked: 0 }
  const timer = setInterval(() => {
    for (const resolve of asked.splice(0)) resolve(answers[Math.min(count.asked++, answers.length - 1)]!())
  }, 1)
  cleanups.push(() => clearInterval(timer))
  return count
}
const on = () => Response.json(status)
const off = () => Response.json({ ...status, enabled: false })
const failed = () => Response.json({}, { status: 500 })

test("the last question before a message leaves goes to the engine itself, and `status` follows it", async () => {
  const count = reply(off, off, on, on)
  const page = open()
  expect(await page.reader.known()).toBe(true)
  expect(count.asked).toBe(1)
  // Nothing changed: one more read, and no other.
  expect(await page.reader.confirm(1_000)).toBe(true)
  expect(count.asked).toBe(2)
  expect(page.reader.status()?.enabled).toBe(false)

  // Turned on, and the app has not heard of it: what decides the model is read again.
  expect(await page.reader.confirm(1_000)).toBe(true)
  expect(page.reader.status()?.enabled).toBe(true)
  expect(count.asked).toBe(4)
})

test("the last question fails when the engine does not answer it, and the next one asks again", async () => {
  const engine = { answer: off }
  const count = reply(() => engine.answer())
  const page = open()
  expect(await page.reader.known()).toBe(true)
  engine.answer = failed
  expect(await page.reader.confirm(1_000)).toBe(false)
  await Bun.sleep(20)
  // What the app held is not taken for an answer meanwhile.
  expect(page.reader.answer()).toBe("failed")
  const asked = count.asked
  engine.answer = off
  expect(await page.reader.confirm(1_000)).toBe(true)
  expect(count.asked).toBeGreaterThan(asked)
  expect(page.reader.answer()).toBe("known")
})

test("a message whose page went away while it was on its way still gets its last answer", async () => {
  for (const [answer, enabled] of [
    [off, false],
    [on, true],
  ] as const) {
    const count = reply(answer)
    const page = open()
    await page.reader.known()
    page.close()
    expect(await page.reader.confirm(1_000)).toBe(true)
    expect(page.reader.status()?.enabled).toBe(enabled)
    expect(count.asked).toBeGreaterThan(1)
    for (const cleanup of cleanups.splice(0)) cleanup()
  }
  reply(failed)
  const page = open()
  page.close()
  expect(await page.reader.confirm(1_000)).toBe(false)
  expect(await page.reader.ensure(1_000)).toBe(false)
})

test("asks the server it is told of, not the one selected in the app", async () => {
  const other = createVectorClient({
    baseUrl: "http://127.0.0.1:8",
    fetch: (async () => on()) as unknown as typeof fetch,
  })
  const page = open({ server: () => ({ client: other }) as never })
  expect(await page.reader.known()).toBe(true)
  expect(page.reader.hold()).toBe("on")
  expect(await page.reader.holdNow()).toBe("on")
  expect(asked).toHaveLength(0)
})
