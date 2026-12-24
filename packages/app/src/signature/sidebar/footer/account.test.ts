import { describe, expect, test } from "bun:test"
import type { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { accountRow, accountWords } from "./account"

const signedIn = { authenticated: true, pending: false, name: "Ana Diaz" }
const codium = (plan?: { id: string; name: string }, founding?: number): ModelPlanStatus.Status => ({
  signedIn: true,
  enabled: true,
  access: true,
  purchased: { bought: false },
  empty: false,
  low: false,
  ...(plan ? { plan: { ...plan, renewsAt: 0, cancelAtPeriodEnd: false } } : {}),
  ...(founding ? { founding: { number: founding } } : {}),
})

describe("accountRow", () => {
  test("says why a sign-in did not finish, until the next one starts", () => {
    const error = "The link may have expired; start sign-in again."
    expect(accountRow({ bridge: true, status: { authenticated: false, pending: false, error } })).toEqual({
      kind: "signed-out",
      pending: false,
      error,
    })
    expect(accountRow({ bridge: true, status: { authenticated: false, pending: true, error } })).toEqual({
      kind: "signed-out",
      pending: true,
    })
  })

  test("a build without the account bridge shows the plain line", () => {
    expect(accountRow({ bridge: false, status: signedIn })).toEqual({ kind: "workspace" })
  })

  test("signed out, or still signing in", () => {
    expect(accountRow({ bridge: true, status: { authenticated: false, pending: false } })).toEqual({
      kind: "signed-out",
      pending: false,
    })
    expect(accountRow({ bridge: true, status: { authenticated: false, pending: true } })).toEqual({
      kind: "signed-out",
      pending: true,
    })
  })

  test("the first name with the plan's own name, marked as a plan Vector sells", () => {
    expect(
      accountRow({ bridge: true, status: signedIn, codium: codium({ id: "vector-100", name: "Max" }, 12) }),
    ).toMatchObject({ kind: "account", name: "Ana", initial: "A", plan: "Max", subscribed: true, founding: true })
  })

  test("without a subscription the plan is Free, and no plan shows until it has been read", () => {
    expect(accountRow({ bridge: true, status: signedIn, codium: codium() })).toMatchObject({
      plan: "Free",
      subscribed: false,
      founding: false,
    })
    expect(accountRow({ bridge: true, status: signedIn })).toMatchObject({ plan: undefined, subscribed: false })
  })
})

test("the share left and the renewal come with a plan only", () => {
  const plan = { id: "vector-100", name: "Max" }
  expect(accountRow({ bridge: true, status: signedIn, codium: codium(plan) })).toMatchObject({
    usage: { left: undefined, at: 0, ends: false },
  })
  const paused = codium(plan)
  expect(
    accountRow({
      bridge: true,
      status: signedIn,
      codium: { ...paused, plan: { ...paused.plan!, state: "paused", action: "confirm-payment" } },
    }),
  ).toMatchObject({ usage: { notice: "Your Codium plan is paused until you confirm its payment." } })
  expect(accountRow({ bridge: true, status: signedIn, codium: codium() })).not.toHaveProperty("usage")
  expect(accountRow({ bridge: true, status: signedIn, codium: { ...codium(plan), error: "x" } })).not.toHaveProperty(
    "usage",
  )
})

describe("accountWords", () => {
  test("the words after Account: in the accessible name", () => {
    expect(accountWords({ name: "You", plan: "Codium Max", founding: false }, "Founding member")).toBe(
      "You, Codium Max",
    )
    expect(accountWords({ name: "You", plan: "Codium Max", founding: true }, "Founding member")).toBe(
      "You, Codium Max, Founding member",
    )
    expect(accountWords({ name: "You", founding: false }, "Founding member")).toBe("You")
  })
})
