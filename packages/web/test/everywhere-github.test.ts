import { afterAll, beforeAll, expect, test } from "bun:test"
import { randomBytes } from "node:crypto"
import { ABUSE_RATE_LIMIT_SCRIPT } from "../../../api/_lib/abuse"
import { createGithubAdapter, createGithubHandoff, type GithubHandoffBinding, type GithubHandoffIdentity } from "../../../api/_lib/everywhere/github/adapter"
import type { GithubStatusPort } from "../../../api/_lib/everywhere/github/status"
import { TRANSITION_SCRIPT, claimJob, createJob, declineJob, finishGithubOffer, offerJob, openReply, readJob, reportJob, settleJob, type JobsContext } from "../../../api/_lib/everywhere/jobs"
import { everywhereKeys } from "../../../api/_lib/everywhere/keys"
import { setValue } from "../../../api/_lib/everywhere/store"
import { RouteHarness } from "./lib/everywhere-account"
import { installFetchGuard } from "./lib/everywhere-fetch-guard"
import { routerFixture } from "./lib/everywhere-router"

installFetchGuard()
const harness = new RouteHarness()
beforeAll(() => harness.start())
afterAll(() => harness.stop())

function fixture() {
  const f = routerFixture()
  const identity: GithubHandoffIdentity = { repositoryId: 101, repository: "acme/app", ownerId: 456, actorId: 42, runId: 1001, runAttempt: 1,
    eventName: "issue_comment", ref: "refs/heads/main" }
  const binding: GithubHandoffBinding = { account: f.account, githubId: 42, ownerId: 456, installationId: 77, laptopFirst: true, codiumMode: true,
    workflowVersion: "fixture-v1", defaultRef: "refs/heads/main", repository: { id: 101, fullName: "acme/app", shared: false } }
  const token = randomBytes(32).toString("hex")
  const body = { kind: "issue", issue: 7, commentId: 99, thread: "acme/app#7", workflowVersion: "fixture-v1" }
  // `limit` stands in for the handoff's Redis-backed IP limiter (P1-8), which its own case below runs.
  const deps = { config: () => ({ ...f.config, platforms: new Set(["github"] as const) }), context: f.context, ports: f.ports,
    now: () => f.fake.clock.now, sleep: f.routing.sleep, verify: async (provided: string) => provided === token ? identity : undefined,
    binding: async () => binding, limit: async () => undefined }
  const request = async () => {
    harness.mount({ "/handoff": createGithubHandoff(deps) })
    return harness.call("POST", "/handoff", { body, token })
  }
  return { ...f, identity, binding, token, body, deps, request }
}

async function started(f: ReturnType<typeof fixture>) {
  const created = await createJob(f.context(), { platform: "github", installation: "github:77", kind: "mention", sponsor: f.account,
    requester: { account: f.account, userId: "42" }, repository: f.binding.repository, shared: false, task: "", context: [],
    github: { kind: "issue", number: 7, commentId: 99, actorId: 42, event: "issue_comment" }, reply: { ref: "acme/app#7" } })
  if (!created.ok) throw new Error("Fixture job was not created")
  await offerJob(f.context(), created.job.jid)
  const claim = await claimJob(f.context(), { account: f.account, jid: created.job.jid, device: f.computer })
  if (!claim.ok) throw new Error("Fixture claim failed")
  return { jid: created.job.jid, lease: claim.job.lease.id, report: () => reportJob(f.context(), {
    account: f.account, device: f.computer, report: { jid: created.job.jid, lease: claim.job.lease.id, seq: 0, milestone: "started" },
  }) }
}

test("without real verifier and binding adapters the handoff is 501 before any store read", async () => {
  let reads = 0
  harness.mount({ "/unavailable": createGithubHandoff({ context: () => { reads++; throw new Error("Must not read") } }) })
  expect((await harness.call("POST", "/unavailable", { body: {} })).status).toBe(501)
  expect(reads).toBe(0)
})

test("non-binders, reruns, dispatch and schedule calls hand back without an offer", async () => {
  for (const patch of [{ actorId: 43 }, { runAttempt: 2 }, { eventName: "workflow_dispatch" }, { eventName: "schedule" }]) {
    const f = fixture()
    Object.assign(f.identity, patch)
    const response = await f.request()
    expect(response.status).toBe(200)
    expect(response.body).toEqual({ handled: false })
    expect(f.calls.some((call) => call.kind === "offer")).toBe(false)
    expect(f.fake.sorted(everywhereKeys.jobs(f.account))).toHaveLength(0)
  }
})

test("only an accepted started report handles the binder's handoff, and a repeated run makes no second offer", async () => {
  const f = fixture()
  let offers = 0
  f.ports.offer = async () => {
    offers++
    const jid = f.fake.sorted(everywhereKeys.jobs(f.account))[0]!
    const claim = await claimJob(f.context(), { account: f.account, jid, device: f.computer })
    if (!claim.ok) throw new Error("Fixture claim failed")
    await reportJob(f.context(), { account: f.account, device: f.computer, report: { jid, lease: claim.job.lease.id, seq: 0, milestone: "started" } })
    return "sent"
  }
  const before = f.fake.clock.now
  const response = await f.request()
  expect(response.body).toMatchObject({ handled: true })
  expect((await readJob(f.store, response.body.jid))?.github).toMatchObject({ actorId: 42, event: "issue_comment", commentId: 99 })
  expect(f.fake.clock.now - before).toBeLessThanOrEqual(20_000)
  expect((await f.request()).body).toEqual({ handled: false })
  expect(offers).toBe(1)
})

test("an unverified claim or changed-trigger decline hands back and fences later started reports", async () => {
  for (const changed of [false, true]) {
    const f = fixture()
    let jid = ""
    let lease = ""
    f.ports.offer = async () => {
      jid = f.fake.sorted(everywhereKeys.jobs(f.account))[0]!
      const claim = await claimJob(f.context(), { account: f.account, jid, device: f.computer })
      if (!claim.ok) throw new Error("Fixture claim failed")
      lease = claim.job.lease.id
      if (changed) await declineJob(f.context(), { account: f.account, device: f.computer, jid, lease, reason: "trigger-changed" })
      return "sent"
    }
    expect((await f.request()).body).toEqual({ handled: false })
    expect((await readJob(f.store, jid))?.state).toBe("refused")
    expect(await reportJob(f.context(), { account: f.account, device: f.computer, report: { jid, lease, seq: 1, milestone: "started" } })).toMatchObject({ ok: false, status: 409 })
  }
})

test("a timeout racing started has one authoritative outcome", async () => {
  for (let round = 0; round < 6; round++) {
    const f = fixture()
    const job = await started(f)
    const [handled, report] = await Promise.all([finishGithubOffer(f.context(), job.jid), job.report()])
    expect(handled).toBe(report.ok && report.action === "continue")
    expect((await readJob(f.store, job.jid))?.state).toBe(handled ? "running" : "refused")
    expect(await finishGithubOffer(f.context(), job.jid)).toBe(handled)
  }
})

test("handoff refuses GitHub text and incorrect thread references before persisting anything", async () => {
  const f = fixture()
  harness.mount({ "/handoff": createGithubHandoff(f.deps) })
  for (const body of [{ ...f.body, task: "Private GitHub text" }, { ...f.body, thread: "Private GitHub text" }, { ...f.body, workflowVersion: "wrong" }]) {
    expect((await harness.call("POST", "/handoff", { token: f.token, body })).status).toBe(400)
  }
  expect(f.fake.sorted(everywhereKeys.jobs(f.account))).toHaveLength(0)
  expect(JSON.stringify(f.fake.commands)).not.toContain("Private GitHub text")
})

function statusPort() {
  const comments = new Map<number, string>()
  let edits = 0
  const port: GithubStatusPort = {
    findOwnComment: async (_repository, _issue, marker) => [...comments].find(([, body]) => body.includes(marker)) ? { id: 700 } : undefined,
    comment: async (_repository, _issue, body) => { comments.set(700, body); return { id: 700 } },
    editComment: async (_repository, id, body) => { edits++; comments.set(id, body) },
  }
  return { port, comments, edits: () => edits }
}

test("status ids persist across adapter instances and updates are limited to every thirty seconds", async () => {
  const f = fixture()
  const job = await started(f)
  await job.report()
  const status = statusPort()
  const view = { jid: job.jid, platform: "github" as const, installation: "github:77", shared: false, reply: {} }
  const adapter = createGithubAdapter({ context: f.context, status: status.port })
  await adapter.progress(view, "laptop")
  await adapter.progress(view, "editing")
  expect(status.comments.size).toBe(1)
  expect(status.edits()).toBe(0)
  expect(status.comments.get(700)).toContain("Working on your computer")
  expect(status.comments.get(700)).toContain(`<!-- vector:job ${job.jid} -->`)
  expect(openReply(f.context(), (await readJob(f.store, job.jid))!)?.statusCommentId).toBe(700)
  f.fake.clock.advance(30_000)
  await createGithubAdapter({ context: f.context, status: status.port }).progress(view, "editing")
  expect(status.edits()).toBe(1)
  f.fake.clock.advance(30_000)
  await settleJob(f.context(), { account: f.account, device: f.computer, settle: { jid: job.jid, lease: job.lease, outcome: "no-changes", summary: "Done." } })
  await createGithubAdapter({ context: f.context, status: status.port }).finish(view, { text: "Done." })
  expect(status.comments.size).toBe(1)
  expect(status.comments.get(700)).toContain("Done.")
  f.fake.clock.advance(30_000)
  await createGithubAdapter({ context: f.context, status: status.port }).progress(view, "editing")
  expect(status.comments.get(700)).toContain("Done.")
})

test("a status post whose reference write failed is found by its own marker on retry", async () => {
  const f = fixture()
  const job = await started(f)
  await job.report()
  const status = statusPort()
  let fail = false
  const comment = status.port.comment
  status.port.comment = async (...args) => { const value = await comment(...args); fail = true; return value }
  const context = (): JobsContext => ({ ...f.context(), store: async (command) => {
    if (fail && command[0] === "EVAL" && typeof command[1] === "string" && command[1].endsWith(TRANSITION_SCRIPT)) { fail = false; throw new Error("Fixture lost reference write") }
    return f.store(command)
  } })
  const view = { jid: job.jid, platform: "github" as const, installation: "github:77", shared: false, reply: {} }
  await expect(createGithubAdapter({ context, status: status.port }).progress(view, "laptop")).rejects.toThrow("Fixture lost reference write")
  expect(status.comments.size).toBe(1)
  f.fake.clock.advance(30_000)
  await createGithubAdapter({ context, status: status.port }).progress(view, "editing")
  expect(status.comments.size).toBe(1)
  expect(status.edits()).toBe(1)
  expect(openReply(f.context(), (await readJob(f.store, job.jid))!)?.statusCommentId).toBe(700)
})

/** Holds the first call that reaches `wait` until `open`, and resolves `entered` when it arrives. */
function gate() {
  const entered = Promise.withResolvers<void>()
  const open = Promise.withResolvers<void>()
  const wait = () => {
    entered.resolve()
    return open.promise
  }
  return { entered: entered.promise, open: () => open.resolve(), wait }
}

async function runningStatus() {
  const f = fixture()
  const job = await started(f)
  await job.report()
  const status = statusPort()
  const view = { jid: job.jid, platform: "github" as const, installation: "github:77", shared: false, reply: {} }
  const adapter = createGithubAdapter({ context: f.context, status: status.port })
  const lock = everywhereKeys.jobStatusLock(job.jid)
  const edited = everywhereKeys.jobStatusEdited(job.jid)
  const settle = () =>
    settleJob(f.context(), {
      account: f.account,
      device: f.computer,
      settle: { jid: job.jid, lease: job.lease, outcome: "no-changes", summary: "Done." },
    })
  // After holdNextEdit, the next edit waits on the gate, so a test can hold a post inside the lock.
  const held = gate()
  const edit = status.port.editComment
  let holding = false
  const holdNextEdit = () => {
    holding = true
    status.port.editComment = async (...args) => {
      if (holding) {
        holding = false
        await held.wait()
      }
      return edit(...args)
    }
  }
  return { f, job, status, view, adapter, lock, edited, settle, held, holdNextEdit }
}

test("the status lock is released after each post, and progress 31 s after the last post edits", async () => {
  const s = await runningStatus()
  await s.adapter.progress(s.view, "laptop")
  const laptop = s.status.comments.get(700)
  expect(s.f.fake.read(s.lock)).toBeUndefined()
  expect(s.f.fake.pttl(s.edited)).toBe(30_000)
  s.f.fake.clock.advance(31_000)
  await s.adapter.progress(s.view, "editing")
  expect(s.status.edits()).toBe(1)
  expect(s.status.comments.get(700)).toContain("Working on your computer")
  expect(s.status.comments.get(700)).not.toBe(laptop)
  expect(s.f.fake.read(s.lock)).toBeUndefined()
  expect(s.f.fake.pttl(s.edited)).toBe(30_000)
})

test("progress within 30 s of the last edit is dropped, and the next one after it edits", async () => {
  const s = await runningStatus()
  await s.adapter.progress(s.view, "laptop")
  s.f.fake.clock.advance(31_000)
  await s.adapter.progress(s.view, "editing")
  expect(s.status.edits()).toBe(1)
  const editing = s.status.comments.get(700)
  s.f.fake.clock.advance(29_999)
  await s.adapter.progress(s.view, "testing")
  expect(s.status.edits()).toBe(1)
  expect(s.status.comments.get(700)).toBe(editing)
  s.f.fake.clock.advance(1)
  await s.adapter.progress(s.view, "testing")
  expect(s.status.edits()).toBe(2)
  expect(s.status.comments.get(700)).not.toBe(editing)
})

test("two concurrent progress posts make one edit and leave the lock released", async () => {
  const s = await runningStatus()
  await s.adapter.progress(s.view, "laptop")
  s.f.fake.clock.advance(31_000)
  s.holdNextEdit()
  const first = s.adapter.progress(s.view, "editing")
  await s.held.entered
  expect(s.f.fake.read(s.lock)).toBeDefined()
  await createGithubAdapter({ context: s.f.context, status: s.status.port }).progress(s.view, "testing")
  expect(s.status.edits()).toBe(0)
  s.held.open()
  await first
  expect(s.status.edits()).toBe(1)
  const editing = s.status.comments.get(700)
  expect(s.f.fake.read(s.lock)).toBeUndefined()
  s.f.fake.clock.advance(30_000)
  await s.adapter.progress(s.view, "testing")
  expect(s.status.edits()).toBe(2)
  expect(s.status.comments.get(700)).not.toBe(editing)
})

test("a post whose lock expired releases only its own token, never the next holder's lock", async () => {
  const s = await runningStatus()
  await s.adapter.progress(s.view, "laptop")
  s.f.fake.clock.advance(31_000)
  s.holdNextEdit()
  const first = s.adapter.progress(s.view, "editing")
  await s.held.entered
  const expired = s.f.fake.read(s.lock)
  expect(expired).toEqual({ kind: "string", value: expect.stringMatching(/^[0-9a-f-]{36}$/) })
  s.f.fake.clock.advance(120_001)
  expect(s.f.fake.read(s.lock)).toBeUndefined()
  const next = "next-holder-token"
  expect(await setValue(s.f.store, s.lock, next, { onlyNew: true, ttlMs: 120_000 })).toBe(true)
  s.held.open()
  await first
  expect(s.status.edits()).toBe(1)
  expect(s.f.fake.read(s.lock)).toEqual({ kind: "string", value: next })
})

test("a terminal post that met the lock succeeds on retry after release and ignores the edit throttle", async () => {
  const s = await runningStatus()
  await s.adapter.progress(s.view, "laptop")
  s.f.fake.clock.advance(31_000)
  s.holdNextEdit()
  const first = s.adapter.progress(s.view, "editing")
  await s.held.entered
  await s.settle()
  const finish = () =>
    createGithubAdapter({ context: s.f.context, status: s.status.port }).finish(s.view, { text: "Done." })
  await expect(finish()).rejects.toThrow("still locked")
  s.held.open()
  await first
  expect(s.status.edits()).toBe(1)
  expect(s.f.fake.pttl(s.edited)).toBe(30_000)
  await finish()
  expect(s.status.edits()).toBe(2)
  expect(s.status.comments.get(700)).toContain("Done.")
  expect(s.status.comments.get(700)).toContain(`<!-- vector:job ${s.job.jid} -->`)
  expect(s.f.fake.read(s.lock)).toBeUndefined()
})

test("progress that waited for the lock never overwrites a terminal status", async () => {
  const s = await runningStatus()
  await s.adapter.progress(s.view, "laptop")
  s.f.fake.clock.advance(31_000)
  // Only the waiting adapter's store holds its lock write; the laptop post and the finish use the plain store.
  const held = gate()
  let holding = true
  const waiting = (): JobsContext => ({
    ...s.f.context(),
    store: async (command) => {
      if (holding && command[0] === "SET" && command[1] === s.lock) {
        holding = false
        await held.wait()
      }
      return s.f.store(command)
    },
  })
  const late = createGithubAdapter({ context: waiting, status: s.status.port }).progress(s.view, "editing")
  await held.entered
  await s.settle()
  await createGithubAdapter({ context: s.f.context, status: s.status.port }).finish(s.view, { text: "Done." })
  expect(s.status.edits()).toBe(1)
  held.open()
  await late
  expect(s.status.edits()).toBe(1)
  expect(s.status.comments.get(700)).toContain("Done.")
  expect(s.f.fake.read(s.lock)).toBeUndefined()
})

test("a failed progress edit releases the lock and sets no edit throttle", async () => {
  const s = await runningStatus()
  await s.adapter.progress(s.view, "laptop")
  s.f.fake.clock.advance(31_000)
  const edit = s.status.port.editComment
  let fail = true
  s.status.port.editComment = async (...args) => {
    if (fail) {
      fail = false
      throw new Error("Fixture edit failed")
    }
    return edit(...args)
  }
  await expect(s.adapter.progress(s.view, "editing")).rejects.toThrow("Fixture edit failed")
  expect(s.f.fake.read(s.lock)).toBeUndefined()
  expect(s.f.fake.read(s.edited)).toBeUndefined()
  await s.adapter.progress(s.view, "editing")
  expect(s.status.edits()).toBe(1)
  expect(s.f.fake.pttl(s.edited)).toBe(30_000)
})

test("a post whose reference write failed still spaces the next progress edit by 30 s", async () => {
  const s = await runningStatus()
  let fail = false
  const comment = s.status.port.comment
  s.status.port.comment = async (...args) => {
    const value = await comment(...args)
    fail = true
    return value
  }
  const context = (): JobsContext => ({
    ...s.f.context(),
    store: async (command) => {
      if (fail && command[0] === "EVAL" && typeof command[1] === "string" && command[1].endsWith(TRANSITION_SCRIPT)) {
        fail = false
        throw new Error("Fixture lost reference write")
      }
      return s.f.store(command)
    },
  })
  const adapter = createGithubAdapter({ context, status: s.status.port })
  await expect(adapter.progress(s.view, "laptop")).rejects.toThrow("Fixture lost reference write")
  expect(s.status.comments.size).toBe(1)
  expect(s.f.fake.read(s.lock)).toBeUndefined()
  expect(s.f.fake.pttl(s.edited)).toBe(30_000)
  s.f.fake.clock.advance(29_999)
  await adapter.progress(s.view, "editing")
  expect(s.status.edits()).toBe(0)
  s.f.fake.clock.advance(1)
  await adapter.progress(s.view, "editing")
  expect(s.status.edits()).toBe(1)
  expect(openReply(s.f.context(), (await readJob(s.f.store, s.job.jid))!)?.statusCommentId).toBe(700)
})

test("an issues handoff without bodySha256 gets 400 and keeps nothing, and with it is offered", async () => {
  const f = fixture()
  f.identity.eventName = "issues"
  let offers = 0
  f.ports.offer = async () => {
    offers++
    const jid = f.fake.sorted(everywhereKeys.jobs(f.account))[0]!
    const claim = await claimJob(f.context(), { account: f.account, jid, device: f.computer })
    if (!claim.ok) throw new Error("Fixture claim failed")
    await reportJob(f.context(), {
      account: f.account,
      device: f.computer,
      report: { jid, lease: claim.job.lease.id, seq: 0, milestone: "started" },
    })
    return "sent"
  }
  harness.mount({ "/handoff": createGithubHandoff(f.deps) })
  const body = { kind: "issue", issue: 7, thread: "acme/app#7", workflowVersion: "fixture-v1" }
  const refused = await harness.call("POST", "/handoff", { body, token: f.token })
  expect(refused.status).toBe(400)
  expect(refused.body).toEqual({ error: { code: "HANDOFF_INVALID" } })
  expect(f.fake.sorted(everywhereKeys.jobs(f.account))).toHaveLength(0)
  expect(f.fake.read(everywhereKeys.handoff(101, 1001))).toBeUndefined()
  expect(offers).toBe(0)
  const bodySha256 = "a".repeat(64)
  const accepted = await harness.call("POST", "/handoff", { body: { ...body, bodySha256 }, token: f.token })
  expect(accepted.body).toMatchObject({ handled: true })
  expect((await readJob(f.store, accepted.body.jid))?.github).toEqual({
    kind: "issue",
    number: 7,
    actorId: 42,
    event: "issues",
    bodySha256,
  })
  expect(offers).toBe(1)
})

// P1-8 (EV-31-handoff-hardening): the handoff's own IP limit before the verifier, and the switch before the binding.

/** A loopback Redis REST answering only the abuse limiter's script, one counter per key. Answers a restore. */
function limiterRedis() {
  const counts = new Map<string, number>()
  const commands: string[][] = []
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const command = ((await request.json()) as unknown[]).map(String)
      commands.push(command)
      if (command[0] !== "EVAL" || command[1] !== ABUSE_RATE_LIMIT_SCRIPT || command[2] !== "1") return new Response(null, { status: 400 })
      const count = (counts.get(command[3]!) ?? 0) + 1
      counts.set(command[3]!, count)
      return Response.json({ result: [count, Number(command[4])] })
    },
  })
  const names = ["KV_REST_API_URL", "KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"]
  const saved = names.map((name) => [name, process.env[name]] as const)
  process.env.KV_REST_API_URL = server.url.origin
  process.env.KV_REST_API_TOKEN = "handoff-limit-fixture"
  delete process.env.UPSTASH_REDIS_REST_URL
  delete process.env.UPSTASH_REDIS_REST_TOKEN
  return {
    commands,
    close() {
      for (const [name, value] of saved) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
      server.stop(true)
    },
  }
}

test("the 121st handoff from one address in five minutes gets 429 before the verifier, and another address still reaches it", async () => {
  const redis = limiterRedis()
  try {
    const f = fixture()
    let verified = 0
    // The route's own limiter, as production builds it (productionHandoffDeps passes none).
    harness.mount({ "/handoff": createGithubHandoff({ ...f.deps, limit: undefined, verify: async () => { verified++; return undefined } }) })
    const from = (address: string) => harness.call("POST", "/handoff", { token: f.token, headers: { "x-forwarded-for": address } })
    for (let call = 0; call < 120; call++) expect((await from("203.0.113.7")).status).toBe(401)
    expect(verified).toBe(120)
    const limited = await from("203.0.113.7")
    expect([limited.status, limited.body, limited.headers.get("x-ratelimit-limit")]).toEqual([429, { error: { code: "RATE_LIMITED" } }, "120"])
    expect(verified).toBe(120)
    expect((await from("203.0.113.8")).status).toBe(401)
    expect(verified).toBe(121)
    const keys = [...new Set(redis.commands.map((command) => command[3]))]
    expect(keys).toHaveLength(2)
    expect(keys.every((key) => key?.startsWith("vector:abuse:everywhere-github-handoff-ip:"))).toBe(true)
    expect([...new Set(redis.commands.map((command) => command[4]))]).toEqual(["300"])
  } finally {
    redis.close()
  }
})

test("the limiter runs after the 501 and flag-off 404 answers and before the verifier", async () => {
  const f = fixture()
  const order: string[] = []
  const limit = async () => { order.push("limit") }
  const verify = async (provided: string) => { order.push("verify"); return provided === f.token ? f.identity : undefined }
  harness.mount({ "/unavailable": createGithubHandoff({ ...f.deps, verify: undefined, limit }) })
  expect((await harness.call("POST", "/unavailable", { token: f.token })).status).toBe(501)
  harness.mount({ "/off": createGithubHandoff({ ...f.deps, config: () => ({ ...f.config, platforms: new Set<"github">() }), limit, verify }) })
  expect((await harness.call("POST", "/off", { token: f.token })).status).toBe(404)
  expect(order).toEqual([])
  harness.mount({ "/handoff": createGithubHandoff({ ...f.deps, limit, verify }) })
  expect((await harness.call("POST", "/handoff", { token: "not-a-handoff-token-but-long-enough" })).status).toBe(401)
  expect(order).toEqual(["limit", "verify"])
})

test("a stopped, no-new or unreadable everywhere switch hands back before the binding is read or the run's dedupe key kept", async () => {
  const switches: [string, () => Promise<"on" | "no-new" | "stop">][] = [
    ["stop", async () => "stop"],
    ["no-new", async () => "no-new"],
    ["unreadable", async () => { throw new Error("Codium's switch could not be read") }],
  ]
  for (const [name, read] of switches) {
    const f = fixture()
    let bindings = 0
    f.ports.switch = read
    harness.mount({ "/handoff": createGithubHandoff({ ...f.deps, binding: async () => { bindings++; return f.binding } }) })
    const answer = await harness.call("POST", "/handoff", { token: f.token, body: f.body })
    expect({ name, status: answer.status, body: answer.body, bindings }).toEqual({ name, status: 200, body: { handled: false }, bindings: 0 })
    expect(f.fake.read(everywhereKeys.handoff(101, 1001))).toBeUndefined()
    expect(f.fake.sorted(everywhereKeys.jobs(f.account))).toHaveLength(0)
    expect(f.calls.some((call) => call.kind === "offer")).toBe(false)
  }
  // On: the binding is read and the run goes on to its offer, as before.
  const f = fixture()
  let bindings = 0
  harness.mount({ "/handoff": createGithubHandoff({ ...f.deps, binding: async () => { bindings++; return f.binding } }) })
  await harness.call("POST", "/handoff", { token: f.token, body: f.body })
  expect(bindings).toBe(1)
  expect(f.fake.read(everywhereKeys.handoff(101, 1001))).toBeDefined()
  expect(f.calls.some((call) => call.kind === "offer")).toBe(true)
})
