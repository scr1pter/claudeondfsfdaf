import { afterAll, expect, mock, setSystemTime, test } from "bun:test"
import type { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { createRoot } from "solid-js"
import { codiumTurnEnded, type VectorAccountStatus } from "@/vector-account"

// Only the desktop's account bridge is a stand-in; the plan's reads and the ring are the app's own.
const bridge: { account?: object } = {}
mock.module("@/context/platform", () => ({ usePlatform: () => ({ vectorAccount: bridge.account }) }))
const { ringOf, useRing } = await import("@/signature/composer/ring")
afterAll(() => {
  setSystemTime()
  mock.restore()
})

const RENEWS = 1_796_126_400_000

const subscriber = (left: number | undefined, more: Partial<ModelPlanStatus.Status> = {}) =>
  ({
    signedIn: true,
    plan: { name: "Max", left, renewsAt: RENEWS, cancelAtPeriodEnd: false },
    ...more,
  }) as ModelPlanStatus.Status
const signedOut = { signedIn: false } as ModelPlanStatus.Status

/** The ring under a desktop bridge signed in as `ada`, whose answers the test gives by hand, in any order. */
function ringUnder() {
  const reads: ((status: ModelPlanStatus.Status) => void)[] = []
  const listeners = new Set<(status: VectorAccountStatus) => void>()
  const signedInAs = (email?: string) => ({ authenticated: !!email, pending: false, email }) as VectorAccountStatus
  bridge.account = {
    status: async () => signedInAs("ada"),
    codium: () => new Promise<ModelPlanStatus.Status>((resolve) => reads.push(resolve)),
    onChange: (listener: (status: VectorAccountStatus) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return createRoot((dispose) => ({
    ring: useRing(),
    reads,
    listeners,
    /** The bridge's news: who is signed in now, or nobody. */
    news: (email?: string) => listeners.forEach((listener) => listener(signedInAs(email))),
    dispose,
  }))
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

test("the ring is a subscriber's whose share can be read, and nobody else's", () => {
  expect(ringOf(subscriber(0.64))).toEqual({ left: 64, renewsAt: RENEWS })
  expect(ringOf(subscriber(0))).toEqual({ left: 0, renewsAt: RENEWS })
  expect(ringOf(undefined)).toBeUndefined()
  expect(ringOf(signedOut)).toBeUndefined()
  expect(ringOf(subscriber(undefined))).toBeUndefined()
  expect(ringOf(subscriber(0.64, { plan: undefined }))).toBeUndefined()
  expect(ringOf(subscriber(0.64, { error: "Vector could not load your Codium usage." }))).toBeUndefined()
})

const shown = (left: number) => ({ left, renewsAt: RENEWS })

test("signing out takes the ring away at once, and signing in as someone else shows only their share", async () => {
  const app = ringUnder()
  app.reads[0]!(subscriber(0.64))
  await settle()
  expect(app.ring()).toEqual(shown(64))

  // Before the plan is read again.
  app.news(undefined)
  expect(app.ring()).toBeUndefined()
  app.reads[1]!(signedOut)
  await settle()
  expect(app.ring()).toBeUndefined()

  app.news("bob")
  expect(app.ring()).toBeUndefined()
  app.reads[2]!(subscriber(0.25))
  await settle()
  expect(app.ring()).toEqual(shown(25))

  app.dispose()
  expect(app.listeners.size).toBe(0)
})

test("another account without signing out first never shows the old share, also when turns end meanwhile", async () => {
  const app = ringUnder()
  app.reads[0]!(subscriber(0.64))
  await settle()
  app.news("bob")
  codiumTurnEnded()
  app.reads[1]!(subscriber(0.3))
  await settle()
  expect(app.ring()).toEqual(shown(30))
  app.reads[2]!(subscriber(0.25))
  await settle()
  expect(app.ring()).toEqual(shown(25))
  app.dispose()
})

test("a good answer counts although a later read failed first, and an older one never replaces it", async () => {
  const app = ringUnder()
  codiumTurnEnded()
  codiumTurnEnded()
  app.reads[2]!(subscriber(undefined, { plan: undefined, error: "Vector could not load your Codium usage." }))
  await settle()
  expect(app.ring()).toBeUndefined()
  app.reads[1]!(subscriber(0.5))
  await settle()
  expect(app.ring()).toEqual(shown(50))
  app.reads[0]!(subscriber(0.64))
  await settle()
  expect(app.ring()).toEqual(shown(50))
  app.dispose()
})

test("an answer for the old account that arrives late is dropped", async () => {
  const app = ringUnder()
  app.news("bob")
  app.reads[1]!(subscriber(0.25))
  await settle()
  app.reads[0]!(subscriber(0.64))
  await settle()
  expect(app.ring()).toEqual(shown(25))
  app.dispose()
})

test("news about the same account and a failed read keep the ring", async () => {
  const app = ringUnder()
  app.reads[0]!(subscriber(0.64))
  await settle()
  app.news("ada")
  expect(app.ring()).toEqual(shown(64))
  app.reads[1]!(subscriber(undefined, { plan: undefined, error: "Vector could not load your Codium usage." }))
  await settle()
  expect(app.ring()).toEqual(shown(64))
  app.dispose()
})

test("coming back to Vector reads the plan again, at most once a minute", async () => {
  setSystemTime(new Date(RENEWS))
  const app = ringUnder()
  app.reads[0]!(subscriber(0.64))
  await settle()
  window.dispatchEvent(new Event("focus"))
  expect(app.reads.length).toBe(1)
  setSystemTime(new Date(RENEWS + 60_000))
  window.dispatchEvent(new Event("focus"))
  window.dispatchEvent(new Event("focus"))
  expect(app.reads.length).toBe(2)
  app.reads[1]!(subscriber(0.5))
  await settle()
  expect(app.ring()).toEqual(shown(50))
  app.dispose()
  setSystemTime(new Date(RENEWS + 180_000))
  window.dispatchEvent(new Event("focus"))
  expect(app.reads.length).toBe(2)
})
