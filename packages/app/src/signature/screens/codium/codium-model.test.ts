// What the Codium board's cards say (U32). Run: bun test --isolate --preload ./happydom.ts <this file>
import { describe, expect, test } from "bun:test"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { FREE_ROUTER_ID } from "@vectordevai/schema/free-model"
import type { PickerModel } from "@/utils/provider-brand"
import { aim, moment, monthRefused, outsidePlan, usedMonth } from "./codium-model"

// The clock is this computer's, so the times are made on it too.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime()
const NOW = at(9, 10)

describe("a job's times", () => {
  test("a report says today or yesterday, and else the date", () => {
    expect(moment(at(9, 5, 52), NOW)).toMatchObject({ day: "today", time: "5:52" })
    expect(moment(at(8, 23, 5), NOW)).toMatchObject({ day: "yesterday", time: "23:05" })
    expect(moment(at(3, 6), NOW)).toMatchObject({ day: "other", time: "6:00" })
    // Yesterday across a month's end.
    expect(moment(new Date(2026, 10, 30, 6).getTime(), at(1, 6)).day).toBe("yesterday")
  })

  test("a job due today or within a day says the time alone, a later or a missed one its date", () => {
    expect(aim({ deliverBy: at(10, 6) }, NOW)).toEqual({ time: "6:00", date: undefined })
    expect(aim({ deliverBy: at(9, 6) }, NOW)).toEqual({ time: "6:00", date: undefined })
    expect(aim({ deliverBy: at(11, 6) }, NOW).date).toBeTruthy()
    expect(aim({ deliverBy: at(8, 6) }, NOW).date).toBeTruthy()
  })
})

describe("a month of Codium used up", () => {
  const plan = { id: "vector-100", name: "Max", left: 0, renewsAt: at(20, 12), cancelAtPeriodEnd: false }
  const used: ModelPlanStatus.Status = {
    signedIn: true,
    enabled: true,
    access: false,
    purchased: { bought: false },
    empty: true,
    low: true,
    plan,
  }

  test("names the plan and the day it renews, or ends", () => {
    expect(usedMonth(used, NOW)).toMatchObject({ plan: "Max", ends: false })
    expect(usedMonth({ ...used, plan: { ...plan, cancelAtPeriodEnd: true } }, NOW)).toMatchObject({ ends: true })
    // A smaller plan takes over then: Max does not renew. A plan that was cancelled since ends all the same.
    const scheduled = { id: "vector-50", name: "Pro", at: at(21, 12) }
    expect(usedMonth({ ...used, plan: { ...plan, scheduled } }, NOW)).toMatchObject({ plan: "Max", next: "Pro" })
    expect(usedMonth({ ...used, plan: { ...plan, scheduled, cancelAtPeriodEnd: true } }, NOW)).toEqual(
      usedMonth({ ...used, plan: { ...plan, cancelAtPeriodEnd: true } }, NOW),
    )
  })

  test("is claimed only while the account says so", () => {
    expect(usedMonth(undefined, NOW)).toBeUndefined()
    expect(usedMonth({ ...used, signedIn: false }, NOW)).toBeUndefined()
    expect(usedMonth({ ...used, error: "Vector could not load your Codium usage." }, NOW)).toBeUndefined()
    expect(usedMonth({ ...used, empty: false }, NOW)).toBeUndefined()
    expect(usedMonth({ ...used, enabled: false }, NOW)).toBeUndefined()
    expect(usedMonth({ ...used, plan: undefined }, NOW)).toBeUndefined()
    expect(usedMonth({ ...used, plan: { ...plan, state: "paused" } }, NOW)).toBeUndefined()
    expect(usedMonth({ ...used, plan: { ...plan, state: "frozen" } }, NOW)).toBeUndefined()
    // Read before the month renewed.
    expect(usedMonth(used, plan.renewsAt)).toBeUndefined()
  })

  test("a refusal that names a payment, a bigger plan or signing in keeps today's card", () => {
    const text = "You've used this month's Vector Codium."
    expect(monthRefused("credits", `${text} See plans at ${ModelPlanStatus.PURCHASE_URL}`)).toBe(true)
    expect(monthRefused("credits", text)).toBe(true)
    expect(monthRefused("credits", `${text} Update your card at ${ModelPlanStatus.MANAGE_URL}`)).toBe(false)
    expect(monthRefused("credits", `${text} Change plan at ${ModelPlanStatus.MANAGE_URL}`)).toBe(false)
    expect(monthRefused("sign-in", text)).toBe(false)
    expect(monthRefused("unavailable", text)).toBe(false)
  })
})

describe("the models outside the plan", () => {
  const model = (provider: string, id: string, fields: Record<string, unknown> = {}) => {
    const { source, ...rest } = fields
    return {
      id,
      name: id,
      provider: { id: provider, name: provider, source: source ?? "api" },
      cost: { input: 3, output: 3, cache: { read: 0, write: 0 } },
      limit: { context: 128_000 },
      capabilities: { toolcall: true, output: { text: true } },
      ...rest,
    } as unknown as PickerModel
  }
  const plan = model("vector-plan", "vector/codium-auto", { source: "custom", codium: { auto: {} } })
  const shared = (id: string, dataPolicy: string) =>
    model("vector", id, {
      source: "custom",
      cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
      freeModel: { source: "shared", dataPolicy },
    })
  const free = shared("free-one", "no-training")
  const router = shared(FREE_ROUTER_ID, "may-train")
  const box = model("gpu-box", "coder", { source: "config" })
  const [first, second] = [model("anthropic", "own-one"), model("anthropic", "own-two")]
  const all = [plan, free, first, second, box]
  const offered = (input: Partial<Parameters<typeof outsidePlan>[0]> = {}) =>
    outsidePlan({
      models: all,
      recent: [],
      popular: ["anthropic"],
      hosted: (item) => item.provider.id === "gpu-box",
      now: NOW,
      freeUsed: false,
      ...input,
    }).map((item) => [item.model.id, item.group])

  test("one of each kind: the person's own server first, then their key, then a free one", () => {
    expect(offered()).toEqual([
      ["coder", "local"],
      ["own-one", "key"],
    ])
    expect(offered({ models: [plan, free, first] })).toEqual([
      ["own-one", "key"],
      ["free-one", "free"],
    ])
  })

  test("a model used lately takes a place, and a Codium one never", () => {
    expect(offered({ recent: [plan, second, undefined, free] })).toEqual([
      ["own-two", "key"],
      ["free-one", "free"],
    ])
    // The rows keep their order whichever was used last.
    expect(offered({ recent: [first, box] })).toEqual(offered({ recent: [box, first] }))
  })

  test("the free one is never the router, which may train, unless the person used it", () => {
    const models = [plan, router, shared("training-one", "may-train"), free]
    expect(offered({ models })).toEqual([["free-one", "free"]])
    expect(offered({ models: [plan, router] })).toEqual([])
    expect(offered({ models, recent: [router] })).toEqual([
      [FREE_ROUTER_ID, "free"],
      ["free-one", "free"],
    ])
  })

  test("no free model once today's free limit is used, and nothing without another model", () => {
    expect(offered({ models: [plan, free], freeUsed: true })).toEqual([])
    expect(offered({ models: [plan] })).toEqual([])
  })
})
