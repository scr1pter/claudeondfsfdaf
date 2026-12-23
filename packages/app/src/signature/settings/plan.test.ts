// Run: bun test src/signature/settings/plan.test.ts
import { expect, test } from "bun:test"
import { createRoot } from "solid-js"
import type { Platform } from "@/context/platform"
import { createSettingsPlan } from "./plan"

const ultra = { signedIn: true, entitlements: { vote: true } }

/** A desktop whose account and plan answers the test sets. */
function desktop(signedIn = true) {
  const answers = {
    account: { authenticated: signedIn, pending: false, email: signedIn ? "one" : undefined } as {
      authenticated: boolean
      pending: boolean
      email?: string
    },
    plan: async (): Promise<unknown> => ultra,
  }
  const listeners: ((next: typeof answers.account) => void)[] = []
  const platform = {
    vectorAccount: {
      status: async () => answers.account,
      onChange: (listener: (next: typeof answers.account) => void) => {
        listeners.push(listener)
        return () => {}
      },
      codium: () => answers.plan(),
      roadmap: async () => ({ ok: false, message: "" }),
    },
  } as unknown as Platform
  const signIn = (email?: string) => {
    answers.account = { authenticated: email !== undefined, pending: false, email }
    listeners.forEach((listener) => listener(answers.account))
  }
  return { answers, platform, signIn }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
const plan = (platform: Platform) => createRoot(() => createSettingsPlan(platform))

test("a plan page shows for a plan that has it, and goes on signing out", async () => {
  const { platform, signIn } = desktop()
  const facts = plan(platform)
  expect(facts.plan.roadmap).toBe(false)
  await settle()
  expect(facts.plan.roadmap).toBe(true)
  signIn()
  await settle()
  expect(facts.plan.roadmap).toBe(false)
})

test("started offline, the next opening of Settings reads the plan", async () => {
  const { platform, answers } = desktop()
  answers.plan = () => Promise.reject(new Error("offline"))
  const facts = plan(platform)
  await settle()
  expect(facts.plan.roadmap).toBe(false)
  answers.plan = async () => ultra
  await facts.refresh()
  expect(facts.plan.roadmap).toBe(true)
})

test("a failed read keeps the pages, a lapsed plan does not", async () => {
  const { platform, answers } = desktop()
  const facts = plan(platform)
  await settle()
  answers.plan = async () => ({ signedIn: true, error: "offline" })
  await facts.refresh()
  expect(facts.plan.roadmap).toBe(true)
  answers.plan = async () => ({ signedIn: true, entitlements: {} })
  await facts.refresh()
  expect(facts.plan.roadmap).toBe(false)
})

test("an expired sign-in hides the plan pages", async () => {
  const { platform, answers } = desktop()
  const facts = plan(platform)
  await settle()
  answers.plan = async () => ({ signedIn: false, error: "Your sign-in expired" })
  await facts.refresh()
  expect(facts.plan.roadmap).toBe(false)
})

test("someone else never sees the pages of the person before, even while their plan cannot be read", async () => {
  const { platform, answers, signIn } = desktop()
  const facts = plan(platform)
  await settle()
  answers.plan = () => Promise.reject(new Error("offline"))
  signIn("two")
  expect(facts.plan.roadmap).toBe(false)
  await settle()
  expect(facts.plan.roadmap).toBe(false)
})
