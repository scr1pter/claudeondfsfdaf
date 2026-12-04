import { installFetchGuard } from "../../../web/test/lib/everywhere-fetch-guard"
import { expect, test } from "bun:test"
import { JOB_RECORD_RETENTION_MS, createJobId, randomId } from "@vectordevai/schema/everywhere"
import { createLedger, ledgerFile, type RunnerLedger } from "./everywhere-ledger"
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import os from "node:os"

installFetchGuard()

test("concurrent offers cannot overbook this computer's slot or daily cap", async () => {
  let stored: RunnerLedger | undefined
  const now = Date.now()
  const ledger = createLedger({ read: async () => stored, write: async (state) => { stored = structuredClone(state) }, now: () => now })
  const jobs = [createJobId(now), createJobId(now)]
  expect(await Promise.all(jobs.map((jid) => ledger.reserve(jid, { atOnce: 1, perDay: 1 })))).toEqual([true, false])
  await ledger.release(jobs[0]!)
  expect(await ledger.reserve(jobs[1]!, { atOnce: 1, perDay: 1 })).toBe(false)
  expect((await ledger.inspect()).count).toBe(1)
})

test("a new UTC day resets the counter but preserves interrupted jobs", async () => {
  let stored: RunnerLedger | undefined
  let now = Date.UTC(2026, 10, 11, 23, 59)
  const ledger = createLedger({ read: async () => stored, write: async (state) => { stored = state }, now: () => now })
  const jid = createJobId(now)
  await ledger.reserve(jid, { atOnce: 1, perDay: 1 })
  await ledger.update({ jid, startedAt: now, lease: randomId(), sessionID: "ses_unattended" })
  now += 120_000
  const restarted = createLedger({ read: async () => stored, write: async (state) => { stored = state }, now: () => now })
  expect((await restarted.inspect()).count).toBe(0)
  expect((await restarted.inspect()).jobs[0]?.jid).toBe(jid)
})

test("offer ids remain single use for an hour and damaged storage fails closed", async () => {
  let stored: unknown
  let now = Date.now()
  const ledger = createLedger({ read: async () => stored, write: async (state) => { stored = state }, now: () => now })
  const id = randomId()
  expect(await ledger.useOnce(id, now + 3_600_000)).toBe(true)
  expect(await ledger.useOnce(id, now + 3_600_000)).toBe(false)
  now += 3_600_001
  expect(await ledger.useOnce(id, now + 3_600_000)).toBe(true)
  stored = { jobs: "damaged" }
  await expect(ledger.reserve(createJobId(now), { atOnce: 1, perDay: 1 })).rejects.toThrow("invalid")
})

test("publication receipts require the exact reserved lease and survive slot release", async () => {
  let stored: RunnerLedger | undefined
  const now = Date.now()
  const ledger = createLedger({ read: async () => stored, write: async (state) => { stored = structuredClone(state) }, now: () => now })
  const jid = createJobId(now)
  const lease = randomId()
  await ledger.reserve(jid, { atOnce: 1, perDay: 20 })
  await ledger.update({ jid, lease, startedAt: now })
  await expect(ledger.remember({ jid, lease: randomId(), outcome: "changes" })).rejects.toThrow("no reservation")
  await ledger.remember({ jid, lease, outcome: "changes", summary: "Fixed retry handling." })
  await ledger.release(jid)
  expect((await ledger.inspect()).pending).toEqual([{ jid, lease, outcome: "changes", summary: "Fixed retry handling." }])
  expect(await ledger.reserve(jid, { atOnce: 1, perDay: 20 })).toBe(false)
  expect(await ledger.reserve(createJobId(now), { atOnce: 1, perDay: 20 })).toBe(true)
  await ledger.clearReceipt({ jid, lease: randomId(), outcome: "changes" })
  expect((await ledger.inspect()).pending).toHaveLength(1)
  await ledger.clearReceipt({ jid, lease, outcome: "changes" })
  expect((await ledger.inspect()).pending).toEqual([])
})

test("legacy receipts keep a durable recovery window and expire only after a local warning", async () => {
  const retention = 30 * 24 * 60 * 60_000
  let now = Date.UTC(2026, 10, 24)
  const observed = now
  const old = { jid: createJobId(now - retention - 1), lease: randomId(), outcome: "changes" } as const
  const ahead = { jid: createJobId(now + 60_000), lease: randomId(), outcome: "changes" } as const
  let stored: RunnerLedger = { day: "2026-11-24", count: 0, jobs: [], offers: {}, pending: [old, ahead] }
  let warnings = 0
  const storage = { read: async () => stored, write: async (state: RunnerLedger) => { stored = state }, now: () => now }
  const open = () => createLedger({ ...storage, onPublicationExpired: () => { warnings++ } })
  expect((await open().inspect()).pending).toEqual([old, ahead])

  now = observed + retention - 1
  expect((await open().inspect()).pending).toEqual([old, ahead])
  now++
  expect((await createLedger(storage).inspect()).pending).toEqual([old, ahead])
  expect((await createLedger({ ...storage, onPublicationExpired: () => { throw new Error("warning unavailable") } }).inspect()).pending)
    .toEqual([old, ahead])
  expect((await open().inspect()).pending).toEqual([ahead])
  expect(warnings).toBe(1)
  now -= 60_000
  expect((await open().inspect()).pending).toEqual([ahead])
  now = observed + retention + 60_000
  expect((await open().inspect()).pending).toEqual([])
  expect(warnings).toBe(2)
})

test("advancing a publication receipt preserves its first observation and an active slot protects it", async () => {
  let stored: RunnerLedger | undefined
  let now = Date.UTC(2026, 10, 24)
  const jid = createJobId(now)
  const lease = randomId()
  let warnings = 0
  const ledger = createLedger({
    read: async () => stored,
    write: async (state) => { stored = state },
    now: () => now,
    onPublicationExpired: () => { warnings++ },
  })
  await ledger.reserve(jid, { atOnce: 1, perDay: 20 })
  await ledger.update({ jid, lease, startedAt: now })
  await ledger.remember({ jid, lease, outcome: "failed" })
  now += JOB_RECORD_RETENTION_MS
  await ledger.remember({ jid, lease, outcome: "changes" })
  expect((await ledger.inspect()).pending).toEqual([{ jid, lease, outcome: "changes" }])
  expect(warnings).toBe(0)
  await ledger.release(jid)
  expect((await ledger.inspect()).pending).toEqual([])
  expect(warnings).toBe(1)
})

test("malformed or duplicate publication receipts fail closed instead of losing recovery state", async () => {
  const now = Date.now()
  const jid = createJobId(now)
  for (const pending of ["damaged", [{ jid, lease: "invalid", outcome: "changes" }], Array.from({ length: 2 }, () => ({ jid, lease: randomId(), outcome: "changes" }))]) {
    const ledger = createLedger({ read: async () => ({ day: new Date(now).toISOString().slice(0, 10), count: 1, jobs: [], offers: {}, pending }), write: async () => undefined, now: () => now })
    await expect(ledger.inspect()).rejects.toThrow("invalid")
  }
})

test("the private atomic file survives a fresh ledger instance and refuses corruption", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "everywhere-ledger-"))
  const file = path.join(directory, "jobs.json")
  const now = Date.now()
  try {
    const storage = ledgerFile(file)
    const original = createLedger({ ...storage, now: () => now })
    const jid = createJobId(now)
    expect(await original.reserve(jid, { atOnce: 1, perDay: 20 })).toBe(true)
    const lease = randomId()
    await original.update({ jid, lease, startedAt: now })
    await original.remember({ jid, lease, outcome: "changes", summary: "Fixed retry handling." })
    await original.release(jid)
    const reopened = createLedger({ ...ledgerFile(file), now: () => now })
    expect((await reopened.inspect()).jobs).toEqual([])
    expect((await reopened.inspect()).pending).toEqual([{ jid, lease, outcome: "changes", summary: "Fixed retry handling." }])
    expect(JSON.parse(await readFile(file, "utf8")).count).toBe(1)
    if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600)
    await writeFile(file, "corrupt")
    await expect(reopened.inspect()).rejects.toThrow("could not be read")
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test("receipt growth cannot replace the ledger with a file beyond its read ceiling", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "everywhere-ledger-cap-"))
  const now = Date.now()
  const state: RunnerLedger = { day: new Date(now).toISOString().slice(0, 10), count: 0, jobs: [], offers: {} }
  try {
    const storage = ledgerFile(path.join(directory, "jobs.json"))
    await storage.write(state)
    await expect(storage.write({ ...state,
      offers: Object.fromEntries(Array.from({ length: 4096 }, () => [randomId(), now + 3_600_000])),
      pending: Array.from({ length: 32 }, () => ({ jid: createJobId(now), lease: randomId(), outcome: "changes", summary: "€".repeat(1500) })),
    })).rejects.toThrow("ledger is full")
    expect(await storage.read()).toEqual(state)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test("a sign-out or another account erases the last account's jobs and receipts, and a same-account refresh keeps them", async () => {
  let stored: RunnerLedger | undefined
  const now = Date.now()
  const ledger = createLedger({ read: async () => stored, write: async (state) => { stored = structuredClone(state) }, now: () => now })
  const alice = "0a1b2c3d-0000-4000-8000-00000000000a"
  const bob = "0a1b2c3d-0000-4000-8000-00000000000b"
  const seed = async () => {
    const jid = createJobId(now)
    const lease = randomId()
    await ledger.reserve(jid, { atOnce: 2, perDay: 20 })
    await ledger.update({ jid, lease, startedAt: now })
    await ledger.remember({ jid, lease, outcome: "changes", summary: "Fixed the private retry handler." })
    await ledger.release(jid)
    return jid
  }
  const offer = randomId()
  await ledger.useOnce(offer, now + 60_000)
  // A ledger from before accounts were recorded belongs to whoever signs in: it is stamped, not erased.
  const first = await seed()
  expect(await ledger.own(alice)).toBe(false)
  expect((await ledger.inspect()).account).toBe(alice)
  expect((await ledger.inspect()).pending.map((item) => item.jid)).toEqual([first])
  // The same account again (a token refresh) keeps everything.
  expect(await ledger.own(alice)).toBe(false)
  expect((await ledger.inspect()).pending).toHaveLength(1)
  // A sign-out drops the reservations, receipts and their times; the day's count and the offer ids stay.
  expect(await ledger.own(undefined)).toBe(true)
  const signedOut = await ledger.inspect()
  expect(signedOut).toMatchObject({ jobs: [], pending: [], publicationObservedAt: {}, count: 1 })
  expect(signedOut.account).toBeUndefined()
  expect(signedOut.offers[offer]).toBe(now + 60_000)
  expect(JSON.stringify(stored)).not.toContain("private retry handler")
  expect(await ledger.own(undefined)).toBe(false)
  // Another account's sign-in erases what the last one left and records the new owner.
  await ledger.own(alice)
  await seed()
  expect(await ledger.own(bob)).toBe(true)
  expect(await ledger.inspect()).toMatchObject({ account: bob, jobs: [], pending: [] })
  expect(JSON.stringify(stored)).not.toContain("private retry handler")
  await expect(ledger.own("not-an-account")).rejects.toThrow("invalid")
  stored = { ...stored!, account: "../alice" }
  await expect(ledger.inspect()).rejects.toThrow("invalid")
})
