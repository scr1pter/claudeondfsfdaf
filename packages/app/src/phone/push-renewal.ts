import type { PushManagerLike, SubscriptionLike } from "./push"

// Renewing this phone's alerts when the browser changes its push subscription (WP A38). Browsers rotate a
// subscription, or the push service drops one, and tell the service worker with `pushsubscriptionchange`. Until now
// the server kept the dead endpoint and the phone stopped alerting without a word. Now:
//
// - the worker (sw.ts) subscribes again with the server key the phone already used, which needs no network, and keeps
//   the new subscription here as a pending registration;
// - the app registers it at its next start with a session (`registerPending`), then asks the server to forget the old
//   endpoint;
// - when the worker cannot subscribe again, or the server refuses the new subscription, the Alerts page says alerts
//   stopped on this phone and offers to turn them on again.
//
// The record lives in this origin's IndexedDB, in a database of its own (the alert keys' database keeps its version).
// The worker bundles this file on its own (src/phone/build.ts, with no path aliases), so it imports nothing but types.

export const STALE_NOTICE = "Alerts stopped on this phone. Turn them on again."

export type RenewalRecord =
  | { kind: "pending"; endpoint: string; json: unknown; oldEndpoint?: string; at: number }
  | { kind: "stale"; oldEndpoint?: string; at: number }

export type RenewalStore = {
  read(): Promise<RenewalRecord | undefined>
  write(record: RenewalRecord): Promise<void>
  clear(): Promise<void>
}

type Api = (path: string, init: { method: string; body: unknown }) => Promise<unknown>

const DATABASE = "vector-phone-push"
const STORE = "renewal"
const KEY = "current"

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value)
const endpoint = (value: unknown) =>
  typeof value === "string" && value.length > 0 && value.length <= 2_048 ? value : undefined
/** A storage call that may reject, or throw before it returns: a failure reads as nothing stored or found. */
const quietly = <T>(work: () => Promise<T>) => Promise.resolve().then(work).catch(() => undefined)

/** A stored record, read leniently: anything malformed reads as no record. */
export function decodeRenewal(value: unknown): RenewalRecord | undefined {
  if (!isRecord(value) || typeof value.at !== "number" || !Number.isFinite(value.at)) return undefined
  const old = endpoint(value.oldEndpoint)
  const oldEndpoint = old ? { oldEndpoint: old } : {}
  if (value.kind === "stale") return { kind: "stale", ...oldEndpoint, at: value.at }
  const current = endpoint(value.endpoint)
  if (value.kind !== "pending" || !current || !isRecord(value.json)) return undefined
  return { kind: "pending", endpoint: current, json: value.json, ...oldEndpoint, at: value.at }
}

/** The Alerts page's notice for a record, or undefined. */
export function renewalNotice(record: RenewalRecord | undefined) {
  return record?.kind === "stale" ? STALE_NOTICE : undefined
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = work(database.transaction(STORE, mode).objectStore(STORE))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } finally {
    database.close()
  }
}

/** The record in this origin's IndexedDB, from the page or the worker. Without IndexedDB there is never a record. */
export function browserRenewalStore(): RenewalStore {
  return {
    async read() {
      if (!globalThis.indexedDB) return undefined
      return decodeRenewal(await run<unknown>("readonly", (store) => store.get(KEY)))
    },
    async write(record) {
      if (!globalThis.indexedDB) return
      await run("readwrite", (store) => store.put(record, KEY))
    },
    async clear() {
      if (!globalThis.indexedDB) return
      await run("readwrite", (store) => store.delete(KEY))
    },
  }
}

/**
 * The worker's answer to `pushsubscriptionchange`. With no new subscription in the event it subscribes again with the
 * old subscription's server key (or takes the browser's current subscription when the event names no old one), and
 * keeps the result as a pending registration; when it cannot, it keeps a stale record for the Alerts page. It never
 * throws, so a fault here cannot block a push or a tap.
 */
export async function renewSubscription(input: {
  oldSubscription?: SubscriptionLike | null
  newSubscription?: SubscriptionLike | null
  pushManager?: Pick<PushManagerLike, "getSubscription" | "subscribe">
  store: RenewalStore
  now?: () => number
}): Promise<RenewalRecord | undefined> {
  try {
    const old = endpoint(input.oldSubscription?.endpoint)
    const oldEndpoint = old ? { oldEndpoint: old } : {}
    const at = (input.now ?? Date.now)()
    let subscription = input.newSubscription ?? undefined
    if (!subscription) {
      const key = input.oldSubscription?.options?.applicationServerKey
      subscription = key
        ? await input.pushManager
            ?.subscribe({ userVisibleOnly: true, applicationServerKey: new Uint8Array(key) })
            .catch(() => undefined)
        : ((await input.pushManager?.getSubscription().catch(() => null)) ?? undefined)
    }
    const current = endpoint(subscription?.endpoint)
    const json = current ? subscription?.toJSON() : undefined
    const record: RenewalRecord =
      current && isRecord(json)
        ? { kind: "pending", endpoint: current, json, ...oldEndpoint, at }
        : { kind: "stale", ...oldEndpoint, at }
    await quietly(() => input.store.write(record))
    return record
  } catch {
    return undefined
  }
}

/** Whether a failed registration may go at the next start: Vector unreachable, a sign-in to renew, or a busy server. */
function retryable(cause: unknown) {
  const status = isRecord(cause) ? cause.status : undefined
  return (
    typeof status !== "number" || status === 0 || status === 401 || status === 408 || status === 429 || status >= 500
  )
}

/**
 * At the phone app's start with a session: registers a subscription the worker renewed (as turning alerts on does),
 * then asks the server to forget the old endpoint. The record is cleared once the server has the new subscription;
 * kept for the next start when Vector cannot take it now; and turned stale when the server refuses it, so the Alerts
 * page offers to turn alerts on again, which says why. It never throws.
 */
export async function registerPending(deps: { api: Api; store: RenewalStore; now?: () => number }) {
  try {
    const record = await quietly(() => deps.store.read())
    if (record?.kind !== "pending") return "none" as const
    try {
      await deps.api("/api/notify/subscribe", { method: "POST", body: { subscription: record.json } })
    } catch (cause) {
      if (retryable(cause)) return "kept" as const
      const oldEndpoint = record.oldEndpoint ? { oldEndpoint: record.oldEndpoint } : {}
      await quietly(() => deps.store.write({ kind: "stale", ...oldEndpoint, at: (deps.now ?? Date.now)() }))
      return "stale" as const
    }
    // The push service answers 410 for the old endpoint too, which deletes it on the next send; this is sooner.
    if (record.oldEndpoint && record.oldEndpoint !== record.endpoint)
      await deps.api("/api/notify/subscribe", { method: "DELETE", body: { endpoint: record.oldEndpoint } }).catch(
        () => undefined,
      )
    await quietly(() => deps.store.clear())
    return "registered" as const
  } catch {
    return "kept" as const
  }
}
