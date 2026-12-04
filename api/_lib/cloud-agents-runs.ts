import { Option, Schema } from "effect"
import { GithubAgents } from "../../packages/core/src/github-agents.js"
import { PR_URL_PATTERN } from "../../packages/schema/src/everywhere.js"
import { bindingKey, bindingsForAccount, generationKey, revokeBinding } from "./cloud-agents-binding.js"
import { RUN_SOURCES, type RunSource, type RunTrigger } from "./cloud-agents-entitlement.js"
import { liveKey, runRecordKey, type LedgerPurpose, type LedgerSource } from "./cloud-agents-ledger.js"
import { eraseBrainUploads } from "./cloud-agents-brain.js"
import { ApiError } from "./http.js"
import { persistentStore } from "./persistent-store.js"

const PREFIX = "vector:cloud-agents:"
const RETENTION = 90 * 86_400
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const RID = /^gh-([1-9]\d{0,15})-([1-9]\d{0,15})-([1-9]\d{0,15})-([1-9]\d{0,15})$/
const Decimal = Schema.String.check(
  Schema.makeFilter((value: string) => /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value))),
)
const Account = Schema.String.check(Schema.isPattern(UUID))
const Jti = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{22}$/))
const Repository = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/))
const Actor = Schema.Struct({
  login: Schema.String.check(Schema.isPattern(/^(?:[A-Za-z0-9][A-Za-z0-9-]{0,38}|[a-z0-9][a-z0-9-]{0,98}\[bot\])$/)),
  id: Decimal,
})
const Trigger = Schema.Struct({
  source: Schema.Literals(RUN_SOURCES),
  purpose: Schema.Literals(["task", "review", "incident", "changes"]),
})
const Record = Schema.Struct({
  rid: Schema.String.check(Schema.isPattern(RID)),
  account: Account,
  repository: Repository,
  repositoryId: Decimal,
  runUrl: Schema.String,
  event: Schema.Literals(["issue_comment", "issues", "pull_request_review_comment", "workflow_dispatch", "schedule"]),
  source: Schema.Literals(["github-comment", "github-dispatch", "github-schedule"]),
  purpose: Schema.Literals(["task", "review", "scheduled"]),
  startedAt: Decimal,
  generation: Decimal,
  jti: Jti,
  thread: Schema.optionalKey(Schema.String.check(Schema.isPattern(GithubAgents.THREAD_PATTERN))),
  brainSha: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$(?![\s\S])/))),
  brainPublic: Schema.optionalKey(Schema.Literals(["0", "1"])),
  triggerSource: Schema.optionalKey(Schema.Literals(RUN_SOURCES)),
  triggerPurpose: Schema.optionalKey(Schema.Literals(["task", "review", "incident", "changes"])),
  endedAt: Schema.optionalKey(Decimal),
  outcome: Schema.optionalKey(Schema.Literals(GithubAgents.OUTCOME)),
  verdict: Schema.optionalKey(Schema.Literals(["pass", "fail", "none"])),
}).check(
  Schema.makeFilter((record) => {
    const parts = RID.exec(record.rid)
    return (
      !!parts &&
      parts.slice(1).every((part) => Number.isSafeInteger(Number(part))) &&
      parts[1] === record.repositoryId &&
      record.runUrl === `https://github.com/${record.repository}/actions/runs/${parts[2]}` &&
      record.source ===
        (record.event === "schedule"
          ? "github-schedule"
          : record.event === "workflow_dispatch"
            ? "github-dispatch"
            : "github-comment") &&
      (record.source === "github-schedule") === (record.purpose === "scheduled") &&
      ((record.brainSha === undefined && record.brainPublic === undefined) ||
        (record.brainSha !== undefined &&
          record.brainPublic !== undefined &&
          record.triggerSource === "desktop" &&
          record.thread !== undefined)) &&
      ((record.triggerSource === undefined && record.triggerPurpose === undefined) ||
        (record.source === "github-dispatch" &&
          record.triggerSource !== undefined &&
          record.triggerPurpose !== undefined &&
          record.purpose === (record.triggerPurpose === "review" ? "review" : "task"))) &&
      ((record.endedAt === undefined && record.outcome === undefined && record.verdict === undefined) ||
        (record.endedAt !== undefined &&
          record.outcome !== undefined &&
          Number(record.endedAt) >= Number(record.startedAt) &&
          record.verdict === verdict(record.outcome)))
    )
  }),
)
const decodeRecord = Schema.decodeUnknownOption(Record, { onExcessProperty: "error" })
const decodeActor = Schema.decodeUnknownOption(Actor, { onExcessProperty: "error" })
type StoredRun = typeof Record.Type

export type RunRecordIdentity = { account: string; generation: number; jti: string }
export type CloudRun = {
  rid: string
  repository?: string
  repositoryId: string
  runUrl?: string
  event: string
  source: RunSource
  purpose: LedgerPurpose
  startedAt: number
  endedAt?: number
  outcome?: GithubAgents.Outcome
  verdict?: "pass" | "fail" | "none"
  trigger?: { source: RunSource; purpose: RunTrigger["purpose"] }
  actor?: { login: string; id: string }
}
export type RunStart = RunRecordIdentity & {
  rid: string
  repository: string
  repositoryId: string
  runId: string
  event: string
  source: LedgerSource
  purpose: LedgerPurpose
  startedAt: number
  actor: { login: string; id: string }
  thread?: string
  trigger?: CloudRun["trigger"]
}

export async function recordRunStart(input: RunStart, store = persistentStore): Promise<void> {
  if (
    !validIdentity(input) ||
    !Number.isSafeInteger(input.startedAt) ||
    input.startedAt <= 0 ||
    !Schema.is(Actor)(input.actor) ||
    (input.trigger !== undefined && !Schema.is(Trigger)(input.trigger))
  )
    throw invalidRequest()
  const record = Option.getOrUndefined(
    decodeRecord({
      rid: input.rid,
      account: input.account,
      repository: input.repository,
      repositoryId: input.repositoryId,
      runUrl: `https://github.com/${input.repository}/actions/runs/${input.runId}`,
      event: input.event,
      source: input.source,
      purpose: input.purpose,
      startedAt: String(input.startedAt),
      generation: String(input.generation),
      jti: input.jti,
      ...(input.thread === undefined ? {} : { thread: input.thread }),
      ...(input.trigger ? { triggerSource: input.trigger.source, triggerPurpose: input.trigger.purpose } : {}),
    }),
  )
  if (!record) throw invalidRequest()
  const reply = await command(
    [
      "EVAL",
      START,
      "7",
      runRecordKey(input.rid),
      actorKey(input.rid),
      runsKey(input.account),
      liveKey(input.account),
      bindingKey(input.repositoryId),
      generationKey(input.repositoryId),
      `vector:cli-revoked:${input.account}`,
      JSON.stringify(record),
      JSON.stringify(input.actor),
      RETENTION,
    ],
    store,
  )
  if (reply === "stale")
    throw new ApiError(503, "CLOUD_AGENTS_UNAVAILABLE", "The run changed before its record could be saved.")
  if (reply !== "ok") throw unavailable()
}

/**
 * Ends a run record outside the settle route. It has no production caller: the settle route ends a run through the
 * ledger's settleRecordedRun, which is the settle listener's only source (R-A3), so a call here tells no listener.
 */
export async function recordRunEnd(
  rid: string,
  outcome: GithubAgents.Outcome,
  now: number,
  identity: RunRecordIdentity,
  store = persistentStore,
): Promise<boolean> {
  if (
    !RID.test(rid) ||
    !validIdentity(identity) ||
    !GithubAgents.OUTCOME.includes(outcome) ||
    !Number.isSafeInteger(now) ||
    now <= 0
  )
    throw invalidRequest()
  const reply = await command(
    [
      "EVAL",
      END,
      "2",
      runRecordKey(rid),
      `vector:cli-revoked:${identity.account}`,
      identity.account,
      identity.generation,
      identity.jti,
      now,
      outcome,
      verdict(outcome),
      RETENTION,
    ],
    store,
  )
  if (reply !== 0 && reply !== 1) throw unavailable()
  return reply === 1
}

/*
 * Run hooks for Vector everywhere (spec 3.6 "Correlation"; R-A2 and R-A3). The mint tells start listeners once, when its
 * reservation consumed a ticket fresh, with the ticket's hash, the run id and the ticket's job id. The settle route tells
 * settle listeners once, when settleRecordedRun says this call ended the run, with the outcome, the run's page and, when
 * the engine reported one for this run's own repository, its pull request. Both are at most once: a lost reply, a crash
 * or a failing listener loses the event, and nothing retries it.
 *
 * Listeners run after the response, registered with the request context's waitUntil, so they never delay or change an
 * answer or a record (the engine gives its whole settle 5 s). Every listener runs, and a failure is logged with a fixed
 * line and no id. One LISTENER_MS budget covers the whole notify: for a settle, the run record read and then the
 * listeners. When it is spent, one fixed line is logged, waitUntil is released, no listener is started any more, and
 * Vercel may freeze a listener part-way. So each listener gets the budget's signal as its last argument, and a listener
 * must finish inside the budget and be idempotent. Nothing registers a listener here: EV-30 registers them behind the
 * everywhere config, from a module that api/cloud-agents/mint.ts and settle.ts import, because Vercel bundles each
 * function's own import graph (as cloud-agents-run-registration.ts is imported). While the cloud-agents service is off,
 * its routes answer 503 before any handler runs, so no listener does.
 */

/**
 * A settled run as its listener hears it. `prUrl` is set only when the engine reported a pull request of this run's own
 * repository, and `runUrl` only when the run record could be read. `branch` (EV-25) is the branch a dispatch run's
 * publish job pushes a new result to, from the record's run id and attempt by GithubAgents.resultBranch; only a
 * workflow_dispatch record has one.
 */
export type RunEnd = { outcome: GithubAgents.Outcome; prUrl?: string; runUrl?: string; branch?: string }
/** `signal` aborts when the notify's LISTENER_MS budget is spent; a listener written for `(ticketHash, rid, jobId?)` fits. */
export type RunStartListener = (
  ticketHash: string,
  rid: string,
  jobId: string | undefined,
  signal: AbortSignal,
) => Promise<void>
export type RunSettleListener = (rid: string, end: RunEnd, signal: AbortSignal) => Promise<void>

const LISTENER_MS = 5_000
const startListeners = new Set<{ listener: RunStartListener }>()
const settleListeners = new Set<{ listener: RunSettleListener }>()

/** Each registration is its own entry: one function registered twice is called twice, and a remover removes only its own. */
export function registerRunStartListener(listener: RunStartListener) {
  const entry = { listener }
  startListeners.add(entry)
  return () => void startListeners.delete(entry)
}

export function registerRunSettleListener(listener: RunSettleListener) {
  const entry = { listener }
  settleListeners.add(entry)
  return () => void settleListeners.delete(entry)
}

/** Tells every start listener after the response. The answer never rejects. */
export function notifyRunStart(ticketHash: string, rid: string, jobId?: string) {
  if (!startListeners.size) return afterRunResponse(undefined)
  const signal = AbortSignal.timeout(LISTENER_MS)
  return afterRunResponse(
    tell(
      "start",
      signal,
      [...startListeners].map((entry) => () => entry.listener(ticketHash, rid, jobId, signal)),
    ),
  )
}

/**
 * Tells every settle listener after the response. The run record gives the run's page and repository; a reported pull
 * request is kept only when it is one of that repository's, and is otherwise dropped without a trace. The budget starts
 * before the record read. Each listener gets its own copy of the end. The answer never rejects.
 */
export function notifyRunSettle(
  rid: string,
  input: { outcome: GithubAgents.Outcome; prUrl?: string },
  store = persistentStore,
) {
  if (!settleListeners.size) return afterRunResponse(undefined)
  const signal = AbortSignal.timeout(LISTENER_MS)
  return afterRunResponse(
    tell(
      "settle",
      signal,
      runPages(rid, input.prUrl, store).then((pages) =>
        [...settleListeners].map((entry) => () => entry.listener(rid, { outcome: input.outcome, ...pages }, signal)),
      ),
    ),
  )
}

/**
 * The run's page, a dispatch run's result branch, and the reported pull request rebuilt from the record's repository.
 * The check is the schema's PR_URL_PATTERN, the one Vector everywhere's job settle validates a pull request with: its
 * group is the repository, which GitHub compares case-insensitively, and it ends in `/pull/<number>`, so the number
 * follows the last slash.
 */
async function runPages(rid: string, prUrl: string | undefined, store: typeof persistentStore) {
  const record = await command(["EVAL", RECORD, "1", runRecordKey(rid)], store)
    .then((reply) => Option.getOrUndefined(decodeRecord(fields(reply))))
    .catch(() => undefined)
  if (!record || record.rid !== rid) return {}
  const repository = prUrl === undefined ? undefined : PR_URL_PATTERN.exec(prUrl)?.[1]
  const number =
    repository?.toLowerCase() === record.repository.toLowerCase() ? prUrl?.slice(prUrl.lastIndexOf("/") + 1) : undefined
  // The decoder ties the rid to the record, so its groups are the run id and the attempt.
  const parts = RID.exec(record.rid)!
  return {
    runUrl: record.runUrl,
    ...(number === undefined ? {} : { prUrl: `https://github.com/${record.repository}/pull/${number}` }),
    ...(record.event === "workflow_dispatch"
      ? { branch: GithubAgents.resultBranch({ kind: "dispatch", runId: parts[2]!, attempt: parts[3]! }) }
      : {}),
  }
}

/** Runs every call inside the budget; a call whose turn comes after the budget is spent is not started. */
async function tell(
  label: "start" | "settle",
  signal: AbortSignal,
  calls: Array<() => Promise<void>> | Promise<Array<() => Promise<void>>>,
) {
  const late = new Promise<boolean>((resolve) => signal.addEventListener("abort", () => resolve(true), { once: true }))
  const all = Promise.resolve(calls)
    .then((list) =>
      Promise.all(
        list.map((call) =>
          Promise.resolve()
            .then(() => (signal.aborted ? undefined : call()))
            .catch(() => console.warn(`Vector cloud-agents ${label} listener failed`)),
        ),
      ),
    )
    .then(() => false)
  if (await Promise.race([all, late])) console.warn(`Vector cloud-agents ${label} listeners timed out`)
}

/**
 * Keeps listener work running after the response without delaying it. Vercel keeps a function up only for work
 * registered with its request context's waitUntil, the hook api/_lib/usage.ts `afterResponse` reads; elsewhere the
 * work runs on. A cloud-agents copy, so these functions do not bundle usage.ts.
 */
function afterRunResponse(work: Promise<void> | undefined) {
  const settled = (work ?? Promise.resolve()).catch(() => undefined)
  const context = Reflect.get(globalThis, Symbol.for("@vercel/request-context")) as
    | { get?: () => { waitUntil?: (promise: Promise<unknown>) => void } | undefined }
    | undefined
  if (work) context?.get?.()?.waitUntil?.(settled)
  return settled
}

export async function listCloudRuns(
  account: string,
  input: { limit?: number } = {},
  store = persistentStore,
): Promise<CloudRun[]> {
  const limit = input.limit ?? 20
  if (!Schema.is(Account)(account) || !Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw invalidRequest()
  const ids = await command(["ZREVRANGE", runsKey(account), 0, limit - 1], store)
  if (!Array.isArray(ids) || ids.length > limit || !ids.every((id) => typeof id === "string" && RID.test(id)))
    throw unavailable()
  if (!ids.length) return []
  const reply = await command(
    [
      "EVAL",
      READ,
      1 + ids.length * 2,
      `${PREFIX}binder-left:${account}`,
      ...ids.flatMap((id) => [runRecordKey(id), actorKey(id)]),
    ],
    store,
  )
  if (
    !Array.isArray(reply) ||
    reply.length !== ids.length + 1 ||
    !Array.isArray(reply[0]) ||
    !reply[0].every(Schema.is(Decimal))
  )
    throw unavailable()
  const hidden = new Set<string>(reply[0])
  return ids.flatMap((rid, index) => {
    const row = reply[index + 1]
    if (!Array.isArray(row) || row.length !== 2) throw unavailable()
    const values = fields(row[0])
    if (!Object.keys(values).length) return []
    const record = Option.getOrUndefined(decodeRecord(values))
    if (!record || record.rid !== rid) throw unavailable()
    if (record.account !== account) return []
    const actorValues = fields(row[1])
    const actor = Object.keys(actorValues).length ? Option.getOrUndefined(decodeActor(actorValues)) : undefined
    if (Object.keys(actorValues).length && !actor) throw unavailable()
    return [publicRun(record, hidden.has(record.repositoryId) ? undefined : actor, hidden.has(record.repositoryId))]
  })
}

/** The settled outcome of one exact run owned by this account, even when its history no longer lists it. */
export async function readCloudRunOutcome(
  account: string,
  rid: string,
  store = persistentStore,
): Promise<GithubAgents.Outcome | undefined> {
  if (!Schema.is(Account)(account)) throw invalidRequest()
  // Everywhere's internal run ID format is broader. Only IDs Cloud Agents could issue have a record here.
  if (!RID.test(rid)) return undefined
  const values = fields(await command(["EVAL", RECORD, "1", runRecordKey(rid)], store))
  if (!Object.keys(values).length) return undefined
  const record = Option.getOrUndefined(decodeRecord(values))
  if (!record || record.rid !== rid) throw unavailable()
  return record.account === account ? record.outcome : undefined
}

/** Private completed-run provenance for explicit desktop data reads; never accepts a caller-selected thread. */
export async function ownerCloudRun(account: string, rid: string, store = persistentStore) {
  if (!Schema.is(Account)(account) || !RID.test(rid)) throw invalidRequest()
  const record = Option.getOrUndefined(
    decodeRecord(fields(await command(["EVAL", RECORD, "1", runRecordKey(rid)], store))),
  )
  if (
    !record ||
    record.account !== account ||
    record.rid !== rid ||
    !record.thread ||
    !record.endedAt ||
    record.triggerSource !== "desktop" ||
    record.source !== "github-dispatch" ||
    record.purpose !== "task" ||
    record.event !== "workflow_dispatch"
  )
    throw new ApiError(404, "RUN_UNAVAILABLE", "This GitHub result is unavailable.")
  const parts = RID.exec(record.rid)!
  return {
    account,
    rid,
    repositoryId: record.repositoryId,
    generation: Number(record.generation),
    thread: record.thread,
    runId: parts[2]!,
    startedAt: Number(record.startedAt),
    endedAt: Number(record.endedAt),
    ...(record.brainSha === undefined
      ? {}
      : { brain: { sha256: record.brainSha, publicRepository: record.brainPublic === "1" } }),
  }
}

/** Records only approved metadata, atomically fenced by the exact current desktop ticket/run/binding. */
export async function recordRunBrainContext(
  input: {
    account: string
    repositoryId: string
    generation: number
    rid: string
    jti: string
    thread: string
    ticketHash: string
    sha256: string
    publicRepository: boolean
    now: number
  },
  store = persistentStore,
) {
  if (
    !validIdentity(input) ||
    !RID.test(input.rid) ||
    !Schema.is(Decimal)(input.repositoryId) ||
    !GithubAgents.THREAD_PATTERN.test(input.thread) ||
    !/^[0-9a-f]{64}$(?![\s\S])/.test(input.ticketHash) ||
    !/^[0-9a-f]{64}$(?![\s\S])/.test(input.sha256) ||
    typeof input.publicRepository !== "boolean" ||
    !Number.isSafeInteger(input.now) ||
    input.now <= 0
  )
    throw invalidRequest()
  const reply = await command(
    [
      "EVAL",
      BRAIN_CONTEXT,
      "5",
      runRecordKey(input.rid),
      liveKey(input.account),
      bindingKey(input.repositoryId),
      generationKey(input.repositoryId),
      `vector:cli-revoked:${input.account}`,
      input.account,
      input.repositoryId,
      String(input.generation),
      input.rid,
      input.jti,
      input.thread,
      input.ticketHash,
      input.sha256,
      input.publicRepository ? "1" : "0",
      String(input.now),
    ],
    store,
  )
  if (reply !== "OK") throw unavailable()
}

/** A57 revokes the account before erasure. Every delayed writer must observe that same mark atomically. */
export async function eraseCloudAgentsAccount(account: string, store = persistentStore): Promise<void> {
  if (!Schema.is(Account)(account)) throw invalidRequest()
  if (!(await command(["GET", `vector:cli-revoked:${account}`], store)))
    throw new ApiError(409, "ACCOUNT_REVOCATION_REQUIRED", "Stop this account's access before erasing its run records.")
  await eraseBrainUploads(account, store)
  for (const binding of await bindingsForAccount(account, store))
    await revokeBinding(binding.repositoryId, account, binding.generation, store)
  // The index is intentionally capped; scan the record namespace too so trimmed records are erased.
  for (const pattern of [`${PREFIX}run:*`, `${PREFIX}bind-code:*`, `${PREFIX}ticket:*`, `${PREFIX}binder-ok:*`]) {
    await scan(pattern, store, async (key) => {
      if (key.startsWith(`${PREFIX}run:`)) {
        if (key.endsWith(":actor")) return
        const rid = key.slice(`${PREFIX}run:`.length)
        if (!RID.test(rid)) throw unavailable()
        const reply = await command(["EVAL", ERASE_RUN, "2", key, actorKey(rid), account], store)
        if (reply !== 0 && reply !== 1) throw unavailable()
        return
      }
      const reply = await command(
        ["EVAL", ERASE_JSON, "1", key, account, key.startsWith(`${PREFIX}binder-ok:`) ? "1" : "0"],
        store,
      )
      if (reply !== 0 && reply !== 1) throw unavailable()
    })
  }
  for (const pattern of [`${PREFIX}used:${account}:*`, `${PREFIX}sched:${account}:*`])
    await scan(pattern, store, async (key) => {
      await command(["DEL", key], store)
    })
  await command(
    ["DEL", `${PREFIX}bindings:${account}`, `${PREFIX}binder-left:${account}`, runsKey(account), liveKey(account)],
    store,
  )
}

function publicRun(record: StoredRun, actor: CloudRun["actor"], hidden: boolean): CloudRun {
  return {
    rid: record.rid,
    repositoryId: record.repositoryId,
    ...(hidden ? {} : { repository: record.repository, runUrl: record.runUrl, ...(actor ? { actor } : {}) }),
    event: record.event,
    source: record.source,
    purpose: record.purpose,
    startedAt: Number(record.startedAt),
    ...(record.endedAt === undefined
      ? {}
      : { endedAt: Number(record.endedAt), outcome: record.outcome, verdict: record.verdict }),
    ...(record.triggerSource === undefined
      ? {}
      : { trigger: { source: record.triggerSource, purpose: record.triggerPurpose! } }),
  }
}

async function scan(pattern: string, store: typeof persistentStore, visit: (key: string) => Promise<void>) {
  let cursor = "0"
  do {
    const reply = await command(["SCAN", cursor, "MATCH", pattern, "COUNT", 100], store)
    if (
      !Array.isArray(reply) ||
      reply.length !== 2 ||
      typeof reply[0] !== "string" ||
      !/^\d+$/.test(reply[0]) ||
      !Array.isArray(reply[1]) ||
      !reply[1].every((key) => typeof key === "string" && key.startsWith(pattern.slice(0, -1)))
    )
      throw unavailable()
    cursor = reply[0]
    for (const key of reply[1]) await visit(key)
  } while (cursor !== "0")
}

async function command(input: readonly (string | number)[], store: typeof persistentStore) {
  try {
    return await store(input)
  } catch {
    throw unavailable()
  }
}

function fields(value: unknown): Record<string, string> {
  if (!Array.isArray(value) || value.length % 2 || !value.every((item) => typeof item === "string")) throw unavailable()
  const result: Record<string, string> = Object.create(null)
  // The array is even-length and the loop advances by pairs, so both indexed strings exist.
  for (let i = 0; i < value.length; i += 2) {
    if (Object.hasOwn(result, value[i]!)) throw unavailable()
    result[value[i]!] = value[i + 1]!
  }
  return result
}

function validIdentity(input: RunRecordIdentity) {
  return (
    Schema.is(Account)(input.account) &&
    Number.isSafeInteger(input.generation) &&
    input.generation >= 1 &&
    Schema.is(Jti)(input.jti)
  )
}
function verdict(outcome: GithubAgents.Outcome) {
  return outcome === "changes" ? "pass" : outcome === "draft" || outcome === "failed" ? "fail" : "none"
}
function actorKey(rid: string) {
  return `${runRecordKey(rid)}:actor`
}
function runsKey(account: string) {
  return `${PREFIX}runs:${account}`
}
function invalidRequest() {
  return new ApiError(400, "INVALID_REQUEST", "Send only the supported run-record fields.")
}
function unavailable() {
  return new ApiError(503, "PERSISTENT_STORE_UNAVAILABLE", "Run records are temporarily unavailable.")
}

// HGETALL inside a script, so the reply is a flat array on every protocol: a RESP3 client answers a bare HGETALL with a
// map, which `fields` refuses (as `cloud-agents-binding.ts` READ does; deviations, "2026-11-16 BT09").
const RECORD = `return redis.call('HGETALL', KEYS[1])`
const TYPES = `
local function kind(key) return redis.call('TYPE', key).ok end
local function permits(key, expected) local got = kind(key); return got == 'none' or got == expected end
`
const BRAIN_CONTEXT = `${TYPES}
for i, expected in ipairs({'hash','hash','hash','string','string'}) do
 if not permits(KEYS[i], expected) then return 'corrupt' end
end
if redis.call('EXISTS', KEYS[5]) == 1 or redis.call('HGET', KEYS[3], 'account') ~= ARGV[1]
 or redis.call('HGET', KEYS[3], 'generation') ~= ARGV[3] or redis.call('GET', KEYS[4]) ~= ARGV[3]
 or redis.call('HEXISTS', KEYS[3], 'suspended') == 1 then return 'stale' end
local raw = redis.call('HGET', KEYS[2], ARGV[4])
if not raw then return 'stale' end
local ok, live = pcall(cjson.decode, raw)
if not ok or type(live) ~= 'table' or type(live.deadline) ~= 'number' then return 'corrupt' end
if type(live.lastReport) ~= 'number' or (live.lastRequest ~= nil and type(live.lastRequest) ~= 'number') then return 'corrupt' end
if live.jti ~= ARGV[5] or live.repo ~= ARGV[2] or live.gen ~= tonumber(ARGV[3]) or live.thr ~= ARGV[6]
 or live.ticketHash ~= ARGV[7] or live.triggerSource ~= 'desktop' or live.src ~= 'github-dispatch' or live.pur ~= 'task' or live.deadline <= tonumber(ARGV[10])
 or tonumber(ARGV[10]) >= math.max(live.lastReport, live.lastRequest or 0) + ${GithubAgents.IDLE_SECONDS * 1000}
 then return 'stale' end
if redis.call('HGET', KEYS[1], 'account') ~= ARGV[1] or redis.call('HGET', KEYS[1], 'generation') ~= ARGV[3]
 or redis.call('HGET', KEYS[1], 'jti') ~= ARGV[5] or redis.call('HGET', KEYS[1], 'thread') ~= ARGV[6]
 or redis.call('HGET', KEYS[1], 'repositoryId') ~= ARGV[2] or redis.call('HGET', KEYS[1], 'triggerSource') ~= 'desktop'
 or redis.call('HEXISTS', KEYS[1], 'endedAt') == 1 then return 'stale' end
local sha = redis.call('HGET', KEYS[1], 'brainSha')
local public = redis.call('HGET', KEYS[1], 'brainPublic')
if (sha and sha ~= ARGV[8]) or (public and public ~= ARGV[9]) or ((sha and not public) or (public and not sha)) then return 'stale' end
redis.call('HSET', KEYS[1], 'brainSha', ARGV[8], 'brainPublic', ARGV[9])
return 'OK'
`
const START = `${TYPES}
if not permits(KEYS[1], 'hash') or not permits(KEYS[2], 'hash') or not permits(KEYS[3], 'zset')
  or not permits(KEYS[4], 'hash') or not permits(KEYS[5], 'hash') or not permits(KEYS[6], 'string')
  or not permits(KEYS[7], 'string') then return 'corrupt' end
local record = cjson.decode(ARGV[1])
if redis.call('GET', KEYS[7]) or redis.call('HGET', KEYS[5], 'account') ~= record.account
  or redis.call('HGET', KEYS[5], 'generation') ~= record.generation or redis.call('GET', KEYS[6]) ~= record.generation
  or redis.call('HEXISTS', KEYS[5], 'suspended') == 1 then return 'stale' end
local raw = redis.call('HGET', KEYS[4], record.rid)
if not raw then return 'stale' end
local decoded, live = pcall(cjson.decode, raw)
if not decoded or type(live) ~= 'table' then return 'corrupt' end
if live.jti ~= record.jti or live.gen ~= tonumber(record.generation) or live.startedAt ~= tonumber(record.startedAt)
  or live.repo ~= record.repositoryId or live.src ~= record.source or live.pur ~= record.purpose
  or (record.thread ~= nil and live.thr ~= record.thread)
  or live.triggerSource ~= record.triggerSource or live.triggerPurpose ~= record.triggerPurpose then return 'stale' end
local same = redis.call('HGET', KEYS[1], 'account') == record.account
  and redis.call('HGET', KEYS[1], 'generation') == record.generation
  and redis.call('HGET', KEYS[1], 'startedAt') == record.startedAt
if same and redis.call('HEXISTS', KEYS[1], 'endedAt') == 1 then return 'stale' end
if same and (redis.call('HGET', KEYS[1], 'thread') or '') ~= (record.thread or '') then return 'stale' end
if same then
  redis.call('HSET', KEYS[1], 'jti', record.jti)
else
  local fields = {}; for key, value in pairs(record) do table.insert(fields, key); table.insert(fields, value) end
  redis.call('DEL', KEYS[1], KEYS[2])
  redis.call('HSET', KEYS[1], unpack(fields))
  local actor = cjson.decode(ARGV[2])
  redis.call('HSET', KEYS[2], 'login', actor.login, 'id', actor.id)
  redis.call('EXPIRE', KEYS[2], ARGV[3])
end
redis.call('EXPIRE', KEYS[1], ARGV[3])
redis.call('ZADD', KEYS[3], record.startedAt, record.rid)
redis.call('ZREMRANGEBYRANK', KEYS[3], 0, -201)
redis.call('EXPIRE', KEYS[3], ARGV[3])
return 'ok'
`
const END = `${TYPES}
if not permits(KEYS[1], 'hash') or not permits(KEYS[2], 'string') then return 'corrupt' end
if redis.call('GET', KEYS[2]) or redis.call('HGET', KEYS[1], 'account') ~= ARGV[1]
  or redis.call('HGET', KEYS[1], 'generation') ~= ARGV[2] or redis.call('HGET', KEYS[1], 'jti') ~= ARGV[3]
  or redis.call('HEXISTS', KEYS[1], 'endedAt') == 1 then return 0 end
local started = tonumber(redis.call('HGET', KEYS[1], 'startedAt'))
if not started or tonumber(ARGV[4]) < started then return 'corrupt' end
redis.call('HSET', KEYS[1], 'endedAt', ARGV[4], 'outcome', ARGV[5], 'verdict', ARGV[6])
redis.call('EXPIRE', KEYS[1], ARGV[7])
return 1
`
const READ = `${TYPES}
if not permits(KEYS[1], 'set') then return 'corrupt' end
local result = {redis.call('SMEMBERS', KEYS[1])}
for i = 2, #KEYS, 2 do
  if not permits(KEYS[i], 'hash') or not permits(KEYS[i + 1], 'hash') then return 'corrupt' end
  table.insert(result, {redis.call('HGETALL', KEYS[i]), redis.call('HGETALL', KEYS[i + 1])})
end
return result
`
const ERASE_RUN = `${TYPES}
if not permits(KEYS[1], 'hash') then return 'corrupt' end
if kind(KEYS[1]) == 'none' then return 0 end
local account = redis.call('HGET', KEYS[1], 'account')
if not account then return 'corrupt' end
if account ~= ARGV[1] then return 0 end
redis.call('DEL', KEYS[1], KEYS[2]); return 1
`
const ERASE_JSON = `${TYPES}
if not permits(KEYS[1], 'string') then return 'corrupt' end
local raw = redis.call('GET', KEYS[1]); if not raw then return 0 end
local decoded, record = pcall(cjson.decode, raw)
if not decoded or type(record) ~= 'table' then return 'corrupt' end
if record.account == nil and ARGV[2] == '1' then
  local count = 0; for _ in pairs(record) do count = count + 1 end
  if count ~= 2 or type(record.githubId) ~= 'string' or not string.match(record.githubId, '^[1-9]%d*$')
    or #record.githubId > 16 or tonumber(record.githubId) > 9007199254740991
    or type(record.generation) ~= 'number' or record.generation < 1 or record.generation > 9007199254740991
    or record.generation ~= math.floor(record.generation)
    then return 'corrupt' end
  local ttl = redis.call('TTL', KEYS[1]); if ttl < 0 or ttl > 3600 then return 'corrupt' end
  return 0
end
if type(record.account) ~= 'string' then return 'corrupt' end
if record.account ~= ARGV[1] then return 0 end
redis.call('DEL', KEYS[1]); return 1
`
