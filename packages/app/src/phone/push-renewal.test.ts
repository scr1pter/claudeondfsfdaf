import { describe, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { phoneApi } from "./api"
import type { PushManagerLike, SubscriptionLike } from "./push"
import {
  decodeRenewal,
  registerPending,
  renewalNotice,
  renewSubscription,
  STALE_NOTICE,
  type RenewalRecord,
  type RenewalStore,
} from "./push-renewal"

// WP A38 follow-up (v2 item phone-pushsubscriptionchange): when the browser changes or drops the phone's push
// subscription, the service worker subscribes again with the server key the phone already used and keeps the result
// for the app to register at its next start; when that fails, the Alerts page says alerts stopped. These run against
// fakes of the browser's push manager, the record's storage and the API: no push service and no network.

const DIR = import.meta.dir
const NOW = 1_700_000_000_000
const session = { accessToken: "session-token", refreshToken: "r", expiresAt: NOW + 3_600_000 }
const serverKey = new Uint8Array(65).fill(4)
const OLD = "https://fcm.googleapis.com/fcm/send/old"
const NEW = "https://fcm.googleapis.com/fcm/send/new"

function subscription(endpoint: string, key: Uint8Array | null = serverKey): SubscriptionLike {
  return {
    endpoint,
    options: { applicationServerKey: key ? key.slice().buffer : null },
    toJSON: () => ({ endpoint, keys: { p256dh: "p", auth: "a" } }),
    unsubscribe: async () => true,
  }
}

function memoryStore(initial?: RenewalRecord) {
  let value = initial
  const store: RenewalStore = {
    read: async () => value,
    write: async (record) => {
      value = record
    },
    clear: async () => {
      value = undefined
    },
  }
  return { store, current: () => value }
}

function manager(options: { fail?: boolean; current?: SubscriptionLike | null } = {}) {
  const subscribed: { userVisibleOnly: boolean; applicationServerKey: number[] }[] = []
  const pushManager: Pick<PushManagerLike, "getSubscription" | "subscribe"> = {
    getSubscription: async () => options.current ?? null,
    subscribe: async (input) => {
      subscribed.push({ userVisibleOnly: input.userVisibleOnly, applicationServerKey: [...input.applicationServerKey] })
      if (options.fail) throw new Error("AbortError: the push service refused")
      return subscription(NEW)
    },
  }
  return { pushManager, subscribed }
}

/** The app's wiring (app.tsx): the real phoneApi with the session, against a fake of the site's API. */
function api(answer: { post?: number; remove?: number; offline?: boolean } = {}) {
  const calls: { url: string; method: string; body?: unknown; authorization?: string }[] = []
  const fetcher = async (url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>
    const method = init?.method ?? "GET"
    calls.push({
      url,
      method,
      ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
      ...(headers.authorization ? { authorization: headers.authorization } : {}),
    })
    if (method === "POST" && answer.offline) throw new TypeError("Failed to fetch")
    const status = method === "POST" ? (answer.post ?? 200) : (answer.remove ?? 200)
    return new Response(
      JSON.stringify(status === 200 ? { ok: true } : { error: { code: "MODEL_PLAN_REQUIRED", message: "x" } }),
      { status, headers: { "content-type": "application/json" } },
    )
  }
  return {
    calls,
    api: (route: string, init: { method: string; body: unknown }) => phoneApi(route, session, init, fetcher),
  }
}

/** What a promise settled to; a rejection reads as "threw", so a test can say it never happens. */
const settles = <T>(promise: Promise<T>) => promise.then((value) => value, () => "threw" as const)

const pending = (oldEndpoint: string | null = OLD): RenewalRecord => ({
  kind: "pending",
  endpoint: NEW,
  json: { endpoint: NEW, keys: { p256dh: "p", auth: "a" } },
  ...(oldEndpoint ? { oldEndpoint } : {}),
  at: NOW - 60_000,
})

describe("renewSubscription (the service worker's pushsubscriptionchange)", () => {
  test("renewal without a new subscription subscribes again with the old key and keeps it pending", async () => {
    const { store, current } = memoryStore()
    const { pushManager, subscribed } = manager()
    const record = await renewSubscription({
      oldSubscription: subscription(OLD),
      newSubscription: null,
      pushManager,
      store,
      now: () => NOW,
    })
    expect(subscribed).toEqual([{ userVisibleOnly: true, applicationServerKey: [...serverKey] }])
    const expected = {
      kind: "pending",
      endpoint: NEW,
      json: { endpoint: NEW, keys: { p256dh: "p", auth: "a" } },
      oldEndpoint: OLD,
      at: NOW,
    }
    expect(current()).toEqual(expected)
    expect(record).toEqual(expected)
    expect(renewalNotice(current())).toBeUndefined()
  })

  test("a new subscription the event already carries is kept pending without subscribing again", async () => {
    const { store, current } = memoryStore()
    const { pushManager, subscribed } = manager()
    await renewSubscription({
      oldSubscription: subscription(OLD),
      newSubscription: subscription(NEW),
      pushManager,
      store,
      now: () => NOW,
    })
    expect(subscribed).toEqual([])
    expect(current()).toMatchObject({ kind: "pending", endpoint: NEW, oldEndpoint: OLD })
  })

  test("a subscribe failure keeps a stale record, and the Alerts page says alerts stopped", async () => {
    const { store, current } = memoryStore()
    const { pushManager, subscribed } = manager({ fail: true })
    await renewSubscription({ oldSubscription: subscription(OLD), pushManager, store, now: () => NOW })
    expect(subscribed).toHaveLength(1)
    expect(current()).toEqual({ kind: "stale", oldEndpoint: OLD, at: NOW })
    expect(renewalNotice(current())).toBe(STALE_NOTICE)
    expect(STALE_NOTICE).toBe("Alerts stopped on this phone. Turn them on again.")

    // With no key to subscribe with and no subscription left in the browser, the same.
    const keyless = memoryStore()
    await renewSubscription({
      oldSubscription: subscription(OLD, null),
      pushManager: manager().pushManager,
      store: keyless.store,
      now: () => NOW,
    })
    expect(keyless.current()).toEqual({ kind: "stale", oldEndpoint: OLD, at: NOW })
  })

  test("storage that throws never makes the renewal throw", async () => {
    const rejecting: RenewalStore = {
      read: () => Promise.reject(new Error("QuotaExceededError")),
      write: () => Promise.reject(new Error("QuotaExceededError")),
      clear: () => Promise.reject(new Error("QuotaExceededError")),
    }
    const throwing: RenewalStore = {
      read: () => {
        throw new Error("InvalidStateError")
      },
      write: () => {
        throw new Error("InvalidStateError")
      },
      clear: () => {
        throw new Error("InvalidStateError")
      },
    }
    for (const store of [rejecting, throwing]) {
      const renewed = await settles(
        renewSubscription({ oldSubscription: subscription(OLD), pushManager: manager().pushManager, store }),
      )
      expect(renewed).toMatchObject({ kind: "pending", endpoint: NEW })
      const refused = manager({ fail: true }).pushManager
      const failed = await settles(
        renewSubscription({ oldSubscription: subscription(OLD), pushManager: refused, store }),
      )
      expect(failed).toMatchObject({ kind: "stale", oldEndpoint: OLD })
      // Without a push manager at all (an older worker scope), nothing throws either.
      expect(await settles(renewSubscription({ oldSubscription: subscription(OLD), store }))).toMatchObject({
        kind: "stale",
      })
    }
  })
})

describe("registerPending (the app's next start with a session)", () => {
  test("a pending subscription is posted once, the old endpoint deleted and the record cleared", async () => {
    const { store, current } = memoryStore(pending())
    const fake = api()
    expect(await registerPending({ api: fake.api, store })).toBe("registered")
    expect(fake.calls).toEqual([
      {
        url: "/api/notify/subscribe",
        method: "POST",
        body: { subscription: { endpoint: NEW, keys: { p256dh: "p", auth: "a" } } },
        authorization: "Bearer session-token",
      },
      {
        url: "/api/notify/subscribe",
        method: "DELETE",
        body: { endpoint: OLD },
        authorization: "Bearer session-token",
      },
    ])
    expect(current()).toBeUndefined()
    // The next start finds nothing to register.
    expect(await registerPending({ api: fake.api, store })).toBe("none")
    expect(fake.calls).toHaveLength(2)
  })

  test("a failed delete of the old endpoint still clears the record; no old endpoint means no delete", async () => {
    const failing = memoryStore(pending())
    const refused = api({ remove: 500 })
    expect(await registerPending({ api: refused.api, store: failing.store })).toBe("registered")
    expect(failing.current()).toBeUndefined()

    const fresh = memoryStore(pending(null))
    const fake = api()
    expect(await registerPending({ api: fake.api, store: fresh.store })).toBe("registered")
    expect(fake.calls.map((call) => call.method)).toEqual(["POST"])
  })

  test("a registration Vector cannot take now stays pending for the next start, and nothing is deleted", async () => {
    for (const answer of [{ offline: true }, { post: 401 }, { post: 429 }, { post: 503 }]) {
      const { store, current } = memoryStore(pending())
      const fake = api(answer)
      expect({ answer, result: await registerPending({ api: fake.api, store }) }).toEqual({ answer, result: "kept" })
      expect({ answer, record: current() }).toEqual({ answer, record: pending() })
      expect(fake.calls.map((call) => call.method)).toEqual(["POST"])
    }
  })

  test("a registration the server refuses turns stale, so the Alerts page offers to turn alerts on again", async () => {
    const { store, current } = memoryStore(pending())
    const fake = api({ post: 402 })
    expect(await registerPending({ api: fake.api, store, now: () => NOW })).toBe("stale")
    expect(current()).toEqual({ kind: "stale", oldEndpoint: OLD, at: NOW })
    expect(renewalNotice(current())).toBe(STALE_NOTICE)
    expect(fake.calls.map((call) => call.method)).toEqual(["POST"])
  })

  test("storage that throws never makes the registration throw, and a stale record is not registered", async () => {
    const throwing: RenewalStore = {
      read: () => {
        throw new Error("InvalidStateError")
      },
      write: () => Promise.reject(new Error("InvalidStateError")),
      clear: () => Promise.reject(new Error("InvalidStateError")),
    }
    const fake = api()
    expect(await settles(registerPending({ api: fake.api, store: throwing }))).toBe("none")
    const rejecting: RenewalStore = { ...throwing, read: () => Promise.reject(new Error("InvalidStateError")) }
    expect(await settles(registerPending({ api: fake.api, store: rejecting }))).toBe("none")
    const stale = memoryStore({ kind: "stale", oldEndpoint: OLD, at: NOW })
    expect(await registerPending({ api: fake.api, store: stale.store })).toBe("none")
    expect(fake.calls).toEqual([])
    // A pending record whose clear fails afterwards still counts as registered.
    const unclearable: RenewalStore = {
      ...throwing,
      read: async () => pending(),
      clear: () => {
        throw new Error("InvalidStateError")
      },
    }
    expect(await settles(registerPending({ api: fake.api, store: unclearable }))).toBe("registered")
  })
})

test("a stored record is read leniently: anything malformed reads as no record", () => {
  expect(decodeRenewal(pending())).toEqual(pending())
  expect(decodeRenewal({ kind: "stale", at: NOW })).toEqual({ kind: "stale", at: NOW })
  for (const value of [
    undefined,
    null,
    "pending",
    [],
    { kind: "pending", endpoint: NEW, json: {}, at: "now" },
    { kind: "pending", endpoint: "", json: {}, at: NOW },
    { kind: "pending", endpoint: NEW, json: "x", at: NOW },
    { kind: "other", at: NOW },
  ])
    expect({ value, decoded: decodeRenewal(value) }).toEqual({ value, decoded: undefined })
})

describe("wiring (sources)", () => {
  const read = async (...file: string[]) => (await readFile(path.join(DIR, ...file), "utf8")).replace(/\s+/g, " ")

  test("the service worker handles pushsubscriptionchange inside waitUntil, with a catch", async () => {
    const text = await read("sw.ts")
    const start = text.indexOf('worker.addEventListener("pushsubscriptionchange"')
    expect(start).toBeGreaterThan(-1)
    const handler = text.slice(start)
    // The whole handler is wrapped, and the renewal runs inside waitUntil with its own catch.
    expect(handler.startsWith('worker.addEventListener("pushsubscriptionchange", (event) => { try {')).toBe(true)
    expect(handler).toContain("try { event.waitUntil( renewSubscription({")
    expect(handler).toContain("oldSubscription: event.oldSubscription")
    expect(handler).toContain("newSubscription: event.newSubscription")
    expect(handler).toContain("store: browserRenewalStore()")
    expect(handler).toContain("}).catch(() => undefined), ) } catch {")
    // Still no fetch handler: nothing an account sees is cached on the phone.
    expect(text).not.toContain('addEventListener("fetch"')
  })

  test("the app registers a pending renewal at start; sign-out and the Alerts switch clear the record", async () => {
    const between = (text: string, from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to))
    const app = await read("app.tsx")
    expect(app).toContain("void registerPending({")
    const leave = between(app, "const leave = async", 'setPhase({ kind: "signed-out", config })')
    expect(leave).toContain("await browserRenewalStore() .clear() .catch(() => undefined)")
    const alerts = await read("routes", "notifications.tsx")
    const change = between(alerts, "const change = async", "mutate(await alertsState(deps))")
    expect(change).toContain("await renewal.clear().catch(() => undefined)")
    expect(alerts).toContain("<Notice text={stale()} />")
  })
})
