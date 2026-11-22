import { installFetchGuard } from "../../../web/test/lib/everywhere-fetch-guard"
import { expect, test } from "bun:test"
import { createJobId, randomId } from "@vectordevai/schema/everywhere"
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
  await ledger.acknowledge({ jid, lease: randomId(), outcome: "changes" })
  expect((await ledger.inspect()).pending).toHaveLength(1)
  await ledger.acknowledge({ jid, lease, outcome: "changes" })
  expect((await ledger.inspect()).pending).toEqual([])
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

// P1-7 (final-review-ledger-erase): the ledger is bound to the signed-in account before anything reads it.
const ACCOUNT_A = "0d6c1f3e-2a4b-4c5d-8e6f-7a8b9c0d1e2f"
const ACCOUNT_B = "9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a"

function memoryLedger(initial: unknown, now: () => number) {
  const store: { value: unknown; writes: number } = { value: initial, writes: 0 }
  const ledger = createLedger({
    read: async () => store.value,
    write: async (state) => {
      store.writes += 1
      store.value = structuredClone(state)
    },
    now,
  })
  return { ledger, store }
}

test("a file from before binding that holds a receipt, a lease or an offer is cleared for the first account bound", async () => {
  const now = Date.now()
  const day = new Date(now).toISOString().slice(0, 10)
  const jid = createJobId(now)
  const lease = randomId()
  for (const legacy of [
    { day, count: 2, jobs: [], offers: {}, pending: [{ jid, lease, outcome: "changes", summary: "Fixed retry handling." }] },
    { day, count: 2, jobs: [{ jid, startedAt: now, lease }], offers: {}, pending: [] },
    { day, count: 2, jobs: [], offers: { [randomId()]: now + 3_600_000 }, pending: [] },
  ]) {
    const { ledger, store } = memoryLedger(legacy, () => now)
    await ledger.bind(ACCOUNT_A)
    expect(store.value).toEqual({ day, count: 0, jobs: [], offers: {}, pending: [], account: ACCOUNT_A })
    expect(await ledger.inspect()).toEqual({ day, count: 0, jobs: [], offers: {}, pending: [], account: ACCOUNT_A })
  }
})

test("binding another account starts a fresh state, and binding the same account again keeps everything", async () => {
  const now = Date.now()
  const day = new Date(now).toISOString().slice(0, 10)
  const { ledger, store } = memoryLedger(undefined, () => now)
  await ledger.bind(ACCOUNT_A)
  // Nothing stored yet: binding writes nothing, and the first write records the account.
  expect(store.writes).toBe(0)
  const jid = createJobId(now)
  const lease = randomId()
  expect(await ledger.reserve(jid, { atOnce: 1, perDay: 20 })).toBe(true)
  await ledger.update({ jid, lease, startedAt: now })
  await ledger.remember({ jid, lease, outcome: "changes", summary: "Fixed retry handling." })
  expect(await ledger.useOnce(randomId(), now + 3_600_000)).toBe(true)
  const kept = structuredClone(store.value) as RunnerLedger
  expect(kept.account).toBe(ACCOUNT_A)
  expect(kept.pending).toHaveLength(1)
  const writes = store.writes
  await ledger.bind(ACCOUNT_A)
  expect(store.writes).toBe(writes)
  expect(store.value).toEqual(kept)
  // A then B: A's receipt, lease and replay records are gone before B reads anything.
  await ledger.bind(ACCOUNT_B)
  expect(store.value).toEqual({ day, count: 0, jobs: [], offers: {}, pending: [], account: ACCOUNT_B })
  expect(await ledger.reserve(jid, { atOnce: 1, perDay: 20 })).toBe(true)
  expect((store.value as RunnerLedger).account).toBe(ACCOUNT_B)
})

test("an unbound file with nothing in it is adopted, keeping today's count", async () => {
  const now = Date.now()
  const day = new Date(now).toISOString().slice(0, 10)
  const { ledger, store } = memoryLedger({ day, count: 3, jobs: [], offers: {}, pending: [] }, () => now)
  await ledger.bind(ACCOUNT_A)
  expect(store.value).toEqual({ day, count: 3, jobs: [], offers: {}, pending: [], account: ACCOUNT_A })
})

test("a stored account that is not an account id fails closed, and binding one refuses", async () => {
  const now = Date.now()
  const day = new Date(now).toISOString().slice(0, 10)
  const damaged = memoryLedger({ day, count: 0, jobs: [], offers: {}, pending: [], account: "someone" }, () => now)
  await expect(damaged.ledger.inspect()).rejects.toThrow("invalid")
  const { ledger, store } = memoryLedger(undefined, () => now)
  await expect(ledger.bind("someone")).rejects.toThrow("Invalid Everywhere account")
  expect(store.writes).toBe(0)
})

test("signing out erases the ledger file, a damaged one too, and a fresh sign-in starts from an empty ledger", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "everywhere-ledger-bind-"))
  const file = path.join(directory, "runner.json")
  const now = Date.now()
  try {
    const signedIn = createLedger({ ...ledgerFile(file), now: () => now })
    await signedIn.bind(ACCOUNT_A)
    const jid = createJobId(now)
    const lease = randomId()
    expect(await signedIn.reserve(jid, { atOnce: 1, perDay: 20 })).toBe(true)
    await signedIn.update({ jid, lease, startedAt: now })
    await signedIn.remember({ jid, lease, outcome: "changes", summary: "Fixed retry handling." })
    expect(JSON.parse(await readFile(file, "utf8")).account).toBe(ACCOUNT_A)
    await signedIn.bind(undefined)
    await expect(stat(file)).rejects.toMatchObject({ code: "ENOENT" })
    // The next sign-in, in this process or the next one, finds nothing of the last account.
    const next = createLedger({ ...ledgerFile(file), now: () => now })
    await next.bind(ACCOUNT_A)
    expect(await next.inspect()).toMatchObject({ count: 0, jobs: [], offers: {}, pending: [], account: ACCOUNT_A })
    await expect(stat(file)).rejects.toMatchObject({ code: "ENOENT" })
    expect(await next.reserve(createJobId(now), { atOnce: 1, perDay: 20 })).toBe(true)
    const written = JSON.parse(await readFile(file, "utf8")) as RunnerLedger
    expect({ account: written.account, jobs: written.jobs.length, pending: written.pending }).toEqual({ account: ACCOUNT_A, jobs: 1, pending: [] })
    await writeFile(file, "corrupt")
    await next.bind(undefined)
    await expect(stat(file)).rejects.toMatchObject({ code: "ENOENT" })
  } finally { await rm(directory, { recursive: true, force: true }) }
})
