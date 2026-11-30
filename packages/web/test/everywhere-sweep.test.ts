import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test"
import { randomBytes, randomInt, randomUUID } from "node:crypto"
import { SWITCH_NAMES } from "../../../api/_lib/codium-switches"
import { TOMBSTONE_KEEP_MS } from "../../../api/_lib/codium-tombstone"
import { readAudit } from "../../../api/_lib/everywhere/audit"
import { ENV_NAMES, readConfig, type EverywhereConfig } from "../../../api/_lib/everywhere/config"
import { CLOSING_STALE_MS, eraseEverywhereAccount, eraseInstallation, sweepClosing } from "../../../api/_lib/everywhere/erase"
import { createJobEvents, postPending } from "../../../api/_lib/everywhere/events"
import { readInstallState, recordInstall, setMapping } from "../../../api/_lib/everywhere/identity"
import {
  claimJob,
  dispatchJob,
  encodeJobRecord,
  offerJob,
  readJob,
  refuseJob,
  settleDispatched,
  startDispatched,
  sweepDue,
  type JobRecord,
} from "../../../api/_lib/everywhere/jobs"
import { everywhereKeys } from "../../../api/_lib/everywhere/keys"
import { storeUnavailable, type Store, type StoreCommand } from "../../../api/_lib/everywhere/store"
import { createSweep } from "../../../api/_lib/everywhere/sweep"
import { createJobId, TIMING } from "../../../packages/schema/src/everywhere"
import { everywhereEnv, RouteHarness, secret } from "./lib/everywhere-account"
import { installFetchGuard } from "./lib/everywhere-fetch-guard"
import { seedJobAuthority } from "./lib/everywhere-job-authority"
import { routerFixture } from "./lib/everywhere-router"
import { slackFixture } from "./lib/everywhere-slack"
import { realRedis, testEverywhereStore, useKv, type RealRedis } from "./lib/everywhere-store"

installFetchGuard()
const harness = new RouteHarness()
const NONE = { finished: 0, scrubbed: 0, uncertain: 0 }
beforeAll(() => harness.start())
afterAll(() => harness.stop())

test("a silent laptop is ended and its fixed result posts within the next sweep", async () => {
  const f = routerFixture()
  const job = await f.create()
  await offerJob(f.context(), job.jid)
  await claimJob(f.context(), { account: f.account, jid: job.jid, device: f.computer })
  f.fake.clock.advance(TIMING.leaseMs + 60_000)
  const cronSecret = secret()
  harness.mount({ "/sweep": createSweep({ config: () => ({ ...f.config, cronSecret }), context: f.context,
    platforms: () => ({ slack: f.adapter }), stopped: async () => false }) })
  expect((await harness.call("GET", "/sweep", { token: cronSecret })).status).toBe(200)
  expect((await readJob(f.store, job.jid))?.state).toBe("lost")
  expect(JSON.stringify(f.calls)).toContain("stopped answering")
  expect(f.fake.sorted(everywhereKeys.jobsPosts())).toHaveLength(0)
})

test("the terminal transition atomically queues a reply even if the HTTP event never ran", async () => {
  const f = routerFixture()
  const job = await f.create()
  await refuseJob(f.context(), job.jid, "not-mapped")
  expect(f.fake.sorted(everywhereKeys.jobsPosts())).toEqual([job.jid])
  expect(await postPending(f.context, { slack: f.adapter })).toBe(1)
  expect(f.calls.filter((call) => call.kind === "finish")).toHaveLength(1)
})

test("failed posting stays queued and retries once its bounded lock expires", async () => {
  const f = routerFixture()
  const job = await f.create()
  await refuseJob(f.context(), job.jid, "not-mapped")
  let attempts = 0
  f.adapter.finish = async () => { attempts++; if (attempts === 1) throw new Error("fake outage") }
  const events = createJobEvents(f.context, { slack: f.adapter })
  await expect(events.ended!({ job: (await readJob(f.store, job.jid))! })).rejects.toThrow("fake outage")
  expect(await postPending(f.context, { slack: f.adapter })).toBe(0)
  f.fake.clock.advance(60_000)
  expect(await postPending(f.context, { slack: f.adapter })).toBe(1)
  expect(attempts).toBe(2)
  expect(await postPending(f.context, { slack: f.adapter })).toBe(0)
})

test("a full page of newer or unavailable-platform records cannot starve a deliverable reply", async () => {
  for (const unreadable of [true, false]) {
    const f = routerFixture()
    const job = await f.create()
    const ended = await refuseJob(f.context(), job.jid, "not-mapped")
    if (!ended.ok) throw new Error("Fixture must end")
    const blocked: string[] = []
    for (let index = 0; index < 200; index++) {
      const jid = createJobId(f.fake.clock.now + index + 1)
      blocked.push(jid)
      await f.store(["SET", everywhereKeys.job(jid), unreadable ? '{"version":999,"state":"future"}' : encodeJobRecord({
        ...ended.job, jid, platform: "linear", installation: `linear:${randomUUID()}`, issue: { key: "ENG-123" },
      })])
      await f.store(["ZADD", everywhereKeys.jobsPosts(), f.fake.clock.now - 1, jid])
    }
    expect(await postPending(f.context, { slack: f.adapter })).toBe(0)
    expect(await f.store(["ZSCORE", everywhereKeys.jobsPosts(), blocked[0]!])).toBe(String(f.fake.clock.now + 60_000))
    expect(await f.store(["GET", everywhereKeys.job(blocked[0]!)])).not.toBeNull()
    expect(await postPending(f.context, { slack: f.adapter })).toBe(1)
    expect(f.calls.filter((call) => call.kind === "finish")).toHaveLength(1)
    expect(f.fake.sorted(everywhereKeys.jobsPosts())).toHaveLength(200)
  }
})

test("the sweep requires its exact configured bearer before any store call", async () => {
  const f = routerFixture()
  let calls = 0
  harness.mount({ "/locked": createSweep({ config: () => ({ ...f.config, cronSecret: secret() }),
    context: () => { calls++; throw new Error("must not read") } }) })
  expect((await harness.call("GET", "/locked")).status).toBe(401)
  expect(calls).toBe(0)
})

test("job-body expiration is never turned into an offer", async () => {
  const f = routerFixture()
  const job = await f.create()
  f.fake.clock.advance(2 * 60 * 60_000 + 1)
  await sweepDue(f.context())
  expect((await readJob(f.store, job.jid))?.state).toBe("expired")
  expect(f.calls.some((call) => call.kind === "offer")).toBe(false)
})

/** A sweep whose switch, store and platforms each record their use and then throw. */
function counting(f: ReturnType<typeof routerFixture>, config: () => EverywhereConfig, calls: string[]) {
  return createSweep({
    config,
    context: () => {
      calls.push("context")
      return {
        ...f.context(),
        store: async () => {
          calls.push("store")
          throw new Error("must not read the store")
        },
      }
    },
    platforms: () => {
      calls.push("platforms")
      throw new Error("must not build platforms")
    },
    stopped: async () => {
      calls.push("switch")
      throw new Error("must not read the switch")
    },
  })
}

test("while the feature is off the sweep answers enabled:false before any switch, store or platform call", async () => {
  const f = routerFixture()
  const job = await f.create()
  await offerJob(f.context(), job.jid)
  await claimJob(f.context(), { account: f.account, jid: job.jid, device: f.computer })
  f.fake.clock.advance(TIMING.leaseMs + 60_000)
  const before = await readJob(f.store, job.jid)
  const seen = f.fake.commands.length
  const cronSecret = secret()
  const off = [
    {},
    { [ENV_NAMES.enabled]: "true" },
    { ...everywhereEnv(), [ENV_NAMES.enabled]: "false" },
    { ...everywhereEnv(), [ENV_NAMES.dataKey]: "A".repeat(43) },
  ].map((env) => readConfig({ ...env, [ENV_NAMES.cronSecret]: cronSecret }))
  for (const config of off) {
    expect(config.enabled).toBe(false)
    const calls: string[] = []
    harness.mount({ "/sweep": counting(f, () => config, calls) })
    const answer = await harness.call("GET", "/sweep", { token: cronSecret })
    expect([answer.status, answer.body]).toEqual([200, { enabled: false }])
    expect(calls).toEqual([])
    // The real fake store and adapter, with the production switch reader (which reads off as `stop`).
    harness.mount({
      "/sweep": createSweep({ config: () => config, context: f.context, platforms: () => ({ slack: f.adapter }) }),
    })
    const real = await harness.call("GET", "/sweep", { token: cronSecret })
    expect([real.status, real.body]).toEqual([200, { enabled: false }])
  }
  expect(f.fake.commands.length).toBe(seen)
  expect(await readJob(f.store, job.jid)).toEqual(before)
  expect(f.calls.filter((call) => call.kind === "finish")).toHaveLength(0)
  // Every production default: no KV settings exist here, so any store construction or call would answer 503.
  harness.mount({ "/sweep": createSweep({ config: () => readConfig({ [ENV_NAMES.cronSecret]: cronSecret }) }) })
  const defaults = await harness.call("GET", "/sweep", { token: cronSecret })
  expect([defaults.status, defaults.body]).toEqual([200, { enabled: false }])
  // The record left behind ends, and its reply posts, at the next enabled sweep.
  harness.mount({
    "/sweep": createSweep({
      config: () => ({ ...f.config, cronSecret }),
      context: f.context,
      platforms: () => ({ slack: f.adapter }),
      stopped: async () => false,
    }),
  })
  const on = await harness.call("GET", "/sweep", { token: cronSecret })
  expect([on.status, on.body]).toEqual([200, { ended: 1, closing: NONE, posted: 1 }])
  expect((await readJob(f.store, job.jid))?.state).toBe("lost")
  expect(JSON.stringify(f.calls)).toContain("stopped answering")
})

test("a wrong or missing bearer gets 401 before anything else, whether the feature is on or off", async () => {
  const f = routerFixture()
  const cronSecret = secret()
  const configs = [{ ...f.config, cronSecret }, readConfig({ [ENV_NAMES.cronSecret]: cronSecret })]
  expect(configs.map((config) => config.enabled)).toEqual([true, false])
  for (const config of configs) {
    const calls: string[] = []
    harness.mount({ "/sweep": counting(f, () => config, calls) })
    const wrong = [undefined, `Bearer ${secret()}`, cronSecret, `Basic ${cronSecret}`, `Bearer ${cronSecret}x`]
    for (const authorization of wrong) {
      const answer = await harness.call("GET", "/sweep", { headers: authorization ? { authorization } : {} })
      expect([answer.status, answer.body]).toEqual([401, { error: { code: "CRON_UNAUTHORIZED" } }])
    }
    const post = await harness.call("POST", "/sweep", { token: cronSecret })
    expect([post.status, post.body]).toEqual([405, { error: { code: "METHOD_NOT_ALLOWED" } }])
    expect(calls).toEqual([])
  }
  // Without CRON_SECRET nothing is accepted, so an unauthenticated caller never learns whether the feature is on.
  for (const config of [readConfig(everywhereEnv()), readConfig({})]) {
    expect(config.cronSecret).toBeUndefined()
    const calls: string[] = []
    harness.mount({ "/sweep": counting(f, () => config, calls) })
    for (const token of [cronSecret, "undefined"])
      expect((await harness.call("GET", "/sweep", { token })).status).toBe(401)
    expect(calls).toEqual([])
  }
})

test("with the feature on the sweep reads the switch once and stop ends live work before its timeout", async () => {
  for (const stop of [false, true]) {
    const f = routerFixture()
    const job = await f.create()
    await offerJob(f.context(), job.jid)
    await claimJob(f.context(), { account: f.account, jid: job.jid, device: f.computer })
    const cronSecret = secret()
    let reads = 0
    harness.mount({
      "/sweep": createSweep({
        config: () => ({ ...f.config, cronSecret }),
        context: f.context,
        platforms: () => ({ slack: f.adapter }),
        stopped: async () => {
          reads++
          return stop
        },
      }),
    })
    const answer = await harness.call("GET", "/sweep", { token: cronSecret })
    expect([answer.status, answer.body]).toEqual([200, stop ? { ended: 1, closing: NONE, posted: 1 } : { ended: 0, closing: NONE, posted: 0 }])
    expect(reads).toBe(1)
    expect((await readJob(f.store, job.jid))?.state).toBe(stop ? "cancelled" : "claimed")
    expect(f.calls.filter((call) => call.kind === "finish")).toHaveLength(stop ? 1 : 0)
  }
})

test("with the feature on the production reader reads Codium's switch; unreadable, it ends live work", async () => {
  // EV-07 (R-C6): Codium lists `everywhere`, so the production reader reads Codium's record. With no store settings
  // persistentStore throws before any fetch, the switch reads `stop` (fail closed) and the sweep ends the live job.
  expect(SWITCH_NAMES).toContain("everywhere")
  const names = ["KV_REST_API_URL", "KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"] as const
  const saved = names.map((name) => [name, process.env[name]] as const)
  for (const name of names) delete process.env[name]
  try {
    expect([process.env.KV_REST_API_URL, process.env.UPSTASH_REDIS_REST_URL]).toEqual([undefined, undefined])
    const f = routerFixture()
    const job = await f.create()
    await offerJob(f.context(), job.jid)
    await claimJob(f.context(), { account: f.account, jid: job.jid, device: f.computer })
    const cronSecret = secret()
    harness.mount({
      "/sweep": createSweep({
        config: () => ({ ...f.config, cronSecret }),
        context: f.context,
        platforms: () => ({ slack: f.adapter }),
      }),
    })
    const answer = await harness.call("GET", "/sweep", { token: cronSecret })
    expect([answer.status, answer.body]).toEqual([200, { ended: 1, closing: NONE, posted: 1 }])
    expect((await readJob(f.store, job.jid))?.state).toBe("cancelled")
    expect(f.calls.filter((call) => call.kind === "finish")).toHaveLength(1)
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) {
        delete process.env[name]
        continue
      }
      process.env[name] = value
    }
  }
})

test("vercel.json runs the sweep every minute, exactly once", async () => {
  const vercel = (await Bun.file(new URL("../../../vercel.json", import.meta.url)).json()) as {
    crons: { path: string; schedule: string }[]
  }
  const sweeps = vercel.crons.filter(
    (cron) => new URL(cron.path, "https://fixture.example.test").pathname === "/api/everywhere/sweep",
  )
  expect(sweeps).toEqual([{ path: "/api/everywhere/sweep", schedule: "* * * * *" }])
})

/**
 * A Slack installation that holds a token, a link, another account's link, a mapping and a live job body, whose closer
 * stopped part way: `revoking` ends the closer's process while its native revoke is in flight, and `confirmed` ends it
 * after a confirmed revoke, before any cleanup. `deleting` makes the confirmed closer the connector's account deletion.
 */
async function interrupted(step: "revoking" | "confirmed", options: { readonly store?: Store; readonly deleting?: boolean } = {}) {
  const f = await slackFixture(options)
  const job = await f.create()
  const other = randomUUID()
  await seedJobAuthority(f.context(), { platform: "slack", installation: f.installation, sponsor: other, requester: { userId: "U0BOB0001", account: other } })
  await setMapping(f.context(), { account: f.account, installation: f.installation, place: "C123", repositories: [{ id: 101, fullName: "acme/app" }] })
  let dead = false
  const dying = async (command: StoreCommand) => {
    if (dead) throw storeUnavailable()
    return f.store(command)
  }
  const confirmed = { ...f.context(), revoke: async () => "confirmed" as const,
    jobs: { installation: async () => { throw storeUnavailable() }, account: async () => undefined } }
  const closer = step === "revoking"
    ? eraseInstallation({ ...f.context(), store: dying, revoke: async () => { dead = true; throw new Error("The closer's process ended.") } }, f.installation, "disconnected")
    : options.deleting ? eraseEverywhereAccount(confirmed, f.account) : eraseInstallation(confirmed, f.installation, "disconnected")
  await expect(closer).rejects.toMatchObject({ code: "PERSISTENT_STORE_UNAVAILABLE" })
  const closed = (await readInstallState(f.store, f.installation))!
  expect(closed.record.closing?.revocation).toBe(step === "revoking" ? "pending" : "confirmed")
  expect(closed.record.tokenEnc).toBeDefined()
  expect(await contents(f, job.jid)).toEqual({ link: true, linked: true, mapping: true, body: true })
  const sweep = async (stop = false) => {
    const cronSecret = secret()
    harness.mount({ "/sweep": createSweep({ config: () => ({ ...f.config, cronSecret }), context: f.context,
      platforms: () => ({ slack: f.adapter }), stopped: async () => stop }) })
    return harness.call("GET", "/sweep", { token: cronSecret })
  }
  return { ...f, job, other, closed, sweep }
}

/** Which of the installation's contents are still stored. */
async function contents(f: Awaited<ReturnType<typeof slackFixture>>, jid: string) {
  const has = async (key: string) => Number(await f.store(["EXISTS", key])) === 1
  return {
    link: await has(everywhereKeys.link(f.installation, f.trigger.actor.userId)),
    linked: await has(everywhereKeys.linked(f.installation)),
    mapping: await has(everywhereKeys.repo(f.installation, "C123")),
    body: await has(everywhereKeys.jobBody(jid)),
  }
}

test("a stale pending closing is scrubbed to its token-free marker without a revoke, even under stop", async () => {
  for (const stop of [false, true]) {
    const f = await interrupted("revoking")
    f.fake.clock.advance(CLOSING_STALE_MS)
    const answer = await f.sweep(stop)
    expect(answer.status).toBe(200)
    expect(answer.body).toMatchObject({ closing: { finished: 0, scrubbed: 1, uncertain: 0 } })
    const marker = (await readInstallState(f.store, f.installation))!
    expect(marker.record).toEqual({ connector: f.closed.record.connector, revision: f.closed.record.revision, scopes: [],
      installedAt: f.closed.record.installedAt, closing: { ...f.closed.record.closing!, revocation: "uncertain" } })
    expect(await contents(f, f.job.jid)).toEqual({ link: false, linked: false, mapping: false, body: false })
    // The marker stays indexed: it is the reconnect barrier until a qualified native signal resolves it.
    expect(f.fake.sorted(everywhereKeys.closingInstalls())).toEqual([f.installation])
    await expect(recordInstall(f.context(), { account: f.account, event: "install", grant: { installation: f.installation,
      token: `${f.token}-replacement`, scopes: f.record.scopes, botUserId: f.record.botUserId, installer: { admin: true } } }))
      .rejects.toMatchObject({ statusCode: 409, code: "EVERYWHERE_INSTALLATION_CLOSING" })
  }
})

test("the closing sweep never sends a native revoke, whatever context it is given", async () => {
  const f = await interrupted("revoking")
  f.fake.clock.advance(CLOSING_STALE_MS)
  let revokes = 0
  const swept = await sweepClosing({ ...f.context(), revoke: async () => { revokes++; return "confirmed" } })
  expect(swept).toEqual({ finished: 0, scrubbed: 1, uncertain: 0 })
  expect(revokes).toBe(0)
  expect((await readInstallState(f.store, f.installation))?.record.closing?.revocation).toBe("uncertain")
  expect(await contents(f, f.job.jid)).toEqual({ link: false, linked: false, mapping: false, body: false })
})

test("a pending closing younger than the stale age is left untouched", async () => {
  const f = await interrupted("revoking")
  f.fake.clock.advance(CLOSING_STALE_MS - 1)
  const answer = await f.sweep()
  expect([answer.status, answer.body]).toMatchObject([200, { closing: NONE }])
  expect((await readInstallState(f.store, f.installation))?.raw).toBe(f.closed.raw)
  // The job itself may end on its own timeout meanwhile; the installation's link and mapping stay.
  expect(await contents(f, f.job.jid)).toMatchObject({ link: true, linked: true, mapping: true })
  expect(await f.store(["ZSCORE", everywhereKeys.closingInstalls(), f.installation])).toBe(String(f.closed.record.closing!.at))
})

test("an interrupted confirmed closing finishes its delete, index removal and audit", async () => {
  const f = await interrupted("confirmed")
  const disconnects = async () => (await readAudit(f.store, f.account)).filter((entry) => entry.event === "disconnect")
  expect(await disconnects()).toEqual([])
  f.fake.clock.advance(CLOSING_STALE_MS)
  const answer = await f.sweep()
  expect([answer.status, answer.body]).toMatchObject([200, { closing: { finished: 1, scrubbed: 0, uncertain: 0 } }])
  expect(await readInstallState(f.store, f.installation)).toBeUndefined()
  expect(await contents(f, f.job.jid)).toEqual({ link: false, linked: false, mapping: false, body: false })
  expect(await f.store(["ZSCORE", everywhereKeys.closingInstalls(), f.installation])).toBeNull()
  expect(await f.store(["SISMEMBER", everywhereKeys.installs(f.account), f.installation])).toBe(0)
  expect(await disconnects()).toEqual([expect.objectContaining({ event: "disconnect", installation: f.installation, code: "disconnected" })])
  // The connection is gone, so it can be connected again.
  await recordInstall(f.context(), { account: f.account, event: "install", grant: { installation: f.installation,
    token: `${f.token}-replacement`, scopes: f.record.scopes, botUserId: f.record.botUserId, installer: { admin: true } } })
})

test("an interrupted account deletion's closing never logs to the deleted account, even once its closed marker expires", async () => {
  const f = await interrupted("confirmed", { deleting: true })
  expect(f.closed.record.closing?.reason).toBe("account-deleted")
  const erasures = async (account: string) => (await readAudit(f.store, account)).filter((entry) => entry.event === "erase" || entry.event === "unlink")
  // The closed marker lasts only as long as the tombstone; after that the sweep's own skip is what keeps the log away.
  f.fake.clock.advance(TOMBSTONE_KEEP_MS)
  expect(await f.store(["GET", everywhereKeys.accountClosed(f.account)])).toBeNull()
  const answer = await f.sweep()
  expect([answer.status, answer.body]).toMatchObject([200, { closing: { finished: 1, scrubbed: 0, uncertain: 0 } }])
  expect(await readInstallState(f.store, f.installation)).toBeUndefined()
  expect(await erasures(f.account)).toEqual([])
  expect(await erasures(f.other)).toEqual([expect.objectContaining({ event: "unlink", installation: f.installation, userId: "U0BOB0001", code: "account-deleted" })])
})

test("an uncertain marker stays put, is counted, and moves to the back of the index", async () => {
  const f = await interrupted("revoking")
  f.fake.clock.advance(CLOSING_STALE_MS)
  expect((await f.sweep()).body).toMatchObject({ closing: { finished: 0, scrubbed: 1, uncertain: 0 } })
  const marker = (await readInstallState(f.store, f.installation))!
  const errors = spyOn(console, "error").mockImplementation(() => {})
  try {
    expect((await f.sweep()).body).toMatchObject({ closing: { finished: 0, scrubbed: 0, uncertain: 1 } })
    expect(errors.mock.calls.filter((args) => String(args[0]).includes("closing") || String(args[0]).includes("native")))
      .toEqual([["Vector everywhere: a native revocation is unresolved", { platform: "slack", code: "native-pending" }]])
  } finally {
    errors.mockRestore()
  }
  expect((await readInstallState(f.store, f.installation))?.raw).toBe(marker.raw)
  expect(await f.store(["ZSCORE", everywhereKeys.closingInstalls(), f.installation])).toBe(String(f.fake.clock.now))
  // Moved aside, it is not read again until it is stale once more, so it cannot starve later closings.
  expect((await f.sweep()).body).toMatchObject({ closing: NONE })
  f.fake.clock.advance(CLOSING_STALE_MS)
  expect((await f.sweep()).body).toMatchObject({ closing: { finished: 0, scrubbed: 0, uncertain: 1 } })
  expect((await readInstallState(f.store, f.installation))?.raw).toBe(marker.raw)
  await expect(recordInstall(f.context(), { account: f.account, event: "install", grant: { installation: f.installation,
    token: `${f.token}-replacement`, scopes: f.record.scopes, botUserId: f.record.botUserId, installer: { admin: true } } }))
    .rejects.toMatchObject({ statusCode: 409, code: "EVERYWHERE_INSTALLATION_CLOSING" })
})

test("a full page of uncertain markers cannot starve a later stale closing", async () => {
  const f = await interrupted("revoking")
  const stuck = Array.from({ length: 25 }, (_, index) => `slack:T0STUCK${String(index).padStart(2, "0")}`)
  for (const installation of stuck) {
    await f.store(["SET", everywhereKeys.install(installation), JSON.stringify({ connector: f.account, scopes: [], installedAt: f.fake.clock.now - 1,
      closing: { ...f.closed.record.closing!, revocation: "uncertain" } })])
    await f.store(["ZADD", everywhereKeys.closingInstalls(), f.fake.clock.now - 1, installation])
  }
  f.fake.clock.advance(CLOSING_STALE_MS)
  expect((await f.sweep()).body).toMatchObject({ closing: { finished: 0, scrubbed: 0, uncertain: 25 } })
  expect((await readInstallState(f.store, f.installation))?.record.tokenEnc).toBeDefined()
  expect((await f.sweep()).body).toMatchObject({ closing: { finished: 0, scrubbed: 1, uncertain: 0 } })
  expect((await readInstallState(f.store, f.installation))?.record.tokenEnc).toBeUndefined()
})

test("a stale index entry without a closing record is removed, and an unreadable record is kept", async () => {
  const f = routerFixture()
  const orphan = "slack:T0ORPHAN1", active = f.trigger.installation, unreadable = "slack:T0FUTURE1"
  await f.create()
  const live = (await readInstallState(f.store, active))!
  await f.store(["SET", everywhereKeys.install(unreadable), '{"version":999}'])
  for (const installation of [orphan, active, unreadable]) await f.store(["ZADD", everywhereKeys.closingInstalls(), f.fake.clock.now, installation])
  f.fake.clock.advance(CLOSING_STALE_MS)
  const errors = spyOn(console, "error").mockImplementation(() => {})
  try {
    expect(await sweepClosing(f.context())).toEqual(NONE)
    expect(errors.mock.calls).toEqual([["Vector everywhere: a closing could not be reconciled", { code: "EVERYWHERE_AUTHORITY_CHANGED" }]])
  } finally {
    errors.mockRestore()
  }
  expect(f.fake.sorted(everywhereKeys.closingInstalls())).toEqual([unreadable])
  expect(await f.store(["ZSCORE", everywhereKeys.closingInstalls(), unreadable])).toBe(String(f.fake.clock.now))
  expect((await readInstallState(f.store, active))?.raw).toBe(live.raw)
  expect(await f.store(["GET", everywhereKeys.install(unreadable)])).toBe('{"version":999}')
})

test("a corrupt closing index fails closed before any cleanup", async () => {
  const restore = useKv()
  try {
    await corruptIndex()
  } finally {
    restore()
  }
})

async function corruptIndex() {
  const f = await interrupted("revoking")
  const store = testEverywhereStore(f.fake.fetch)
  await store(["DEL", everywhereKeys.closingInstalls()])
  await store(["SET", everywhereKeys.closingInstalls(), "corrupt-index"])
  f.fake.clock.advance(CLOSING_STALE_MS)
  const cronSecret = secret()
  harness.mount({ "/sweep": createSweep({ config: () => ({ ...f.config, cronSecret }), context: () => ({ ...f.context(), store }),
    platforms: () => ({ slack: f.adapter }), stopped: async () => false }) })
  const answer = await harness.call("GET", "/sweep", { token: cronSecret })
  expect([answer.status, answer.body]).toEqual([503, { error: { code: "PERSISTENT_STORE_UNAVAILABLE" } }])
  await expect(sweepClosing({ ...f.context(), store })).rejects.toMatchObject({ code: "PERSISTENT_STORE_UNAVAILABLE" })
  expect((await readInstallState(f.store, f.installation))?.raw).toBe(f.closed.raw)
  expect(await contents(f, f.job.jid)).toMatchObject({ link: true, linked: true, mapping: true })
  expect(await store(["GET", everywhereKeys.closingInstalls()])).toBe("corrupt-index")
}

test("while the feature is off a stale closing is left, with no store built, for the next enabled sweep", async () => {
  const f = await interrupted("revoking")
  f.fake.clock.advance(CLOSING_STALE_MS)
  const cronSecret = secret(), calls: string[] = []
  const config = readConfig({ [ENV_NAMES.cronSecret]: cronSecret })
  expect(config.enabled).toBe(false)
  const seen = f.fake.commands.length
  harness.mount({ "/sweep": counting(f, () => config, calls) })
  expect(await harness.call("GET", "/sweep", { token: cronSecret })).toMatchObject({ status: 200, body: { enabled: false } })
  expect(calls).toEqual([])
  expect(f.fake.commands.length).toBe(seen)
  expect((await readInstallState(f.store, f.installation))?.raw).toBe(f.closed.raw)
  expect((await f.sweep()).body).toMatchObject({ closing: { finished: 0, scrubbed: 1, uncertain: 0 } })
})

describe.skipIf(!process.env.VECTOR_TEST_REDIS_URL)("closing sweep against a real Redis", () => {
  let redis: RealRedis
  let restore: () => void
  beforeAll(async () => { restore = useKv(); redis = (await realRedis())! })
  afterAll(async () => { await redis?.close(); restore() })

  test("a stale pending closing is scrubbed and an interrupted confirmed closing is finished", async () => {
    for (const step of ["revoking", "confirmed"] as const) {
      const store = testEverywhereStore(redis.fetch)
      const f = await interrupted(step, { store })
      const orphan = `slack:T${randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`
      await store(["ZADD", everywhereKeys.closingInstalls(), f.fake.clock.now, orphan])
      f.fake.clock.advance(CLOSING_STALE_MS)
      const answer = await f.sweep()
      expect(answer.status).toBe(200)
      expect(answer.body).toMatchObject({ closing: step === "revoking" ? { finished: 0, scrubbed: 1, uncertain: 0 } : { finished: 1, scrubbed: 0, uncertain: 0 } })
      const after = await readInstallState(store, f.installation)
      if (step === "revoking") expect(after?.record).toMatchObject({ scopes: [], closing: { revocation: "uncertain" } })
      if (step === "revoking") expect(after?.record.tokenEnc).toBeUndefined()
      if (step === "confirmed") expect(after).toBeUndefined()
      expect(await store(["ZSCORE", everywhereKeys.closingInstalls(), orphan])).toBeNull()
      expect(await contents(f, f.job.jid)).toEqual({ link: false, linked: false, mapping: false, body: false })
      if (step === "revoking") {
        expect((await f.sweep()).body).toMatchObject({ closing: { finished: 0, scrubbed: 0, uncertain: 1 } })
        // A native Redis answers a number where the REST bridge answers a string.
        expect(Number(await store(["ZSCORE", everywhereKeys.closingInstalls(), f.installation]))).toBe(f.fake.clock.now)
        // Clean the shared Valkey: remove the marker this step left so the next step can connect the same workspace.
        await store(["DEL", everywhereKeys.install(f.installation), everywhereKeys.installEpoch(f.installation)])
        await store(["ZREM", everywhereKeys.closingInstalls(), f.installation])
      }
    }
  })
})

/** EV-25: a job of `f` dispatched as an Actions run that settled with its result branch, so the sweep watches it. */
async function watchedRun(f: ReturnType<typeof routerFixture>) {
  const job = await f.create()
  const ticket = randomBytes(32).toString("hex")
  const rid = `gh-101-${randomInt(1, 2 ** 40)}-1-${randomInt(1, 2 ** 40)}`
  expect((await dispatchJob(f.context(), job.jid, { ticketHash: ticket })).ok).toBe(true)
  expect((await startDispatched(f.context(), ticket, rid, job.jid)).ok).toBe(true)
  const settled = await settleDispatched(f.context(), job.jid, { rid, outcome: "changes", branch: "vector/dispatch-1-1" })
  if (!settled.ok) throw new Error("settle refused")
  return settled.job
}

test("EV-25: under the stop switch the sweep asks GitHub about no pull request", async () => {
  const f = routerFixture()
  const job = await watchedRun(f)
  const asked: string[] = []
  const cronSecret = secret()
  for (const stop of [true, false]) {
    harness.mount({
      "/sweep": createSweep({
        config: () => ({ ...f.config, cronSecret }),
        context: f.context,
        platforms: () => ({ slack: f.adapter }),
        stopped: async () => stop,
        pullRequest: async (watched) => {
          asked.push(watched.jid)
          return undefined
        },
      }),
    })
    expect((await harness.call("GET", "/sweep", { token: cronSecret })).status).toBe(200)
    // Off the stop switch, the same job is asked about, so the first sweep had something to ask.
    expect(asked).toEqual(stop ? [] : [job.jid])
  }
})

test("EV-25: a slow GitHub never holds back the reply outbox, and the sweep stops asking once its time is spent", async () => {
  const f = routerFixture()
  const watched: JobRecord[] = []
  for (let index = 0; index < 3; index++) {
    watched.push(await watchedRun(f))
    f.fake.clock.advance(1)
  }
  const refused = await f.create()
  await refuseJob(f.context(), refused.jid, "not-mapped")
  const finishes = () => f.calls.filter((call) => call.kind === "finish").length
  const seen: { jid: string; finishes: number }[] = []
  const cronSecret = secret()
  harness.mount({
    "/sweep": createSweep({
      config: () => ({ ...f.config, cronSecret }),
      context: f.context,
      platforms: () => ({ slack: f.adapter }),
      stopped: async () => false,
      now: () => f.fake.clock.now,
      // Each ask takes 15 s and finds nothing.
      pullRequest: async (job) => {
        seen.push({ jid: job.jid, finishes: finishes() })
        f.fake.clock.advance(15_000)
        return undefined
      },
    }),
  })
  const answer = await harness.call("GET", "/sweep", { token: cronSecret })
  expect([answer.status, answer.body]).toEqual([200, { ended: 0, closing: NONE, posted: 4 }])
  // Every queued reply, a refusal included, posted before GitHub was first asked; the third ask never started.
  expect(seen).toEqual(watched.slice(0, 2).map((job) => ({ jid: job.jid, finishes: 4 })))
  expect(f.fake.sorted(everywhereKeys.jobsPosts())).toHaveLength(0)
})
