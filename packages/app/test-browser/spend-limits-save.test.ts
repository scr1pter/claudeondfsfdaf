import { describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import type { SpendLimitsApi, SpendPolicy } from "@/features/economics/spend-limits-api"
import { useSpendLimits } from "@/components/settings-v2/use-spend-limits"

/** A ledger that writes at once and answers when told to, as an overloaded computer's does. */
function ledger(first: SpendPolicy) {
  const kept = { policy: first }
  const waiting: (() => void)[] = []
  const api = {
    limits: async () => kept.policy,
    status: () => new Promise<never>(() => {}),
    recent: () => new Promise<never>(() => {}),
    setLimits: (next) => {
      kept.policy = { ...kept.policy, ...next }
      const answer = kept.policy
      return new Promise((done) => waiting.push(() => done(answer)))
    },
  } satisfies SpendLimitsApi
  return { api, kept, waiting }
}

const settle = () => new Promise((done) => setTimeout(done, 5))

async function open(first: SpendPolicy, check?: Parameters<typeof useSpendLimits>[1]) {
  const fake = ledger(first)
  const root = createRoot((dispose) => ({ dispose, spend: useSpendLimits(fake.api, check) }))
  await settle()
  return { ...fake, ...root }
}

describe("saving spend limits", () => {
  test("limits saved one over the other are all kept, and the newest shows", async () => {
    const page = await open({ interactive: {}, unattended: {} })
    const saves = [
      page.spend.setLimit("interactive", "perRun", "2"),
      page.spend.setLimit("interactive", "perDay", "10"),
      page.spend.setWarnAt("interactive", "50"),
      page.spend.setLimit("unattended", "perRun", "1"),
    ]
    await settle()
    // The answers come last first when they can.
    while (page.waiting.length) {
      page.waiting.pop()!()
      await settle()
    }
    expect(await Promise.all(saves)).toEqual([true, true, true, true])
    const policy: SpendPolicy = {
      interactive: { perRun: { usd: 2, warnAt: 0.5 }, perDay: { usd: 10, warnAt: 0.5 } },
      unattended: { perRun: { usd: 1 } },
    }
    expect(page.kept.policy).toEqual(policy)
    expect(page.spend.policy()).toEqual(policy)
    page.dispose()
  })

  test("a refused save does not hold up the next one", async () => {
    const page = await open({ interactive: { perRun: { usd: 2 } }, unattended: {} })
    const save = page.api.setLimits
    page.api.setLimits = () => Promise.reject(new Error("The disk is full."))
    const refused = page.spend.setLimit("interactive", "perRun", "3")
    expect(await refused).toBe(false)
    expect(page.spend.error()).toBe("The disk is full.")
    page.api.setLimits = save
    const next = page.spend.setLimit("interactive", "perDay", "9")
    await settle()
    page.waiting.pop()!()
    expect(await next).toBe(true)
    expect(page.kept.policy.interactive).toEqual({ perRun: { usd: 2 }, perDay: { usd: 9 } })
    page.dispose()
  })
})
