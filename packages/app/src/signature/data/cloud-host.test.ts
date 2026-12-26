import { afterAll, afterEach, beforeEach, describe, expect, jest, mock, test } from "bun:test"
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

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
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
}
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

const status = (sessions: object[]): Awaited<ReturnType<HostedPlatform["request"]>> => ({
  ok: true,
  body: { available: true, access: "start", plan: PLAN, sessions },
})

function desktop(input: { person?: Partial<VectorAccountStatus>; computer?: boolean; sessions?: object[] } = {}) {
  const listeners = new Set<(status: VectorAccountStatus) => void>()
  const fake = {
    person: { authenticated: true, pending: false, email: "one", ...input.person } as VectorAccountStatus,
    computer: input.computer ?? true,
    answer: status(input.sessions ?? []),
    asked: [] as string[],
    plans: 0,
    /** The plan cannot be read. */
    planless: false,
    /** Holds the answers to what is asked from now on, until each is let go. */
    held: undefined as undefined | (() => void)[],
    sign(person: Partial<VectorAccountStatus>) {
      fake.person = { authenticated: true, pending: false, ...person }
      listeners.forEach((listener) => listener(fake.person))
    },
  }
  context.platform = {
    hosted: {
      request: async (request: { kind: string }) => {
        fake.asked.push(request.kind)
        const answer = fake.answer
        if (fake.held) await new Promise<void>((done) => fake.held!.push(done))
        return answer
      },
    },
    vectorAccount: {
      status: async () => fake.person,
      codium: async () => {
        fake.plans++
        if (fake.planless) throw new Error("offline")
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
    expect([host.name(), host.setUp(), host.state(), host.running()]).toEqual(["vxs.tree.host.cloud", true, "ready", 1])
    expect(fake.asked).toEqual(["status"])
    const chat = inRoot(() => model.reading!(() => "computer"))
    await answers()
    // The chat that opens reads at once, as it does without the sidebar.
    expect([chat.live().length, fake.asked.length]).toEqual([1, 2])
    // Every 15 seconds while a job runs, every minute while none does: one read for both.
    jest.advanceTimersByTime(14_000)
    await answers()
    expect(fake.asked).toHaveLength(2)
    fake.answer = status([])
    jest.advanceTimersByTime(1_000)
    await answers()
    expect([host.state(), host.running(), fake.asked.length]).toEqual(["ready", 0, 3])
    jest.advanceTimersByTime(59_000)
    await answers()
    expect(fake.asked).toHaveLength(3)
    jest.advanceTimersByTime(1_000)
    await answers()
    expect(fake.asked).toHaveLength(4)
  })

  test("it joins a reading that was only about an ended plan's files, at its own pace", async () => {
    const fake = desktop({ sessions: [run("starting")] })
    inRoot(() => model.reading!(() => "kept"))
    await answers()
    const host = await open()
    expect([host.state(), fake.asked.length]).toEqual(["starting", 2])
    fake.answer = status([run("running")])
    jest.advanceTimersByTime(15_000)
    await answers()
    expect([host.state(), host.running()]).toEqual(["ready", 1])
  })

  test("a job that waits for the person is no running job", async () => {
    const fake = desktop({ sessions: [run("running", { handoff: { reason: "captcha", since: 1_790_000_000_000 } })] })
    const host = await open()
    expect([host.state(), host.running(), host.needs()]).toEqual(["ready", 0, 1])
    fake.answer = status([run("running")])
    jest.advanceTimersByTime(15_000)
    await answers()
    expect([host.state(), host.running(), host.needs()]).toEqual(["ready", 1, 0])
  })

  test("Vector Local is off and names no job", async () => {
    const fake = desktop({ sessions: [run("running")] })
    const host = await open()
    expect([host.state(), host.running()]).toEqual(["ready", 1])
    fake.answer = { ok: false, code: "LOCAL_OFF", message: "Vector Local is on." }
    jest.advanceTimersByTime(15_000)
    await answers()
    expect([host.setUp(), host.state(), host.running()]).toEqual([true, "off", 0])
  })

  test("one read that failed leaves what was known; with nothing known it was not reached", async () => {
    const fake = desktop({ sessions: [run("running")] })
    const failed = { ok: false, status: 502, message: "Try again shortly." } as const
    const host = await open()
    fake.answer = failed
    jest.advanceTimersByTime(15_000)
    await answers()
    expect([fake.asked.length, host.state(), host.running()]).toEqual([2, "ready", 1])
    roots.splice(0).forEach((dispose) => dispose())
    const next = await open()
    expect([next.state(), next.running()]).toEqual(["unreached", 0])
  })

  test("signing out takes it away at once and asks nothing more", async () => {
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
  })

  test("someone else never sees the first person's state, also with a chat open and a slow answer", async () => {
    const fake = desktop({ sessions: [run("running")] })
    const host = await open()
    inRoot(() => model.reading!(() => "computer"))
    await answers()
    expect(host.running()).toBe(1)
    // The first person's read is still on its way when the second signs in over them.
    fake.held = []
    jest.advanceTimersByTime(15_000)
    await answers()
    expect(fake.held).toHaveLength(1)
    fake.answer = status([])
    fake.sign({ email: "two" })
    await answers()
    expect([host.signedIn(), host.setUp(), host.state(), host.running()]).toEqual([true, true, undefined, 0])
    fake.held[0]!()
    await answers()
    expect([host.state(), host.running()]).toEqual([undefined, 0])
    // A chat that opens now shares the read that is still on its way.
    const asked = fake.asked.length
    inRoot(() => model.reading!(() => "computer"))
    await answers()
    expect(fake.asked).toHaveLength(asked)
    fake.held.slice(1).forEach((done) => done())
    await answers()
    expect([host.state(), host.running()]).toEqual(["ready", 0])
  })

  test("a chat that opens before the news of someone else's sign-in shows nothing of the first person", async () => {
    const fake = desktop({ sessions: [run("running")] })
    const host = await open()
    fake.person = { ...fake.person, email: "two" }
    fake.held = []
    inRoot(() => model.reading!(() => "computer"))
    await answers()
    expect([host.state(), host.running()]).toEqual([undefined, 0])
  })

  test("news of the same person changes nothing while it is read again", async () => {
    const fake = desktop({ sessions: [run("running")] })
    const host = await open()
    fake.held = []
    fake.sign({ email: "one", name: "One" })
    await answers()
    expect([host.setUp(), host.state(), host.running(), fake.asked.length]).toEqual([true, "ready", 1, 2])
  })

  test("a plan that could not be read is asked for again a minute later, one that was read is not", async () => {
    const fake = desktop()
    fake.planless = true
    const host = await open()
    expect([host.signedIn(), host.setUp(), fake.plans]).toEqual([true, false, 1])
    fake.planless = false
    jest.advanceTimersByTime(60_000)
    await answers()
    expect([host.setUp(), host.state(), fake.plans]).toEqual([true, "ready", 2])
    jest.advanceTimersByTime(10 * 60_000)
    await answers()
    expect(fake.plans).toBe(2)
  })

  test("a plan that keeps failing is asked for ever less often, and not while the window is hidden", async () => {
    const fake = desktop()
    fake.planless = true
    await open()
    const minutes = async (count: number) => {
      for (const _ of Array.from({ length: count })) {
        jest.advanceTimersByTime(60_000)
        await answers()
      }
      return fake.plans
    }
    // After 1, 2, 4, 8 and then every 10 minutes.
    expect([await minutes(1), await minutes(2), await minutes(4), await minutes(8)]).toEqual([2, 3, 4, 5])
    expect(await minutes(30)).toBe(8)
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" })
    expect(await minutes(30)).toBe(8)
    Reflect.deleteProperty(document, "visibilityState")
    expect(await minutes(1)).toBe(9)
  })
})

describe("its state", () => {
  const read = (sessions: object[], more: object = {}) =>
    ({ available: true, access: "start", onHold: false, plan: PLAN, sessions, ...more }) as HostedStatus

  test.each([
    ["not asked yet", undefined, undefined, 0],
    ["waiting for a job", read([]), "ready", 0],
    ["its first job on the way", read([run("starting")]), "starting", 0],
    ["one works, one starts", read([run("running"), run("starting")]), "ready", 1],
    ["the person has the controls", read([run("takeover")]), "ready", 1],
    ["saving its disk", read([run("stopping")]), "ready", 0],
    ["packing files for download", read([run("running", { mode: "download" })]), "ready", 0],
    ["on hold", read([], { onHold: true }), "off", 0],
    ["renewing, with a job still running", read([run("running")], { access: "continue" }), "ready", 1],
    ["renewing, idle", read([], { access: "continue" }), "off", 0],
  ] as const)("%s", (_, value, state, jobs) => {
    expect(model.state!(value)).toBe(state)
    expect(model.jobs!(value)).toBe(jobs)
  })

  test("a failed read counts only when nothing was known", () => {
    expect(model.state!(read([run("running")]), "unreached")).toBe("ready")
    expect(model.state!(undefined, "unreached")).toBe("unreached")
  })
})
