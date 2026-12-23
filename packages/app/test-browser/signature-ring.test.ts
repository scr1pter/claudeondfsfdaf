import { afterAll, expect, mock, test } from "bun:test"
import type { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { createRoot } from "solid-js"
import type { VectorAccountStatus } from "@/vector-account"

// Only the desktop's account bridge is a stand-in; the plan's reads and the ring are the app's own.
const bridge: { account?: object } = {}
mock.module("@/context/platform", () => ({ usePlatform: () => ({ vectorAccount: bridge.account }) }))
const { ringOf, useRing } = await import("@/signature/composer/ring")
afterAll(() => mock.restore())

const RENEWS = 1_796_126_400_000

const subscriber = (left: number | undefined, more: Partial<ModelPlanStatus.Status> = {}) =>
  ({
    signedIn: true,
    plan: { name: "Max", left, renewsAt: RENEWS, cancelAtPeriodEnd: false },
    ...more,
  }) as ModelPlanStatus.Status
const signedOut = { signedIn: false } as ModelPlanStatus.Status

/** The ring under a desktop bridge whose answers the test gives by hand, in any order. */
function ringUnder() {
  const reads: ((status: ModelPlanStatus.Status) => void)[] = []
  const listeners = new Set<(status: VectorAccountStatus) => void>()
  bridge.account = {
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
    changeAccount: () => listeners.forEach((listener) => listener({ authenticated: true } as VectorAccountStatus)),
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

test("signing out takes the ring away, and signing in as someone else shows their share", async () => {
  const app = ringUnder()
  app.reads[0]!(subscriber(0.64))
  await settle()
  expect(app.ring()).toEqual({ left: 64, renewsAt: RENEWS })

  app.changeAccount()
  app.reads[1]!(signedOut)
  await settle()
  expect(app.ring()).toBeUndefined()

  app.changeAccount()
  app.reads[2]!(subscriber(0.25))
  await settle()
  expect(app.ring()).toEqual({ left: 25, renewsAt: RENEWS })

  app.dispose()
  expect(app.listeners.size).toBe(0)
})

test("an answer for the old account that arrives late is dropped", async () => {
  const app = ringUnder()
  app.changeAccount()
  app.reads[1]!(subscriber(0.25))
  await settle()
  app.reads[0]!(subscriber(0.64))
  await settle()
  expect(app.ring()).toEqual({ left: 25, renewsAt: RENEWS })
  app.dispose()
})
