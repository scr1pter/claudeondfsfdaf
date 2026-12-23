import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, mock, test } from "bun:test"
import type { HostedPlatform } from "@/context/platform"
import type { HostedStatus } from "@/features/cloud/hosted/hosted-model"
import type { VectorAccountStatus } from "@/vector-account"
import type { cloudHostState, cloudJobs, useCloudHost } from "./cloud-host"

// The real hook and the real shared reading, on Solid's browser build and against a desktop that counts what it is
// asked. Only the contexts are replaced.
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)

const context: { platform: object } = { platform: {} }
const model: {
  state?: typeof cloudHostState
  jobs?: typeof cloudJobs
  use?: typeof useCloudHost
  reading?: typeof import("@/features/cloud/hosted/hosted-reading").useHostedReading
  changed?: () => void
} = {}
const roots: (() => void)[] = []

beforeAll(async () => {
  mock.module("@/context/platform", () => ({ usePlatform: () => context.platform }))
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/context/settings", () => ({
    useSettings: () => ({ ready: () => true, shell: { signature: () => true } }),
  }))
  const host = await import("./cloud-host")
  Object.assign(model, {
    state: host.cloudHostState,
    jobs: host.cloudJobs,
    use: host.useCloudHost,
    reading: (await import("@/features/cloud/hosted/hosted-reading")).useHostedReading,
    changed: (await import("@/vector-account")).codiumChanged,
  })
})
beforeEach(() => jest.useFakeTimers())
afterEach(() => {
  roots.splice(0).forEach((dispose) => dispose())
  jest.useRealTimers()
  // Drops the minute's shared plan read between tests.
  model.changed!()
})
afterAll(() => mock.restore())

const PLAN = { computers: 1, hours: 20, jobMinutes: 240, diskDays: 7, sizes: ["standard"], browser: true }
const HOUR = 3_600_000
const run = (state: string, more: object = {}) => ({
  id: `hs_${"a".repeat(26)}`,
  state,
  computer: 1,
  size: "standard",
  title: "Fix the flaky login test",
  createdAt: 1_790_000_000_000,
  deadline: 1_790_000_000_000 + HOUR,
  ...more,
})

function desktop(input: { person?: Partial<VectorAccountStatus>; computer?: boolean; sessions?: object[] } = {}) {
  const listeners = new Set<(status: VectorAccountStatus) => void>()
  const fake = {
    person: { authenticated: true, pending: false, email: "one", ...input.person } as VectorAccountStatus,
    computer: input.computer ?? true,
    answer: {
      ok: true,
      body: { available: true, access: "start", plan: PLAN, sessions: input.sessions ?? [] },
    } as Awaited<ReturnType<HostedPlatform["request"]>>,
    asked: [] as string[],
    plans: 0,
    sign(person: Partial<VectorAccountStatus>) {
      fake.person = { authenticated: true, pending: false, ...person }
      listeners.forEach((listener) => listener(fake.person))
    },
  }
  context.platform = {
    hosted: {
      request: async (request: { kind: string }) => {
        fake.asked.push(request.kind)
        return fake.answer
      },
    },
    vectorAccount: {
      status: async () => fake.person,
      codium: async () => {
        fake.plans++
        return {
          signedIn: true,
          customer: true,
          listed: ["computer"],
          entitlements: fake.computer ? { hosted: PLAN } : {},
        }
      },
      onChange: (listener: (status: VectorAccountStatus) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
  }
  return fake
}

const inRoot = <T>(make: () => T) =>
  solid.createRoot((dispose) => {
    roots.push(dispose)
    return make()
  })
/** Lets every answer that is ready arrive; no timer runs. */
const answers = async () => {
  for (const _ of Array.from({ length: 30 })) await Promise.resolve()
}
const open = async () => {
  const host = inRoot(() => model.use!())
  await answers()
  return host
}

describe("the sidebar's cloud computer", () => {
  test("signed out: nothing is asked, not even the plan", async () => {
    const fake = desktop({ person: { authenticated: false, email: undefined } })
    const host = await open()
    jest.advanceTimersByTime(10 * 60_000)
    await answers()
    expect([host.signedIn(), host.setUp(), host.state(), host.running()]).toEqual([false, false, undefined, 0])
    expect([fake.plans, fake.asked]).toEqual([0, []])
  })

  test("no cloud computer in the plan: the service is never asked", async () => {
    const fake = desktop({ computer: false })
    const host = await open()
    jest.advanceTimersByTime(10 * 60_000)
    await answers()
    expect([host.signedIn(), host.setUp(), host.state()]).toEqual([true, false, undefined])
    expect([fake.plans, fake.asked]).toEqual([1, []])
  })

  test("an app without the cloud computer reads nothing", async () => {
    const fake = desktop()
    context.platform = { ...context.platform, hosted: undefined }
    const host = await open()
    expect([host.signedIn(), host.setUp(), fake.plans]).toEqual([false, false, 0])
  })

  test("a computer at work is ready with its jobs, and shares the composer's reading", async () => {
    const fake = desktop({ sessions: [run("running")] })
    const host = await open()
    inRoot(() => model.reading!(() => "computer"))
    await answers()
    expect([host.name(), host.setUp(), host.state(), host.running()]).toEqual(["vxs.tree.host.cloud", true, "ready", 1])
    expect(fake.asked).toEqual(["status"])
    // Every 15 seconds while a job runs, every minute while none does: one read for both.
    jest.advanceTimersByTime(14_000)
    await answers()
    expect(fake.asked).toHaveLength(1)
    fake.answer = { ok: true, body: { available: true, access: "start", plan: PLAN, sessions: [] } }
    jest.advanceTimersByTime(1_000)
    await answers()
    expect([host.state(), host.running(), fake.asked.length]).toEqual(["ready", 0, 2])
    jest.advanceTimersByTime(59_000)
    await answers()
    expect(fake.asked).toHaveLength(2)
    jest.advanceTimersByTime(1_000)
    await answers()
    expect(fake.asked).toHaveLength(3)
  })

  test("Vector Local, or no answer, is off and names no job", async () => {
    const fake = desktop({ sessions: [run("running")] })
    const host = await open()
    expect([host.state(), host.running()]).toEqual(["ready", 1])
    fake.answer = { ok: false, code: "LOCAL_OFF", message: "Vector Local is on." }
    jest.advanceTimersByTime(15_000)
    await answers()
    expect([host.setUp(), host.state(), host.running()]).toEqual([true, "off", 0])
  })

  test("signing out takes it away at once; someone else gets their own", async () => {
    const fake = desktop({ sessions: [run("running")] })
    const host = await open()
    expect(host.setUp()).toBe(true)
    fake.sign({ authenticated: false })
    await answers()
    expect([host.signedIn(), host.setUp(), host.state(), host.running()]).toEqual([false, false, undefined, 0])
    const asked = fake.asked.length
    jest.advanceTimersByTime(10 * 60_000)
    await answers()
    expect(fake.asked).toHaveLength(asked)
    fake.computer = false
    fake.sign({ email: "two" })
    await answers()
    expect([host.signedIn(), host.setUp(), fake.asked.length]).toEqual([true, false, asked])
  })
})

describe("its state", () => {
  const status = (sessions: object[], more: object = {}) =>
    ({ available: true, access: "start", onHold: false, plan: PLAN, sessions, ...more }) as HostedStatus

  test.each([
    ["not asked yet", undefined, undefined, 0],
    ["waiting for a job", status([]), "ready", 0],
    ["its first job on the way", status([run("starting")]), "starting", 0],
    ["one works, one starts", status([run("running"), run("starting")]), "ready", 1],
    ["the person has the controls", status([run("takeover")]), "ready", 1],
    ["saving its disk", status([run("stopping")]), "ready", 0],
    ["packing files for download", status([run("running", { mode: "download" })]), "ready", 0],
    ["on hold", status([], { onHold: true }), "off", 0],
    ["renewing, with a job still running", status([run("running")], { access: "continue" }), "ready", 1],
    ["renewing, idle", status([], { access: "continue" }), "off", 0],
  ] as const)("%s", (_, value, state, jobs) => {
    expect(model.state!(value, false)).toBe(state)
    expect(model.jobs!(value)).toBe(jobs)
  })

  test("a failed read is off, whatever was known", () => {
    expect(model.state!(status([run("running")]), true)).toBe("off")
  })
})
