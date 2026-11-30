import { luaKeyTypes } from "./lua.js"
import {
  ACCOUNT_ID_PATTERN,
  BRANCH_PATTERN,
  COMPUTER_CAPS,
  CONTEXT_SOURCES,
  DECLINE_CODES,
  DEVICE_ID_PATTERN,
  HEAD_SHA_PATTERN,
  JOB_ID_PATTERN,
  JOB_STATES,
  LIMITS,
  MILESTONES,
  OUTCOMES,
  PERMISSION_ID_PATTERN,
  PLATFORMS,
  PR_URL_PATTERN,
  RANDOM_ID_PATTERN,
  READINESS_FIELDS,
  REFUSAL_CODES,
  REPLY_FORMAT,
  SERVER_CAPS,
  TERMINAL_STATES,
  TIMING,
  createJobId,
  decodeJob,
  decodeGithubReference,
  installationPlatform,
  isIssueKey,
  isRepositoryName,
  randomId,
  sanitizeLabel,
  type DeclineCode,
  type EverywhereJob,
  type GithubReference,
  type JobState,
  type Milestone,
  type Outcome,
  type PlatformId,
  type Readiness,
  type RefusalCode,
  type Report,
  type Settle,
  type UntrustedItem,
} from "../../../packages/schema/src/everywhere.js"
import { ENDINGS, queueDeadline, type Ending } from "../../../packages/schema/src/everywhere-policy.js"
import { ApiError } from "../http.js"
import { appendAudit, type AuditInput } from "./audit.js"
import { accountGuards, authorizedCommands, authorizedScript, authorityChanged, type AuthorityGuard } from "./authority.js"
import { installationAuthority, installGuards, readInstallSnapshot, readLinkSnapshot } from "./identity.js"
import type { OfferKey } from "./config.js"
import { openJson, sealJson, type DataKey } from "./crypto.js"
import { deliveryKey } from "./dedupe.js"
import type { JobEraser } from "./erase.js"
import { KEEP_MS, everywhereKeys, userIdValid } from "./keys.js"
import { capKeys } from "./limits.js"
import { sha256Hex } from "./signature.js"
import { signOffer, type SignedOffer } from "./offer.js"
import {
  deleteKeys,
  getValue,
  runScript,
  setJson,
  setValue,
  storeInteger,
  storeUnavailable,
  type Store,
} from "./store.js"

/*
 * Jobs, leases and their state machine (contract 3.4, E4, E8, E18).
 *
 *   received ─► refused | offered | dispatched | waiting
 *   offered  ─► claimed | dispatched | waiting | refused | expired
 *   claimed  ─► running | lost | refused (a decline under the lease, whatever its reason)
 *   running  ─► settled | lost (laptop only) | refused (a decline under the lease) | failed (Actions only)
 *   dispatched ─► running (the start hook) | failed (no start hook in 900 s)
 *   waiting  ─► offered | claimed | expired
 *   any live state ─► cancelled
 *
 * A claim is final: a job a computer held never goes back to an offer, the queue or Actions (3.4, E8), so no other
 * computer and no Actions run can start it while that computer may still be working on it.
 *
 * Every change is one Redis EVAL fenced by the record's version: the script writes only while the record still holds
 * the version and state it was read with, so two changes made from the same read (a claim racing a dispatch) leave
 * exactly one winner, and the loser reads again and sees what happened. The record is JSON whose first two fields are
 * always `version` and `state`, so the script reads them with a fixed pattern and needs no JSON library.
 *
 * Each live job is in four indexes: `jobs:due` (by its next timeout, for the sweep), `jobs:<sponsor>` (live and
 * waiting jobs, which the live cap counts), `livejobs:<installation>` (for erasing an installation) and
 * `history:<sponsor>` (every job of the last 30 days, for the job list and for erasing an account). A job leaves the
 * first three when it ends, in the same script that ends it, and its encrypted body is deleted then too. That script
 * also records it in `endedjobs:<installation>` for 30 days from its end (EV-23), so erasing the installation still
 * reaches the sealed summary its record keeps. An Actions job's links (`ticket:<hash>`, `run:<rid>` and that run's
 * body-read marker) end with its body and are deleted, best effort, when it ends (EV-27).
 *
 * An Actions job moves `running` → `settled` from @vector's settle hook (`settleDispatched`), fenced like a laptop
 * settle, through the run's settle index `run:<rid>:settle`: written with `run:<rid>` at the start, it holds only the
 * jid and lasts 3 hours, past the body, so a run that starts late can still settle (EV-30). A run past its longest run
 * with no settle is settled from @vector's run record by the cron, or fails; an account's own sweep leaves it to the
 * cron for ACTIONS_CRON_GRACE_MS first.
 *
 * The body (task and context) is sealed under the data key and lives at most 2 hours; no job waits longer than its
 * body lives, and a claim that finds the body gone ends the job `expired`. Nothing here stores code, diffs, file names
 * or pull request text: reports are milestone ids and counts, and a settle carries a short summary (sealed) and links.
 */

// ---------------------------------------------------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------------------------------------------------

export const JOB_KINDS = ["mention", "assign", "dm", "followup"] as const
export type JobKind = (typeof JOB_KINDS)[number]
export type JobRoute = "laptop" | "actions" | "queue"

/** A job still in `received` this long after intake was never routed (the intake died): it ends `expired`. */
export const RECEIVED_STALE_MS = 2 * 60_000
/**
 * An Actions run still `running` this long after it started has passed @vector's longest run (120 minutes on the
 * largest plan) and its publish step; it ends `failed` unless the settle hook or @vector's run record settled it.
 */
export const ACTIONS_OVERDUE_MS = 135 * 60_000
/**
 * EV-30: how long an account's own sweep leaves an overdue Actions run to the cron, which reads @vector's run record,
 * and how long the cron waits while that record cannot be read. Past it, the run ends `failed` unread.
 */
export const ACTIONS_CRON_GRACE_MS = 10 * 60_000
/** EV-30: the outcomes an Actions run can end its job with (@vector's, mapped by adapters/cloud-agents.ts). */
export const ACTIONS_OUTCOMES = [
  "changes",
  "no-changes",
  "failed",
  "refused",
  "cancelled",
] as const satisfies readonly Outcome[]
export type ActionsOutcome = (typeof ACTIONS_OUTCOMES)[number]
/**
 * EV-30: how @vector's run `rid` of `account` ended: its outcome once it ended, undefined while it is open or unknown,
 * and a rejection when the records cannot be read.
 */
export type ActionsRunEnd = (account: string, rid: string) => Promise<ActionsOutcome | undefined>
/** How many times a change is tried again after another change won the race. */
const ATTEMPTS = 8

export type JobDecline = { readonly device: string; readonly reason: DeclineCode }
export type JobLease = { readonly id: string; readonly expiresAt: number }
export type JobLimits = { readonly maxUsd: number; readonly minutes: number; readonly deadline: number }
export type JobResult = {
  readonly branch?: string
  readonly prUrl?: string
  readonly headSha?: string
  readonly files?: number
  readonly checks?: "skipped"
  readonly needs?: readonly string[]
}

export type JobRecord = {
  /** The fence: one more on every change. Always the first field. */
  readonly version: number
  /** Always the second field. */
  readonly state: JobState
  readonly jid: string
  readonly platform: PlatformId
  readonly installation: string
  readonly kind: JobKind
  /** The platform user who asked and the Vector account they are linked to. Their display name lives in the body. */
  readonly requester: { readonly userId: string; readonly account: string }
  /** Who pays: the requester's own account at launch; the binder for a GitHub handoff. */
  readonly sponsor: string
  /** `shared`: a public repository. */
  readonly repository: { readonly id: number; readonly fullName: string; readonly shared: boolean }
  readonly issue?: { readonly key: string }
  readonly github?: GithubReference
  /** The reply goes to a shared place (1). */
  readonly shared: boolean
  readonly receivedAt: number
  readonly bodyExpiresAt: number
  /** The next timeout, as `jobs:due` holds it; absent once the job ended. */
  readonly due?: number
  readonly route?: JobRoute
  /** Where an offered job goes back to when no computer takes it: the queue until then, else it expires. */
  readonly queueUntil?: number
  readonly offeredAt?: number
  /** Declines in the current offer round. */
  readonly declines?: readonly JobDecline[]
  readonly device?: string
  readonly lease?: JobLease
  readonly claimedAt?: number
  readonly startedAt?: number
  readonly limits?: JobLimits
  readonly seq?: number
  readonly milestone?: Milestone
  readonly files?: number
  readonly lastReportAt?: number
  readonly dispatchedAt?: number
  readonly ticketHash?: string
  readonly rid?: string
  readonly outcome?: Outcome
  /** Why a job was refused. */
  readonly code?: RefusalCode | DeclineCode
  /** How a job ended without a result. */
  readonly ending?: Ending
  readonly result?: JobResult
  /** The settle summary, sealed; erased once posted (3.2). */
  readonly summaryEnc?: string
  /** The platform's reply references (channel, thread, session), sealed. */
  readonly replyEnc?: string
  readonly endedAt?: number
}

/**
 * What lives only as long as the job's body (at most 2 hours, sealed): the requester's own words, the untrusted
 * context, and the requester's display name, sanitized, which the computer may show but never puts in the task.
 */
export type JobBody = { readonly task: string; readonly context: readonly UntrustedItem[]; readonly label: string }

const RECORD_FIELDS = new Set([
  "version",
  "state",
  "jid",
  "platform",
  "installation",
  "kind",
  "requester",
  "sponsor",
  "repository",
  "issue",
  "github",
  "shared",
  "receivedAt",
  "bodyExpiresAt",
  "due",
  "route",
  "queueUntil",
  "offeredAt",
  "declines",
  "device",
  "lease",
  "claimedAt",
  "startedAt",
  "limits",
  "seq",
  "milestone",
  "files",
  "lastReportAt",
  "dispatchedAt",
  "ticketHash",
  "rid",
  "outcome",
  "code",
  "ending",
  "result",
  "summaryEnc",
  "replyEnc",
  "endedAt",
])

const RID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
/** EV-25: a dispatch run's result branch (GithubAgents.resultBranch): `vector/dispatch-<run id>-<attempt>`. */
const DISPATCH_BRANCH = /^vector\/dispatch-[1-9]\d{0,19}-[1-9]\d{0,19}$/
const TICKET_HASH_PATTERN = /^[A-Za-z0-9_-]{16,128}$/
const SEALED_PATTERN = /^ves1\.[A-Za-z0-9_.-]{1,200000}$/

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
}

function optional(value: unknown, check: (value: unknown) => boolean) {
  return value === undefined || check(value)
}

function oneOf(list: readonly string[]) {
  return (value: unknown) => typeof value === "string" && list.includes(value)
}

function matches(pattern: RegExp) {
  return (value: unknown) => typeof value === "string" && pattern.test(value)
}

function count(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= LIMITS.files
}

function leaseValid(value: unknown) {
  return isObject(value) && matches(RANDOM_ID_PATTERN)(value.id) && isTime(value.expiresAt)
}

function limitsValid(value: unknown) {
  return (
    isObject(value) &&
    typeof value.maxUsd === "number" &&
    value.maxUsd > 0 &&
    typeof value.minutes === "number" &&
    value.minutes > 0 &&
    isTime(value.deadline)
  )
}

function resultValid(value: unknown) {
  return (
    isObject(value) &&
    optional(value.branch, matches(BRANCH_PATTERN)) &&
    optional(value.prUrl, matches(PR_URL_PATTERN)) &&
    optional(value.headSha, matches(HEAD_SHA_PATTERN)) &&
    optional(value.files, count) &&
    optional(value.checks, (checks) => checks === "skipped") &&
    optional(
      value.needs,
      (needs) => Array.isArray(needs) && needs.length <= LIMITS.needs && needs.every(matches(PERMISSION_ID_PATTERN)),
    )
  )
}

/** A stored job record, checked field by field; anything else (an unknown field included) is undefined. */
export function decodeJobRecord(value: unknown): JobRecord | undefined {
  if (!isObject(value)) return undefined
  for (const field of Object.keys(value)) if (!RECORD_FIELDS.has(field)) return undefined
  const platform = value.platform
  if (!oneOf(PLATFORMS)(platform)) return undefined
  const requester = value.requester
  const repository = value.repository
  const github = value.github
  const ok =
    typeof value.version === "number" &&
    Number.isSafeInteger(value.version) &&
    value.version >= 1 &&
    oneOf(JOB_STATES)(value.state) &&
    matches(JOB_ID_PATTERN)(value.jid) &&
    installationPlatform(value.installation) === platform &&
    oneOf(JOB_KINDS)(value.kind) &&
    isObject(requester) &&
    typeof requester.userId === "string" &&
    userIdValid(value.installation as string, requester.userId) &&
    matches(ACCOUNT_ID_PATTERN)(requester.account) &&
    Object.keys(requester).length === 2 &&
    matches(ACCOUNT_ID_PATTERN)(value.sponsor) &&
    isObject(repository) &&
    typeof repository.id === "number" &&
    Number.isSafeInteger(repository.id) &&
    repository.id > 0 &&
    isRepositoryName(repository.fullName) &&
    typeof repository.shared === "boolean" &&
    optional(value.issue, (issue) => isObject(issue) && isIssueKey(issue.key)) &&
    optional(
      github,
      (reference) =>
        isObject(reference) &&
        decodeGithubReference(Object.fromEntries(["kind", "number", "commentId", "actorId", "event", "bodySha256"].filter((key) => reference[key] !== undefined).map((key) => [key, reference[key]]))).ok,
    ) &&
    typeof value.shared === "boolean" &&
    isTime(value.receivedAt) &&
    isTime(value.bodyExpiresAt) &&
    optional(value.due, isTime) &&
    optional(value.route, oneOf(["laptop", "actions", "queue"])) &&
    optional(value.queueUntil, isTime) &&
    optional(value.offeredAt, isTime) &&
    optional(
      value.declines,
      (declines) =>
        Array.isArray(declines) &&
        declines.length <= 32 &&
        declines.every(
          (entry) => isObject(entry) && matches(DEVICE_ID_PATTERN)(entry.device) && oneOf(DECLINE_CODES)(entry.reason),
        ),
    ) &&
    optional(value.device, matches(DEVICE_ID_PATTERN)) &&
    optional(value.lease, leaseValid) &&
    optional(value.claimedAt, isTime) &&
    optional(value.startedAt, isTime) &&
    optional(value.limits, limitsValid) &&
    optional(value.seq, isTime) &&
    optional(value.milestone, oneOf(MILESTONES)) &&
    optional(value.files, count) &&
    optional(value.lastReportAt, isTime) &&
    optional(value.dispatchedAt, isTime) &&
    optional(value.ticketHash, matches(TICKET_HASH_PATTERN)) &&
    optional(value.rid, matches(RID_PATTERN)) &&
    optional(value.outcome, oneOf(OUTCOMES)) &&
    optional(value.code, oneOf([...REFUSAL_CODES, ...DECLINE_CODES])) &&
    optional(value.ending, oneOf(ENDINGS)) &&
    optional(value.result, resultValid) &&
    optional(value.summaryEnc, matches(SEALED_PATTERN)) &&
    optional(value.replyEnc, matches(SEALED_PATTERN)) &&
    optional(value.endedAt, isTime)
  return ok ? (value as JobRecord) : undefined
}

/** The record as stored: `version` and `state` first, which the transition script reads by pattern. */
export function encodeJobRecord(record: JobRecord): string {
  const { version, state, ...rest } = record
  const text = JSON.stringify({ version, state, ...rest })
  if (!text.startsWith(`{"version":${version},"state":"${state}"`)) throw new TypeError("A job record is malformed.")
  return text
}

/**
 * A stored job record that does not decode: damage, or a record a newer deployment wrote (a field this one does not
 * know, after a rollback). Routes answer it as the store being unavailable (503); the sweep and erase tell it apart, so
 * one such record never stalls the others.
 */
class UndecodableJob extends ApiError {
  constructor() {
    const base = storeUnavailable()
    super(base.statusCode, base.code, base.message)
  }
}

/** A job record, or undefined when there is none. A stored record that does not decode throws (503). */
export async function readJob(store: Store, jid: string): Promise<JobRecord | undefined> {
  if (!JOB_ID_PATTERN.test(jid)) return undefined
  const raw = await getValue(store, everywhereKeys.job(jid))
  if (raw === undefined) return undefined
  const job = decodeJobRecord(parseRecord(raw))
  if (!job) throw new UndecodableJob()
  return job
}

/**
 * The account's jobs of the last 30 days, newest first, at most `limit`, for its job list on vectordev.ai (3.12). Only
 * jobs it sponsors (E18): an id in its history whose record names another sponsor is left out, as is a record older
 * than 30 days. Unlike `readJob`, a record that does not decode (damage, or a newer deployment's field after a
 * rollback) is counted in `skipped` and left out, so one such record never hides the rest; a store that cannot answer
 * still throws (503). `capped` says the 30 days hold more jobs than the list.
 */
export async function readJobHistory(store: Store, account: string, options: { readonly now: number; readonly limit: number }) {
  if (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 500) throw new RangeError("Pick 1 to 500.")
  const owner = account.toLowerCase()
  const history = everywhereKeys.jobHistory(owner)
  const cutoff = options.now - KEEP_MS.job
  const jids = members(await store(["ZREVRANGE", history, 0, options.limit - 1]))
  // History scores are receipt times, so a member past the limit within the 30 days means the list was cut.
  const beyond = members(await store(["ZRANGEBYSCORE", history, cutoff, "+inf", "LIMIT", options.limit, 1]))
  const raw = jids.length ? await store(["MGET", ...jids.map((jid) => everywhereKeys.job(jid))]) : []
  if (!Array.isArray(raw) || raw.length !== jids.length) throw storeUnavailable()
  const read = raw.map((value: unknown, index) => {
    if (value === null || value === undefined) return "gone" as const
    if (typeof value !== "string") throw storeUnavailable()
    const job = decodeJobRecord(parseRecord(value))
    return job && job.jid === jids[index] ? job : ("undecodable" as const)
  })
  const jobs = read.filter(
    (job): job is JobRecord => typeof job === "object" && job.sponsor === owner && job.receivedAt >= cutoff,
  )
  return { jobs, capped: beyond.length > 0, skipped: read.filter((job) => job === "undecodable").length }
}

/** A stored record's JSON, or undefined when it does not parse: `readJob` and `readJobHistory` share it. */
function parseRecord(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

/** A step that failed for one job only: logged with its fixed name, the job id and an error code, never a message. */
function report(step: string, error: unknown, jid?: string) {
  const code =
    error instanceof UndecodableJob
      ? "undecodable"
      : error instanceof ApiError
        ? error.code
        : error instanceof Busy
          ? "busy"
          : "error"
  console.error("Vector everywhere: a jobs step failed", { step, ...(jid ? { jid } : {}), code })
}

function decodeBody(value: unknown): JobBody | undefined {
  if (!isObject(value) || typeof value.task !== "string" || !Array.isArray(value.context)) return undefined
  if (typeof value.label !== "string" || value.label.length > LIMITS.requesterLabelChars) return undefined
  if (Object.keys(value).some((field) => field !== "task" && field !== "context" && field !== "label")) return undefined
  const context: UntrustedItem[] = []
  for (const item of value.context) {
    if (!isObject(item) || !oneOf(CONTEXT_SOURCES)(item.from) || typeof item.text !== "string") return undefined
    context.push({ from: item.from as UntrustedItem["from"], text: item.text })
  }
  return { task: value.task, context, label: value.label }
}

function bodyContext(jid: string) {
  return everywhereKeys.jobBody(jid)
}

function summaryContext(jid: string) {
  return `${everywhereKeys.job(jid)}:summary`
}

function replyContext(jid: string) {
  return `${everywhereKeys.job(jid)}:reply`
}

// ---------------------------------------------------------------------------------------------------------------------
// Context, timings and the job a computer receives
// ---------------------------------------------------------------------------------------------------------------------

export type JobsContext = {
  readonly accountAuthority?: import("./authority.js").AccountAuthorityPort
  /** Internal cleanup only; ordinary HTTP contexts never set this. */
  readonly erasing?: boolean
  readonly store: Store
  /** The data key ring (`readConfig().dataKeys`): bodies, summaries and reply references are sealed under it. */
  readonly keys: readonly DataKey[]
  readonly now: number
  /** The offer signing key; without it nothing is offered. */
  readonly offer?: OfferKey
}

/** When a job's next timeout falls, from its state (3.4). Ended jobs have none. */
export function dueOf(record: Omit<JobRecord, "version">): number | undefined {
  switch (record.state) {
    case "received":
      return record.receivedAt + RECEIVED_STALE_MS
    case "offered":
      return (record.offeredAt ?? record.receivedAt) + TIMING.offerTtlMs
    case "claimed":
      return record.lease?.expiresAt ?? record.receivedAt
    case "running":
      if (record.route !== "actions") return record.lease?.expiresAt ?? record.receivedAt
      // A Jira job ends 50 minutes after intake whatever its run does (4.4, EV-30).
      return record.platform === "jira"
        ? Math.min(overdueAt(record), record.receivedAt + TIMING.jiraEndMs)
        : overdueAt(record)
    case "dispatched":
      return (record.dispatchedAt ?? record.receivedAt) + TIMING.dispatchStartMs
    case "waiting":
      return Math.min(record.queueUntil ?? record.bodyExpiresAt, record.bodyExpiresAt)
    default:
      return undefined
  }
}

function overdueAt(record: Omit<JobRecord, "version">) {
  return (record.startedAt ?? record.receivedAt) + ACTIONS_OVERDUE_MS
}

/**
 * The server's own limits for a claimed job: the computer applies the lower of these and its own caps (3.9), so the
 * server sends the highest values a computer's settings accept, except for Jira, whose job must end before 50 minutes
 * from intake whatever the computer allows (4.4): at most 35 minutes running.
 */
export function jobLimits(platform: PlatformId, receivedAt: number, claimedAt: number): JobLimits {
  const maxUsd = COMPUTER_CAPS.maxUsd.max
  if (platform === "jira") {
    const deadline = Math.min(claimedAt + TIMING.jiraRunMs, receivedAt + TIMING.jiraEndMs)
    return { maxUsd, minutes: Math.max(1, Math.floor((deadline - claimedAt) / 60_000)), deadline }
  }
  const minutes = COMPUTER_CAPS.minutes.max
  return { maxUsd, minutes, deadline: claimedAt + minutes * 60_000 }
}

/** The branch a job's settle must name: the same rule as core everywhere/publish.ts `branchFor`. */
export function expectedBranch(record: Pick<JobRecord, "jid" | "platform" | "issue">) {
  const issue = record.issue
  if (issue && (record.platform === "linear" || record.platform === "jira")) {
    const key = record.platform === "linear" ? issue.key.toLowerCase() : issue.key
    return `vector/ve-${key}-${record.jid.slice(-8)}`
  }
  return `vector/ve-${record.jid.slice(-12)}`
}

/** The job a computer receives on a claim (3.3): ids, the repository, the body and its lease. No token, no sponsor. */
export function claimedJob(record: JobRecord, body: JobBody, lease: JobLease, limits: JobLimits): EverywhereJob {
  return {
    v: 1,
    jid: record.jid,
    platform: record.platform,
    kind: record.kind,
    requester: { label: body.label, self: record.requester.account === record.sponsor },
    repository: { ...record.repository },
    ...(record.issue ? { issue: { key: record.issue.key } } : {}),
    task: body.task,
    context: body.context.map((item) => ({ from: item.from, text: item.text })),
    ...(record.github ? { github: { ...record.github } } : {}),
    limits: { ...limits },
    reply: { format: REPLY_FORMAT[record.platform], maxChars: LIMITS.summaryChars },
    lease: { ...lease },
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Scripts
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Creates a job: the record (only when no record has its id), the sealed body with its 2-hour expiry, and the four
 * indexes; refused while the sponsor already has as many live jobs as the cap allows. KEYS: job, body, due, the
 * sponsor's live set, the installation's live set, the sponsor's history. ARGV: record, record TTL, sealed body, body
 * TTL, due score, jid, received score, live cap, history cutoff, history TTL. Answers 1, 0 (the id exists) or -3 (the
 * live cap is full). Optional key 7 is the delivery admission: only ARGV[12]'s exact `pending:<jid>` fence may
 * create a job, and that same transaction replaces it with `job:<jid>` for ARGV[11] milliseconds. -4 means lost admission.
 * Native intake also supplies key 8 and ARGV[13], its exact installation snapshot. A mismatch is -5 before writes.
 * Keys 9–11 and ARGV[14–19] admit its day/hour quotas in this same transaction, after every fence/cap check.
 * Optional key 12 fences a native session reservation against ARGV[20] before writes (-6 on mismatch); admission
 * extends that exact owner with ARGV[21] TTL atomically, so stalled requests cannot overwrite a newer native task.
 */
export const CREATE_JOB_SCRIPT = luaKeyTypes(["string", "string", "zset", "zset", "zset", "zset", "string", "string", "counter", "counter", "counter", "string"]) + [
  "if KEYS[7] and redis.call('GET', KEYS[7]) ~= ARGV[12] then return -4 end",
  "if KEYS[8] and redis.call('GET', KEYS[8]) ~= ARGV[13] then return -5 end",
  "if KEYS[12] and redis.call('GET', KEYS[12]) ~= ARGV[20] then return -6 end",
  "if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end",
  "if redis.call('ZCARD', KEYS[4]) >= tonumber(ARGV[8]) then return -3 end",
  "if KEYS[9] then for i = 9, 11 do if tonumber(redis.call('GET', KEYS[i]) or '0') >= tonumber(ARGV[i + 5]) then return -3 end end end",
  "if KEYS[9] then for i = 9, 11 do redis.call('INCR', KEYS[i]) if redis.call('PTTL', KEYS[i]) < 0 then redis.call('PEXPIRE', KEYS[i], ARGV[i + 8]) end end end",
  "if KEYS[12] then redis.call('SET', KEYS[12], ARGV[20], 'PX', ARGV[21]) end",
  "if KEYS[7] then redis.call('SET', KEYS[7], 'job:' .. ARGV[6], 'PX', ARGV[11]) end",
  "redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])",
  "redis.call('SET', KEYS[2], ARGV[3], 'PX', ARGV[4])",
  "redis.call('ZADD', KEYS[3], ARGV[5], ARGV[6])",
  "redis.call('ZADD', KEYS[4], ARGV[7], ARGV[6])",
  "redis.call('ZADD', KEYS[5], ARGV[7], ARGV[6])",
  "redis.call('ZADD', KEYS[6], ARGV[7], ARGV[6])",
  "redis.call('ZREMRANGEBYSCORE', KEYS[6], '-inf', '(' .. ARGV[9])",
  "redis.call('PEXPIRE', KEYS[6], ARGV[10])",
  "return 1",
].join(" ")

/**
 * One state change, fenced: it writes only while the record still starts with the version and state it was read
 * with. KEYS: job, body, due, the sponsor's live set, the installation's live set, `jobs:posts`, the installation's
 * ended set. ARGV: expected version, expected state, the next record, its TTL, the next due score ('' leaves
 * `jobs:due`), '1' to stay live or '0' to leave both live sets, the body ('keep', 'delete', or 'require': only while
 * the body still exists), jid, the time a job that ends now ends ('' when it does not end now), and how long the ended
 * set keeps a job. A job that ends is queued on `jobs:posts` and (EV-23) recorded in `endedjobs:<installation>` by
 * that time; the ended set drops the jobs that ended more than ARGV[10] before it and lives ARGV[10] from the newest.
 * Key 7 is optional. Answers 1, 0 (no record), -1 (someone changed it first) or -2 (the body is gone).
 */
export const TRANSITION_SCRIPT = luaKeyTypes(["string", "string", "zset", "zset", "zset", "zset", "zset"]) + [
  "local raw = redis.call('GET', KEYS[1])",
  "if not raw then return 0 end",
  'local version, state = string.match(raw, \'^{"version":(%d+),"state":"([a-z]+)"\')',
  "if version ~= ARGV[1] or state ~= ARGV[2] then return -1 end",
  "if ARGV[7] == 'require' and redis.call('EXISTS', KEYS[2]) == 0 then return -2 end",
  "redis.call('SET', KEYS[1], ARGV[3], 'PX', ARGV[4])",
  "if ARGV[5] == '' then redis.call('ZREM', KEYS[3], ARGV[8]) else redis.call('ZADD', KEYS[3], ARGV[5], ARGV[8]) end",
  "if ARGV[6] == '0' then redis.call('ZREM', KEYS[4], ARGV[8]) redis.call('ZREM', KEYS[5], ARGV[8]) end",
  "if ARGV[7] == 'delete' then redis.call('DEL', KEYS[2]) end",
  "if ARGV[9] ~= '' then redis.call('ZADD', KEYS[6], ARGV[9], ARGV[8]) end",
  "if KEYS[7] and ARGV[9] ~= '' then redis.call('ZADD', KEYS[7], ARGV[9], ARGV[8])" +
    " redis.call('ZREMRANGEBYSCORE', KEYS[7], '-inf', '(' .. (tonumber(ARGV[9]) - tonumber(ARGV[10])))" +
    " redis.call('PEXPIRE', KEYS[7], ARGV[10]) end",
  "return 1",
].join(" ")

function recordTtl(record: Pick<JobRecord, "receivedAt">, now: number) {
  return Math.max(60_000, record.receivedAt + KEEP_MS.job - now)
}

/** EV-27: a link's TTL, which never outlives the job's body. */
function untilBodyEnds(job: Pick<JobRecord, "bodyExpiresAt">, now: number, keep: number) {
  return Math.max(1, Math.min(keep, job.bodyExpiresAt - now))
}

/**
 * EV-27: an Actions job's links, which end with it: its ticket, its run's link and that run's body-read marker, and
 * (EV-30) that run's settle index.
 */
function runLinks(job: Pick<JobRecord, "ticketHash" | "rid">): string[] {
  return [
    ...(job.ticketHash ? [everywhereKeys.ticket(job.ticketHash)] : []),
    ...(job.rid
      ? [everywhereKeys.run(job.rid), everywhereKeys.runBodyRead(job.rid), everywhereKeys.runSettle(job.rid)]
      : []),
  ]
}

type Next = Omit<JobRecord, "version" | "due">
type BodyMode = "keep" | "delete" | "require"

/** What a step decides after reading the job: answer at once, or write `next` and then answer. */
type Decision<T> =
  | { readonly answer: T }
  | {
      readonly next: Next
      readonly body?: BodyMode
      /** Writes made under the guards `change()` has just read, before the transition (EV-27: the start's run link). */
      readonly before?: readonly (readonly (string | number)[])[]
      readonly done: (written: JobRecord) => T
    }

class Busy extends Error {}

/**
 * Reads the job, lets `step` decide, and writes the decision fenced by the version it read. When another change won
 * the race, it reads again and decides again, so the step always acts on the record as it is.
 */
async function change<T>(
  ctx: JobsContext,
  jid: string,
  step: (job: JobRecord) => Promise<Decision<T>> | Decision<T>,
  missing: () => T,
  actor?: string,
): Promise<T> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const job = await readJob(ctx.store, jid)
    if (!job || actor !== undefined && job.sponsor !== actor.toLowerCase()) return missing()
    const guards = ctx.erasing ? [] : await jobGuards(ctx, job)
    const decision = await step(job)
    if ("answer" in decision) return decision.answer
    // No second record read or authority lookup for a step's own writes. No erase step has any: an erase reads no
    // guards, and authorizedCommands refuses an empty proof.
    if (decision.before) await authorizedCommands(ctx.store, guards, decision.before)
    const terminal = TERMINAL_STATES.has(decision.next.state)
    const due = terminal ? undefined : dueOf(decision.next)
    const written = { ...decision.next, version: job.version + 1, ...(due === undefined ? {} : { due }) } as JobRecord
    const body: BodyMode = terminal ? "delete" : (decision.body ?? "keep")
    const endsNow = terminal && !TERMINAL_STATES.has(job.state) ? ctx.now : ""
    const result = storeInteger(
      await (guards.length ? authorizedScript(ctx.store, guards, TRANSITION_SCRIPT,
        [everywhereKeys.job(jid), everywhereKeys.jobBody(jid), everywhereKeys.jobsDue(), everywhereKeys.jobs(job.sponsor), everywhereKeys.installationJobs(job.installation), everywhereKeys.jobsPosts(), everywhereKeys.installationEnded(job.installation)],
        [job.version, job.state, encodeJobRecord(written), recordTtl(job, ctx.now), due === undefined ? "" : due, terminal ? "0" : "1", body, jid, endsNow, KEEP_MS.job]) : runScript(
        ctx.store,
        TRANSITION_SCRIPT,
        [
          everywhereKeys.job(jid),
          everywhereKeys.jobBody(jid),
          everywhereKeys.jobsDue(),
          everywhereKeys.jobs(job.sponsor),
          everywhereKeys.installationJobs(job.installation),
          everywhereKeys.jobsPosts(),
          everywhereKeys.installationEnded(job.installation),
        ],
        [
          job.version,
          job.state,
          encodeJobRecord(written),
          recordTtl(job, ctx.now),
          due === undefined ? "" : due,
          terminal ? "0" : "1",
          body,
          jid,
          endsNow,
          KEEP_MS.job,
        ],
      )),
    )
    if (result === 1) {
      // An Actions job's links go when it ends (EV-27). Best effort, as `audit` is: the change happened, the links'
      // TTLs end with the body anyway, and their reader re-checks the record. A laptop job has none, so sends nothing.
      if (terminal && !TERMINAL_STATES.has(job.state))
        await Promise.resolve()
          .then(() => deleteKeys(ctx.store, ...runLinks(written)))
          .catch((error) => report("unlink", error, jid))
      return decision.done(written)
    }
    if (result === 0) return missing()
    if (result !== -1 && result !== -2) throw storeUnavailable()
  }
  throw new Busy()
}

export async function jobGuards(ctx: JobsContext, job: JobRecord): Promise<AuthorityGuard[]> {
  const guards = [...await accountGuards(ctx, job.sponsor)]
  const reply = openReply(ctx, job)
  if (job.platform !== "github") {
    if (typeof reply?.installRevision !== "string") throw authorityChanged()
    const install = await readInstallSnapshot(ctx.store, job.installation)
    const link = await readLinkSnapshot(ctx.store, job.installation, job.requester.userId)
    if (!install || installationAuthority(install) !== reply.installRevision || !link || link.record.account !== job.sponsor ||
      typeof reply.linkRevision !== "string" || (link.record.revision ?? sha256Hex(link.raw)) !== reply.linkRevision) throw authorityChanged()
    guards.push(...await installGuards(ctx, job.installation, install), { key: everywhereKeys.link(job.installation, job.requester.userId), value: link.raw })
  }
  return guards
}

export async function checkJobAuthority(ctx: JobsContext, job: JobRecord) {
  for (const guard of await jobGuards(ctx, job)) if (await getValue(ctx.store, guard.key) !== guard.value) throw authorityChanged()
}

/** The next record of a job that ends now. Its device and lease stay, so its computer still hears how it ended. */
function ended(job: JobRecord, state: JobState, now: number, extra: Partial<Next> = {}): Next {
  const { version: _version, due: _due, ...rest } = job
  return { ...rest, state, endedAt: now, ...extra }
}

function next(job: JobRecord, extra: Partial<Next>): Next {
  const { version: _version, due: _due, ...rest } = job
  return { ...rest, ...extra }
}

function withoutKeys<T extends object>(value: T, ...keys: readonly (keyof T)[]): T {
  const copy = { ...value }
  for (const key of keys) delete copy[key]
  return copy
}

/**
 * Records a change that is already written. Best effort: the change happened, so a failed append is logged and never
 * turns it into an error. Otherwise the route would answer 503 and skip its platform post, and the retry would find
 * the job already moved (a settle answered `fresh: false`, a decline 409), so the result or the fixed reply would never
 * be posted, and a sweep's ending would never be announced.
 */
async function audit(ctx: JobsContext, job: JobRecord, entry: Omit<AuditInput, "platform" | "installation" | "jid">) {
  if (ctx.erasing) return
  try {
    await appendAudit(
      ctx.store,
      job.sponsor,
      { platform: job.platform, installation: job.installation, jid: job.jid, ...entry },
      ctx.now, ctx.accountAuthority,
    )
  } catch (error) {
    report(`audit-${entry.event}`, error, job.jid)
  }
}

/** A change lost the race too many times in a row: the store is busy, answered as unavailable. */
export function isBusy(error: unknown) {
  return error instanceof Busy
}

// ---------------------------------------------------------------------------------------------------------------------
// Creating a job
// ---------------------------------------------------------------------------------------------------------------------

export type NewJob = {
  readonly platform: PlatformId
  readonly installation: string
  readonly kind: JobKind
  readonly requester: { readonly userId: string; readonly account: string; readonly label?: string }
  readonly sponsor: string
  readonly repository: { readonly id: number; readonly fullName: string; readonly shared: boolean }
  readonly issue?: { readonly key: string }
  readonly github?: GithubReference
  readonly shared: boolean
  readonly task: string
  readonly context: readonly UntrustedItem[]
  /** The platform's reply references (channel, thread, session ids): sealed, never shown to a computer. */
  readonly reply?: Readonly<Record<string, string | number | boolean | null>>
}

export type CreateVerdict =
  | { readonly ok: true; readonly job: JobRecord }
  | { readonly ok: false; readonly code: "over-limit" }
  | { readonly ok: false; readonly code: "duplicate" }
  | { readonly ok: false; readonly code: "installation-changed" }
  | { readonly ok: false; readonly code: "reservation-changed" }
  | { readonly ok: false; readonly code: "invalid"; readonly error: string }

/**
 * Creates a job in `received`, with its sealed body (2 hours) and its indexes, and records `job-accepted`. The body is
 * checked with the same decoder a computer runs on a claim, so a job a computer would refuse is never made: an empty
 * task (except GitHub, whose thread the computer reads itself), text on a GitHub job, too much context, a malformed
 * repository or issue key. Refused `over-limit` while the sponsor has 3 live jobs.
 */
export async function createJob(ctx: JobsContext, input: NewJob, options: {
  readonly jid?: string
  readonly deliveryId?: string
  /** Exact trusted store value captured before native preparation; enables atomic installation and quota admission. */
  readonly installationRecord?: string
  readonly linkRecord?: string
  readonly mapping?: { readonly key: string; readonly raw: string }
  readonly reservation?: { readonly resource: string; readonly owner: string }
} = {}) {
  const jid = options.jid ?? createJobId(ctx.now)
  const invalid = (error: string): CreateVerdict => ({ ok: false, code: "invalid", error })
  if (!JOB_ID_PATTERN.test(jid)) return invalid("jid: malformed")
  if (installationPlatform(input.installation) !== input.platform) return invalid("installation: malformed")
  if (!(JOB_KINDS as readonly string[]).includes(input.kind)) return invalid("kind: not allowed")
  if (!userIdValid(input.installation, input.requester.userId)) return invalid("requester.userId: malformed")
  if (!ACCOUNT_ID_PATTERN.test(input.requester.account)) return invalid("requester.account: malformed")
  if (!ACCOUNT_ID_PATTERN.test(input.sponsor)) return invalid("sponsor: malformed")
  if (!ctx.keys.length) return invalid("data key: missing")
  if (options.installationRecord !== undefined && (options.deliveryId === undefined || !options.installationRecord || options.installationRecord.length > 32_000))
    return invalid("installation snapshot: malformed")
  if (options.reservation && (options.installationRecord === undefined || options.reservation.owner !== jid || !options.reservation.resource || options.reservation.resource.length > LIMITS.threadRefChars))
    return invalid("native reservation: malformed")

  const nativeInstall = input.platform === "github" ? undefined : await readInstallSnapshot(ctx.store, input.installation)
  const nativeLink = input.platform === "github" ? undefined : await readLinkSnapshot(ctx.store, input.installation, input.requester.userId)
  if (input.platform !== "github" && (!nativeInstall || !nativeLink || nativeLink.record.account !== input.sponsor.toLowerCase() ||
    options.installationRecord !== undefined && options.installationRecord !== nativeInstall.raw || options.linkRecord !== undefined && options.linkRecord !== nativeLink.raw))
    return { ok: false, code: "installation-changed" } satisfies CreateVerdict
  const reply = nativeInstall && nativeLink ? { ...input.reply, installRevision: installationAuthority(nativeInstall),
    linkRevision: nativeLink.record.revision ?? sha256Hex(nativeLink.raw) } : input.reply

  const record: JobRecord = {
    version: 1,
    state: "received",
    jid,
    platform: input.platform,
    installation: input.installation,
    kind: input.kind,
    requester: { userId: input.requester.userId, account: input.requester.account.toLowerCase() },
    sponsor: input.sponsor.toLowerCase(),
    repository: { id: input.repository.id, fullName: input.repository.fullName, shared: input.repository.shared },
    ...(input.issue ? { issue: { key: input.issue.key } } : {}),
    ...(input.github ? { github: { ...input.github } } : {}),
    shared: input.shared,
    receivedAt: ctx.now,
    bodyExpiresAt: ctx.now + KEEP_MS.jobBody,
    due: ctx.now + RECEIVED_STALE_MS,
    ...(reply ? { replyEnc: sealJson(ctx.keys, reply, replyContext(jid)) } : {}),
  }
  const body: JobBody = { task: input.task, context: input.context, label: sanitizeLabel(input.requester.label ?? "") }
  // The same checks a computer runs, on a stand-in lease: a job a computer would refuse is never created.
  const check = decodeJob(
    claimedJob(
      record,
      body,
      { id: randomId(), expiresAt: ctx.now + TIMING.leaseMs },
      jobLimits(record.platform, ctx.now, ctx.now),
    ),
  )
  if (!check.ok) return invalid(check.error)
  if (!decodeJobRecord(JSON.parse(encodeJobRecord(record)))) return invalid("record: malformed")
  const guards = [...await accountGuards(ctx, record.sponsor)]
  if (nativeInstall && nativeLink) {
    guards.push(...await installGuards(ctx, record.installation, nativeInstall),
      { key: everywhereKeys.link(record.installation, record.requester.userId), value: nativeLink.raw })
    if (options.mapping) guards.push({ key: options.mapping.key, value: options.mapping.raw })
  }
  const caps = options.installationRecord === undefined ? undefined : capKeys({ sponsor: record.sponsor,
    installation: record.installation, userId: record.requester.userId }, ctx.now)

  let result: number
  try { result = storeInteger(
    await authorizedScript(
      ctx.store, guards,
      CREATE_JOB_SCRIPT,
      [
        everywhereKeys.job(jid),
        everywhereKeys.jobBody(jid),
        everywhereKeys.jobsDue(),
        everywhereKeys.jobs(record.sponsor),
        everywhereKeys.installationJobs(record.installation),
        everywhereKeys.jobHistory(record.sponsor),
        ...(options.deliveryId === undefined ? [] : [deliveryKey(input.platform, options.deliveryId)]),
        ...(caps ? [everywhereKeys.install(record.installation), caps.sponsorToday.key, caps.requesterHour.key, caps.installationToday.key] : []),
        ...(options.reservation ? [everywhereKeys.nativeResource(input.platform, input.installation, options.reservation.resource)] : []),
      ],
      [
        encodeJobRecord(record),
        KEEP_MS.job,
        sealJson(ctx.keys, body, bodyContext(jid)),
        KEEP_MS.jobBody,
        record.due ?? ctx.now,
        jid,
        record.receivedAt,
        SERVER_CAPS.sponsorLive,
        ctx.now - KEEP_MS.job,
        KEEP_MS.job,
        ...(options.deliveryId === undefined ? [] : [KEEP_MS.deliveryDone, `pending:${jid}`]),
        ...(caps ? [options.installationRecord!, SERVER_CAPS.sponsorPerDay, SERVER_CAPS.requesterPerHour, SERVER_CAPS.installationPerDay,
          caps.sponsorToday.ttlMs, caps.requesterHour.ttlMs, caps.installationToday.ttlMs] : []),
        ...(options.reservation ? [options.reservation.owner, KEEP_MS.jobBody + 5 * 60_000] : []),
      ],
    ),
  ) } catch (error) {
    if (error instanceof ApiError && error.code === "EVERYWHERE_AUTHORITY_CHANGED") return { ok: false, code: "installation-changed" } satisfies CreateVerdict
    throw error
  }
  if (result === -3) return { ok: false, code: "over-limit" } satisfies CreateVerdict
  if (result === -4) return { ok: false, code: "duplicate" } satisfies CreateVerdict
  if (result === -5) return { ok: false, code: "installation-changed" } satisfies CreateVerdict
  if (result === -6) return { ok: false, code: "reservation-changed" } satisfies CreateVerdict
  if (result === 0) return invalid("jid: exists")
  if (result !== 1) throw storeUnavailable()
  await audit(ctx, record, { event: "job-accepted" })
  return { ok: true, job: record } satisfies CreateVerdict
}

/** The job's body (task and context), or undefined once it expired or the job ended. */
export async function readJobBody(ctx: JobsContext, jid: string): Promise<JobBody | undefined> {
  const sealed = await getValue(ctx.store, everywhereKeys.jobBody(jid))
  if (sealed === undefined) return undefined
  const opened = openJson(ctx.keys, sealed, bodyContext(jid), decodeBody)
  return opened.ok ? opened.value : undefined
}

/** The platform's reply references sealed at creation, for the adapters (VE-06). */
export function openReply(ctx: Pick<JobsContext, "keys">, job: JobRecord) {
  if (!job.replyEnc) return undefined
  const opened = openJson(ctx.keys, job.replyEnc, replyContext(job.jid), (value) =>
    isObject(value) ? (value as Readonly<Record<string, string | number | boolean | null>>) : undefined,
  )
  return opened.ok ? opened.value : undefined
}

/** The settle summary, for posting once (VE-06); `clearSummary` erases it afterwards. */
export function openSummary(ctx: Pick<JobsContext, "keys">, job: JobRecord) {
  if (!job.summaryEnc) return undefined
  const opened = openJson(ctx.keys, job.summaryEnc, summaryContext(job.jid), (value) =>
    typeof value === "string" ? value : undefined,
  )
  return opened.ok ? opened.value : undefined
}

// ---------------------------------------------------------------------------------------------------------------------
// Routing changes the intake makes (VE-06 decides; these only move the job)
// ---------------------------------------------------------------------------------------------------------------------

export type Moved =
  | { readonly ok: true; readonly job: JobRecord }
  | {
      readonly ok: false
      readonly state?: JobState
      /** `body-gone`: the job's body has ended, so it is not dispatched (EV-27), whatever its state. */
      readonly code: "not-found" | "wrong-state" | "no-offer-key" | "body-gone"
    }

const notFound = (): Moved => ({ ok: false, code: "not-found" })
const wrongState = (job: JobRecord): Moved => ({ ok: false, state: job.state, code: "wrong-state" })

/**
 * Offers a job to the sponsor's computers: `received` or `waiting` to `offered`, the declines of any earlier round
 * cleared, and a signed offer for 30 seconds. `queueUntil` says where the job goes when nobody claims it: back to the
 * queue until then (a waiting job keeps its own), otherwise it expires. Nothing is offered without a signing key.
 */
export async function offerJob(
  ctx: JobsContext,
  jid: string,
  options: { readonly queueUntil?: number } = {},
): Promise<
  (Moved & { readonly ok: false }) | { readonly ok: true; readonly job: JobRecord; readonly offer: SignedOffer }
> {
  const key = ctx.offer
  if (!key) return { ok: false, code: "no-offer-key" }
  const moved = await change<Moved>(
    ctx,
    jid,
    (job) => {
      if (job.state !== "received" && job.state !== "waiting") return { answer: wrongState(job) }
      const until = job.state === "waiting" ? job.queueUntil : options.queueUntil
      const limit = Math.min(queueDeadline(job.platform, job.receivedAt), job.bodyExpiresAt)
      const base = withoutKeys(next(job, { state: "offered", offeredAt: ctx.now, declines: [] }), "queueUntil")
      return {
        next: until !== undefined && until > ctx.now ? { ...base, queueUntil: Math.min(until, limit) } : base,
        done: (written) => ({ ok: true, job: written }),
      }
    },
    notFound,
  )
  if (!moved.ok) return moved
  await audit(ctx, moved.job, { event: "offer" })
  return { ok: true, job: moved.job, offer: signOffer(key, { account: moved.job.sponsor, jid, now: ctx.now }) }
}

/** Puts a job in the queue: `received` or `offered` to `waiting` until `until`, never past the queue's own limit. */
export async function queueJob(ctx: JobsContext, jid: string, until: number): Promise<Moved> {
  const moved = await change<Moved>(
    ctx,
    jid,
    (job) => {
      if (job.state !== "received" && job.state !== "offered") return { answer: wrongState(job) }
      const limit = Math.min(queueDeadline(job.platform, job.receivedAt), job.bodyExpiresAt)
      const queueUntil = Math.min(until, limit)
      if (!(queueUntil > ctx.now)) return { answer: wrongState(job) }
      return {
        next: withoutKeys(next(job, { state: "waiting", route: "queue", queueUntil }), "device", "lease"),
        done: (written) => ({ ok: true, job: written }),
      }
    },
    notFound,
  )
  if (moved.ok) await audit(ctx, moved.job, { event: "route", code: "queue" })
  return moved
}

/**
 * Hands a job to the binder's GitHub Actions: `received` or `offered` to `dispatched`, with @vector's ticket hash
 * (R-A1), which `ticket:<hash>` maps back to the job for the start hook. A claim after this gets 409, and a job any
 * computer ever claimed is never dispatched (3.4: the laptop never hands a claimed job to Actions). The ticket lives
 * only as long as the body (EV-27), and a job whose body has ended is not dispatched: its run could never read it. That
 * answers `body-gone`, not `wrong-state`, so a router can tell it from a lost race.
 */
export async function dispatchJob(
  ctx: JobsContext,
  jid: string,
  input: { readonly ticketHash: string },
): Promise<Moved> {
  if (!TICKET_HASH_PATTERN.test(input.ticketHash)) return { ok: false, code: "wrong-state" }
  if (!JOB_ID_PATTERN.test(jid)) return notFound()
  const candidate = await readJob(ctx.store, jid)
  if (!candidate) return notFound()
  if (!(ctx.now < candidate.bodyExpiresAt)) return { ok: false, state: candidate.state, code: "body-gone" }
  await authorizedCommands(ctx.store, await jobGuards(ctx, candidate), [
    ["SET", everywhereKeys.ticket(input.ticketHash), jid, "PX", untilBodyEnds(candidate, ctx.now, KEEP_MS.ticket)],
  ])
  const moved = await change<Moved>(
    ctx,
    jid,
    (job) => {
      if (job.state !== "received" && job.state !== "offered") return { answer: wrongState(job) }
      if (job.claimedAt !== undefined || job.device !== undefined) return { answer: wrongState(job) }
      return {
        next: withoutKeys(
          next(job, { state: "dispatched", route: "actions", dispatchedAt: ctx.now, ticketHash: input.ticketHash }),
          "queueUntil",
        ),
        done: (written) => ({ ok: true, job: written }),
      }
    },
    notFound,
  )
  if (!moved.ok) return moved
  await audit(ctx, moved.job, { event: "route", code: "actions" })
  return moved
}

/**
 * @vector's start hook (R-A2): the run for this ticket started, so `dispatched` becomes `running` with its run id.
 * The step first links the run to the job under the guards `change()` has just read, then moves the job, as the
 * dispatch writes its ticket before moving the job: `run:<rid>` until the body ends (EV-27), and the settle index
 * `run:<rid>:settle` for KEEP_MS.runSettle (EV-30), both in one EVAL. A link left by a change that then lost is
 * harmless: the body route and the settle re-check the record's rid. `ticket:<hash>` decides the job; the ticket's job
 * id (`jobId`, R-A1) only cross-checks it, and a ticket that names another job moves nothing.
 */
export async function startDispatched(
  ctx: JobsContext,
  ticketHash: string,
  rid: string,
  jobId?: string,
): Promise<Moved> {
  if (!TICKET_HASH_PATTERN.test(ticketHash) || !RID_PATTERN.test(rid)) return notFound()
  const jid = await getValue(ctx.store, everywhereKeys.ticket(ticketHash))
  if (jid === undefined || !JOB_ID_PATTERN.test(jid) || (jobId !== undefined && jobId !== jid)) return notFound()
  return change<Moved>(
    ctx,
    jid,
    (job) => {
      if (job.state !== "dispatched" || job.ticketHash !== ticketHash) return { answer: wrongState(job) }
      return {
        next: next(job, { state: "running", startedAt: ctx.now, rid }),
        before: [
          ["SET", everywhereKeys.run(rid), jid, "PX", untilBodyEnds(job, ctx.now, KEEP_MS.run)],
          ["SET", everywhereKeys.runSettle(rid), jid, "PX", KEEP_MS.runSettle],
        ],
        done: (written) => ({ ok: true, job: written }),
      }
    },
    notFound,
  )
}

/**
 * What @vector's settle hook says about a run (EV-30): its id and its outcome, mapped to this module's words. `branch`
 * (EV-25) is the branch the run's publish job pushes to, given only when that job may have opened a pull request.
 */
export type RunSettle = { readonly rid: string; readonly outcome: ActionsOutcome; readonly branch?: string }
export type RunSettled =
  | { readonly ok: true; readonly job: JobRecord; readonly fresh: boolean }
  | (Moved & { readonly ok: false })

/**
 * @vector's settle hook (R-A3, EV-30): run `rid` ended, so its job goes `running` → `settled` with the run's outcome.
 * Fenced like a laptop settle: only that run's own running Actions job moves (a laptop job, another run's job or a job
 * that has not started answers wrong-state), and a job this already settled answers `fresh: false`, so a repeated
 * settle never posts twice. The result holds no pull request link (EV-30 (f)). Ending the job queues it on the reply
 * outbox in the same script, as every end does, and erases its body and links. With a `branch`, the settle also writes
 * `run:<rid>:pr` for KEEP_MS.runPr and the job's place in `jobs:prs` (EV-25), which the job's end does not erase, so
 * the sweep can look for the pull request that branch gets (`sweepPullRequests`), from its next run.
 */
export async function settleDispatched(ctx: JobsContext, jid: string, input: RunSettle): Promise<RunSettled> {
  const missing = { ok: false, code: "not-found" } as const
  if (!JOB_ID_PATTERN.test(jid) || !RID_PATTERN.test(input.rid)) return missing
  if (!(ACTIONS_OUTCOMES as readonly string[]).includes(input.outcome)) return { ok: false, code: "wrong-state" }
  const settled = await change<RunSettled>(
    ctx,
    jid,
    (job) => {
      // Only an Actions start sets a rid, so this also refuses every laptop job.
      if (job.rid !== input.rid || (job.state !== "running" && job.state !== "settled"))
        return { answer: { ok: false, state: job.state, code: "wrong-state" } }
      if (job.state === "settled") return { answer: { ok: true, job, fresh: false } }
      const branch = input.branch !== undefined && DISPATCH_BRANCH.test(input.branch) ? input.branch : undefined
      return {
        next: ended(job, "settled", ctx.now, { outcome: input.outcome }),
        ...(branch === undefined
          ? {}
          : {
              before: [
                ["SET", everywhereKeys.runPr(input.rid), branch, "PX", KEEP_MS.runPr],
                ["ZADD", everywhereKeys.jobsPrs(), ctx.now, jid],
              ],
            }),
        done: (written) => ({ ok: true, job: written, fresh: true }),
      }
    },
    () => missing,
  )
  if (settled.ok && settled.fresh) await audit(ctx, settled.job, { event: "settle", code: input.outcome })
  return settled
}

/**
 * EV-25: puts a link to the run's own head-branch-checked pull request on that run's settled Actions job, once, and
 * queues the job on the reply outbox so each adapter posts its result again with the link (`renderResult`). Only while
 * the run's `run:<rid>:pr` window lasts, only on that run's settled Actions job of this repository (a laptop job,
 * another run's job or one that ended any other way answers wrong-state), and a job that has a link answers `fresh:
 * false` and writes nothing. ATTACH_PR_SCRIPT is fenced like a transition and also waits (`posting`) while a post of the
 * job holds its post lock, since that post renders the record it read under the lock (events.ts). A later sweep tries
 * again. The link itself comes only from runPullRequest's check (github-app.ts), never from the engine's report.
 */
export async function attachPullRequest(
  ctx: JobsContext,
  jid: string,
  input: { readonly rid: string; readonly prUrl: string },
): Promise<Attached> {
  const missing = { ok: false, code: "not-found" } as const
  if (!JOB_ID_PATTERN.test(jid) || !RID_PATTERN.test(input.rid) || !PR_URL_PATTERN.test(input.prUrl)) return missing
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const job = await readJob(ctx.store, jid)
    if (!job) return missing
    const repository = PR_URL_PATTERN.exec(input.prUrl)?.[1] ?? ""
    if (
      job.route !== "actions" ||
      job.rid !== input.rid ||
      job.state !== "settled" ||
      repository.toLowerCase() !== job.repository.fullName.toLowerCase()
    )
      return { ok: false, state: job.state, code: "wrong-state" }
    if (job.result?.prUrl !== undefined) return { ok: true, job, fresh: false }
    if ((await getValue(ctx.store, everywhereKeys.runPr(input.rid))) === undefined)
      return { ok: false, state: job.state, code: "wrong-state" }
    const written: JobRecord = { ...job, version: job.version + 1, result: { ...job.result, prUrl: input.prUrl } }
    const guards = await jobGuards(ctx, job)
    const keys = [everywhereKeys.job(jid), everywhereKeys.jobsPosts(), everywhereKeys.jobPostLock(jid)]
    const argv = [job.version, job.state, encodeJobRecord(written), recordTtl(job, ctx.now), jid, ctx.now]
    const result = storeInteger(
      await (guards.length
        ? authorizedScript(ctx.store, guards, ATTACH_PR_SCRIPT, keys, argv)
        : runScript(ctx.store, ATTACH_PR_SCRIPT, keys, argv)),
    )
    if (result === 1) {
      // Best effort, as the end-of-job unlink is: the record holds the link now, so a later sweep stops at it anyway.
      await Promise.resolve()
        .then(async () => {
          await deleteKeys(ctx.store, everywhereKeys.runPr(input.rid))
          await ctx.store(["ZREM", everywhereKeys.jobsPrs(), jid])
        })
        .catch((error) => report("unlink-pr", error, jid))
      return { ok: true, job: written, fresh: true }
    }
    if (result === 0) return missing
    if (result === -3) return { ok: false, state: job.state, code: "posting" }
    if (result !== -1) throw storeUnavailable()
  }
  throw new Busy()
}

export type Attached =
  | { readonly ok: true; readonly job: JobRecord; readonly fresh: boolean }
  | { readonly ok: false; readonly state?: JobState; readonly code: "not-found" | "wrong-state" | "posting" }

/**
 * EV-25: the fenced write attachPullRequest makes. KEYS: job, `jobs:posts`, the job's post lock. ARGV: expected
 * version, expected state, the next record, its TTL, jid, the outbox score. Answers 1, 0 (no record), -1 (someone
 * changed it first) or -3 (a post of the job holds its lock).
 */
export const ATTACH_PR_SCRIPT = luaKeyTypes(["string", "zset", "string"]) + [
  "local raw = redis.call('GET', KEYS[1])",
  "if not raw then return 0 end",
  'local version, state = string.match(raw, \'^{"version":(%d+),"state":"([a-z]+)"\')',
  "if version ~= ARGV[1] or state ~= ARGV[2] then return -1 end",
  "if redis.call('EXISTS', KEYS[3]) == 1 then return -3 end",
  "redis.call('SET', KEYS[1], ARGV[3], 'PX', ARGV[4])",
  "redis.call('ZADD', KEYS[2], ARGV[6], ARGV[5])",
  "return 1",
].join(" ")

/** How many watched jobs one sweep asks GitHub about (EV-25): each ask mints, reads and revokes a token. */
export const PR_SWEEP_LIMIT = 20
/**
 * How long after the sweep starts it may still start an ask (EV-25), within the cron's 60 s, so a slow GitHub makes the
 * sweep ask about fewer jobs. An ask already started is bounded only by its GitHub calls (10 s each); the outbox runs
 * before the asks, so a sweep the function limit cuts short loses at most that ask, which the next minute repeats.
 */
export const PR_SWEEP_MS = 20_000

/** EV-25: the pull request a settled Actions job's run opened on `branch`, checked (github-app.ts runPullRequest). */
export type RunPullRequest = (job: JobRecord, branch: string) => Promise<string | undefined>

/**
 * EV-25: the cron's look for the pull requests of recently settled Actions runs. `jobs:prs` scores each job by when it
 * was settled or last asked about, so a sweep asks about at most `limit` jobs, the longest waiting first, and each one
 * it asks about moves behind every job not yet asked: twenty windows that keep answering none never starve a newer
 * one. No ask starts once `now()` reaches `until`; the jobs left keep their place for the next minute. A job that ended
 * any other way, has a link already, or whose `run:<rid>:pr` window is gone leaves the index, and so does any job not
 * asked about for a whole window. A failed read or a lost race keeps the job; one job's failure is logged with its id
 * and never stops the rest. Answers how many links it attached.
 */
export async function sweepPullRequests(
  ctx: JobsContext,
  find: RunPullRequest,
  bound: { readonly limit?: number; readonly until?: number; readonly now?: () => number } = {},
) {
  const index = everywhereKeys.jobsPrs()
  // Settled or last asked a whole window ago, so the window has ended too.
  await ctx.store(["ZREMRANGEBYSCORE", index, "-inf", ctx.now - KEEP_MS.runPr])
  const jids = members(
    await ctx.store(["ZRANGEBYSCORE", index, "-inf", ctx.now, "LIMIT", 0, bound.limit ?? PR_SWEEP_LIMIT]),
  )
  let attached = 0
  for (const jid of jids) {
    if (bound.until !== undefined && (bound.now ?? Date.now)() >= bound.until) break
    try {
      const job = await readJob(ctx.store, jid)
      const branch = job?.rid === undefined ? undefined : await getValue(ctx.store, everywhereKeys.runPr(job.rid))
      if (
        !job?.rid ||
        job.state !== "settled" ||
        job.route !== "actions" ||
        job.result?.prUrl !== undefined ||
        branch === undefined ||
        !DISPATCH_BRANCH.test(branch)
      ) {
        await ctx.store(["ZREM", index, jid])
        continue
      }
      // XX: a job an attach or an erase took out meanwhile stays out.
      await ctx.store(["ZADD", index, "XX", ctx.now, jid])
      const prUrl = await find(job, branch)
      if (prUrl === undefined) continue
      const moved = await attachPullRequest(ctx, jid, { rid: job.rid, prUrl })
      if (moved.ok && moved.fresh) attached++
    } catch (error) {
      report("pull-request", error, jid)
    }
  }
  return attached
}

/** Refuses a job that was received, offered or claimed (lasting declines, a refusal found after intake). */
export async function refuseJob(ctx: JobsContext, jid: string, code: RefusalCode | DeclineCode): Promise<Moved> {
  const moved = await change<Moved>(
    ctx,
    jid,
    (job) => {
      if (job.state !== "received" && job.state !== "offered" && job.state !== "claimed")
        return { answer: wrongState(job) }
      return { next: ended(job, "refused", ctx.now, { code }), done: (written) => ({ ok: true, job: written }) }
    },
    notFound,
  )
  if (moved.ok) await audit(ctx, moved.job, { event: "job-refused", code })
  return moved
}

/** Cancels a live job (a platform stop, the user, the `stop` switch, an erase). A computer running it hears `stop`. */
export async function cancelJob(ctx: JobsContext, jid: string): Promise<Moved> {
  const moved = await change<Moved>(
    ctx,
    jid,
    (job) => {
      if (TERMINAL_STATES.has(job.state)) return { answer: wrongState(job) }
      return { next: ended(job, "cancelled", ctx.now), done: (written) => ({ ok: true, job: written }) }
    },
    notFound,
  )
  if (moved.ok) await audit(ctx, moved.job, { event: "settle", code: "cancelled" })
  return moved
}

/** Github hand-back races only pre-start work. A verified started report wins permanently, including after settle. */
export async function finishGithubOffer(ctx: JobsContext, jid: string): Promise<boolean> {
  const result = await change<{ handled: boolean; refused?: JobRecord }>(ctx, jid, (job) => {
    if (job.platform !== "github") return { answer: { handled: false } }
    if (job.startedAt !== undefined) return { answer: { handled: true } }
    if (TERMINAL_STATES.has(job.state)) return { answer: { handled: false } }
    if (!["received", "offered", "claimed"].includes(job.state)) return { answer: { handled: false } }
    return { next: ended(job, "refused", ctx.now, { code: "no-place" }), done: (refused) => ({ handled: false, refused }) }
  }, () => ({ handled: false }))
  if (result.refused) await audit(ctx, result.refused, { event: "job-refused", code: "no-place" })
  return result.handled
}

/** Server-owned platform ids only; no model text. Kept sealed across independent route/report/sweep invocations. */
export async function updateJobReply(ctx: JobsContext, jid: string, patch: Readonly<Record<string, string | number | boolean | null>>): Promise<boolean> {
  if (Object.keys(patch).length > 40 || Object.entries(patch).some(([key, value]) => !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) ||
    (value !== null && !["string", "number", "boolean"].includes(typeof value)) || (typeof value === "number" && !Number.isFinite(value))) || JSON.stringify(patch).length > 8_000) return false
  return change<boolean>(ctx, jid, (job) => {
    const reply = { ...openReply(ctx, job), ...patch }
    if (JSON.stringify(reply).length > 16_000) return { answer: false }
    return { next: next(job, { replyEnc: sealJson(ctx.keys, reply, replyContext(jid)) }), done: () => true }
  }, () => false)
}

/** Erases a posted summary from an ended job's record (3.2: erased once posted). */
export async function clearSummary(ctx: JobsContext, jid: string): Promise<boolean> {
  return change<boolean>(
    ctx,
    jid,
    (job) =>
      job.summaryEnc ? { next: withoutKeys(next(job, {}), "summaryEnc"), done: () => true } : { answer: false },
    () => false,
  )
}

// ---------------------------------------------------------------------------------------------------------------------
// The body by reference (R-A4, EV-27): what an Actions run reads, once
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Hands a run its job's sealed body once, fenced like a transition: only while the record still starts with the
 * version and state it was read with, and only while the body exists, it sets the run's body-read marker (NX) for as
 * long as the body has left in Redis's own clock (at most ARGV[3]) and answers the body. KEYS: job, body, the run's
 * marker. ARGV: expected version, expected state, the marker's longest TTL. Answers {1, body}, {0} (no record), {-1}
 * (someone changed it first), {-2} (the body is gone) or {-3} (this run already read it).
 */
export const READ_BODY_ONCE_SCRIPT =
  luaKeyTypes(["string", "string", "string"]) +
  [
    "local raw = redis.call('GET', KEYS[1])",
    "if not raw then return {0} end",
    'local version, state = string.match(raw, \'^{"version":(%d+),"state":"([a-z]+)"\')',
    "if version ~= ARGV[1] or state ~= ARGV[2] then return {-1} end",
    "local body = redis.call('GET', KEYS[2])",
    "if not body then return {-2} end",
    "local ttl = redis.call('PTTL', KEYS[2])",
    "if ttl < 1 or ttl > tonumber(ARGV[3]) then ttl = tonumber(ARGV[3]) end",
    "if not redis.call('SET', KEYS[3], '1', 'NX', 'PX', ttl) then return {-3} end",
    "return {1, body}",
  ].join(" ")

/** What an Actions run reads (R-A4): the requester's words, the untrusted context and the platform it came from. */
export type RunBody = {
  readonly task: string
  readonly context: readonly UntrustedItem[]
  /** The outside marker: the platform id (6.6). */
  readonly outside: PlatformId
}

export type RunBodyVerdict =
  | { readonly ok: true; readonly body: RunBody }
  | { readonly ok: false; readonly status: 404; readonly code: "NOT_FOUND" }
  | { readonly ok: false; readonly status: 410; readonly code: "EVERYWHERE_BODY_GONE" }

/** Verified run identity and the current platform and repository checks. */
export type RunBodyRequest = {
  readonly jid: string
  readonly account: string
  readonly rid: string
  readonly repository: string
  readonly platformOn: (platform: PlatformId) => boolean
  readonly isPrivate: (repository: JobRecord["repository"]) => Promise<boolean>
}

const RUN_NOT_FOUND = { ok: false, status: 404, code: "NOT_FOUND" } as const
const BODY_GONE = { ok: false, status: 410, code: "EVERYWHERE_BODY_GONE" } as const

/**
 * An Actions run reads its job's body by reference (3.6, R-A4, VE-30): `input` is what its verified `vrt_` token
 * says (the account, the rid and the repository id, decimal), plus whether a platform is still on (`platformOn` of
 * the route's config). Only the run that `run:<rid>` links to this job gets it, only while that job is a running
 * Actions job of that account, of that repository, from a platform that is still on (not GitHub, whose laptop reads
 * the thread itself) and on a repository confirmed live private (E11), and only once (410 after). The read and
 * its marker are one fenced EVAL under the job's authority. Ineligible callers get the same 404 without spending
 * the read. The run link is checked before loading the job. The response omits the requester's label.
 */
export async function readRunBody(ctx: JobsContext, input: RunBodyRequest): Promise<RunBodyVerdict> {
  if (!JOB_ID_PATTERN.test(input.jid) || !RID_PATTERN.test(input.rid)) return RUN_NOT_FOUND
  if ((await getValue(ctx.store, everywhereKeys.run(input.rid))) !== input.jid) return RUN_NOT_FOUND
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const job = await readJob(ctx.store, input.jid)
    if (!job || !linkedRun(job, input)) return RUN_NOT_FOUND
    if (!(ctx.now < job.bodyExpiresAt)) return BODY_GONE
    const guards = await jobGuards(ctx, job)
    const privateNow = await Promise.resolve(job.repository).then(input.isPrivate).catch(() => false)
    if (privateNow !== true) return RUN_NOT_FOUND
    const answer = await authorizedScript(
      ctx.store,
      guards,
      READ_BODY_ONCE_SCRIPT,
      [everywhereKeys.job(job.jid), everywhereKeys.jobBody(job.jid), everywhereKeys.runBodyRead(input.rid)],
      [job.version, job.state, KEEP_MS.bodyRead],
    )
    if (!Array.isArray(answer)) throw storeUnavailable()
    const code = storeInteger(answer[0])
    if (code === -1) continue
    if (code === 0) return RUN_NOT_FOUND
    if (code === -2 || code === -3) return BODY_GONE
    if (code !== 1 || typeof answer[1] !== "string") throw storeUnavailable()
    // The read is spent: a body that does not open is damage, answered 503, never a second read.
    const opened = openJson(ctx.keys, answer[1], bodyContext(job.jid), decodeBody)
    if (!opened.ok) throw storeUnavailable()
    return {
      ok: true,
      body: {
        task: opened.value.task,
        context: opened.value.context.map((item) => ({ from: item.from, text: item.text })),
        outside: job.platform,
      },
    }
  }
  throw new Busy()
}

function linkedRun(job: JobRecord, input: RunBodyRequest) {
  return (
    sponsored(job, input.account) &&
    job.route === "actions" &&
    job.rid === input.rid &&
    job.state === "running" &&
    String(job.repository.id) === input.repository &&
    !job.repository.shared &&
    job.platform !== "github" &&
    input.platformOn(job.platform)
  )
}

// ---------------------------------------------------------------------------------------------------------------------
// What computers do: claim, decline, report, settle
// ---------------------------------------------------------------------------------------------------------------------

export type Refused = {
  readonly ok: false
  readonly status: 400 | 404 | 409
  readonly code: string
  readonly reason?: string
  /** A claim that found the body gone ended the job: the adapters post its fixed reply. */
  readonly expired?: JobRecord
}

const NOT_FOUND: Refused = { ok: false, status: 404, code: "NOT_FOUND" }
const MISMATCH: Refused = { ok: false, status: 409, code: "LEASE_MISMATCH" }

function sponsored(job: JobRecord, account: string) {
  return job.sponsor === account.toLowerCase()
}

/** The job is held by this computer under this lease. */
function holds(job: JobRecord, device: string, lease: string | undefined) {
  return job.route === "laptop" && job.device === device && lease !== undefined && job.lease?.id === lease
}

export type ClaimVerdict =
  | { readonly ok: true; readonly job: EverywhereJob; readonly record: JobRecord; readonly fresh: boolean }
  | Refused

/**
 * A computer claims a job (3.5 step 3): only the sponsor's own computers (404 otherwise), and only an `offered` or
 * `waiting` job (409 `JOB_TAKEN` after a dispatch, another claim or its end). The claim takes a 5-minute lease and
 * answers the job with its body. A claim that finds the body gone ends the job `expired` (409 `JOB_EXPIRED`), so no
 * job ever starts without its task. The same computer claiming again gets the same job and lease back.
 */
export async function claimJob(
  ctx: JobsContext,
  input: { readonly account: string; readonly jid: string; readonly device: string },
): Promise<ClaimVerdict> {
  const verdict = await change<ClaimVerdict | { readonly gone: JobRecord }>(
    ctx,
    input.jid,
    async (job) => {
      if (!sponsored(job, input.account)) return { answer: NOT_FOUND }
      if (
        (job.state === "claimed" || job.state === "running") &&
        job.route === "laptop" &&
        job.device === input.device
      ) {
        const again = await readJobBody(ctx, job.jid)
        if (!again || !job.lease || !job.limits) return { answer: { ok: false, status: 409, code: "JOB_TAKEN" } }
        return { answer: { ok: true, job: claimedJob(job, again, job.lease, job.limits), record: job, fresh: false } }
      }
      if (job.state !== "offered" && job.state !== "waiting")
        return { answer: { ok: false, status: 409, code: "JOB_TAKEN" } }
      const body = ctx.now < job.bodyExpiresAt ? await readJobBody(ctx, job.jid) : undefined
      if (!body)
        return {
          next: ended(job, "expired", ctx.now, { outcome: "expired", ending: "expired" }),
          done: (written) => ({ gone: written }),
        }
      const lease = { id: randomId(), expiresAt: ctx.now + TIMING.leaseMs }
      const limits = jobLimits(job.platform, job.receivedAt, ctx.now)
      const decoded = decodeJob(claimedJob(job, body, lease, limits))
      if (!decoded.ok)
        return {
          next: ended(job, "failed", ctx.now),
          done: () => ({ ok: false, status: 409, code: "JOB_INVALID" }) as const,
        }
      return {
        // A claim is final, so the offer round's declines and the queue it would have gone back to are dropped.
        next: withoutKeys(
          next(job, { state: "claimed", route: "laptop", device: input.device, lease, claimedAt: ctx.now, limits }),
          "declines",
          "queueUntil",
        ),
        body: "require",
        done: (written) => ({ ok: true, job: decoded.value, record: written, fresh: true }),
      }
    },
    () => NOT_FOUND,
    input.account,
  )
  if ("gone" in verdict) {
    await audit(ctx, verdict.gone, { event: "settle", code: "expired" })
    return { ok: false, status: 409, code: "JOB_EXPIRED", expired: verdict.gone }
  }
  if (verdict.ok && verdict.fresh) await audit(ctx, verdict.record, { event: "claim", device: input.device })
  return verdict
}

export type DeclineVerdict = { readonly ok: true; readonly recorded: boolean; readonly job?: JobRecord } | Refused

/**
 * A computer turns a job down (3.4 step 5a, 3.5 steps 2 and 3, 4.1). Before a claim the decline is recorded for the
 * offer round the intake is waiting on, where a `busy` decline moves the job on and lasting ones refuse it. After a
 * claim (with its lease, `claimed` or `running`) the job ends `refused` with the decline's reason, whatever it is: a
 * claim is final, so a job a computer held never goes back to an offer, the queue or Actions (3.4, E8). For a GitHub
 * handoff the job's end answers `handled: false`, and @vector's own run goes on.
 */
export async function declineJob(
  ctx: JobsContext,
  input: {
    readonly account: string
    readonly jid: string
    readonly device: string
    readonly reason: DeclineCode
    readonly lease?: string
  },
): Promise<DeclineVerdict> {
  const verdict = await change<DeclineVerdict>(
    ctx,
    input.jid,
    (job) => {
      if (!sponsored(job, input.account)) return { answer: NOT_FOUND }
      const claimedHere = (job.state === "claimed" || job.state === "running") && job.device === input.device
      if (input.lease !== undefined || claimedHere) {
        if (!holds(job, input.device, input.lease)) return { answer: MISMATCH }
        if (job.state !== "claimed" && job.state !== "running") return { answer: MISMATCH }
        return {
          next: ended(job, "refused", ctx.now, { code: input.reason }),
          done: (written) => ({ ok: true, recorded: true, job: written }),
        }
      }
      if (job.state !== "offered") return { answer: { ok: true, recorded: false } }
      const declines = [...(job.declines ?? []).filter((entry) => entry.device !== input.device)]
      declines.push({ device: input.device, reason: input.reason })
      return {
        next: next(job, { declines: declines.slice(-32) }),
        done: (written) => ({ ok: true, recorded: true, job: written }),
      }
    },
    () => NOT_FOUND,
    input.account,
  )
  if (verdict.ok && verdict.recorded && verdict.job) {
    await audit(ctx, verdict.job, { event: "decline", device: input.device, code: input.reason })
    if (verdict.job.state === "refused") await audit(ctx, verdict.job, { event: "job-refused", code: input.reason })
  }
  return verdict
}

export type ReportAction = "continue" | "stop" | "lost"
export type ReportVerdict =
  | { readonly ok: true; readonly action: ReportAction; readonly leaseExpiresAt?: number; readonly job?: JobRecord }
  | Refused

/**
 * A milestone report or heartbeat from the computer holding the job (3.5 step 7). Only the sponsor's job (404), only
 * from the device and lease that claimed it (409). It renews the lease for 5 minutes and moves `claimed` to
 * `running`; a newer `seq` records the milestone and file count. A cancelled job, or one past its deadline, answers
 * `stop`; a lost one `lost`. The runner aborts and pushes nothing on either.
 */
export async function reportJob(
  ctx: JobsContext,
  input: { readonly account: string; readonly device: string; readonly report: Report },
): Promise<ReportVerdict> {
  const report = input.report
  return change<ReportVerdict>(
    ctx,
    report.jid,
    (job) => {
      if (!sponsored(job, input.account)) return { answer: NOT_FOUND }
      if (job.device !== input.device || job.lease?.id !== report.lease || job.route !== "laptop")
        return { answer: MISMATCH }
      if (job.state === "lost") return { answer: { ok: true, action: "lost" } }
      if (job.state === "cancelled") return { answer: { ok: true, action: "stop" } }
      if (job.state !== "claimed" && job.state !== "running")
        return { answer: { ok: false, status: 409, code: "JOB_ENDED" } }
      if (job.platform === "github" && job.state === "claimed" && report.milestone !== "started")
        return { answer: { ok: true, action: "stop" } }
      if (job.limits && ctx.now >= job.limits.deadline) return { answer: { ok: true, action: "stop" } }
      const newer = report.seq > (job.seq ?? -1)
      const lease = { id: report.lease, expiresAt: ctx.now + TIMING.leaseMs }
      return {
        next: next(job, {
          state: "running",
          lease,
          lastReportAt: ctx.now,
          ...(job.state === "claimed" ? { startedAt: ctx.now } : {}),
          ...(newer ? { seq: report.seq } : {}),
          ...(newer && report.milestone !== "heartbeat" ? { milestone: report.milestone } : {}),
          ...(newer && report.files !== undefined ? { files: report.files } : {}),
        }),
        done: (written) => ({ ok: true, action: "continue", leaseExpiresAt: lease.expiresAt, job: written }),
      }
    },
    () => NOT_FOUND,
    input.account,
  )
}

export type SettleVerdict = { readonly ok: true; readonly job: JobRecord; readonly fresh: boolean } | Refused

/**
 * The computer's result (3.5 step 8). Only the sponsor's job (404), from the device and lease holding it (409). The
 * PR link must point into the job's own repository and the branch must be the job's own (400). Settling records the
 * outcome and links, seals the summary until it is posted, and erases the body. A repeated settle from the same lease
 * answers as the first did.
 */
export async function settleJob(
  ctx: JobsContext,
  input: { readonly account: string; readonly device: string; readonly settle: Settle },
): Promise<SettleVerdict> {
  const settle = input.settle
  const verdict = await change<SettleVerdict>(
    ctx,
    settle.jid,
    (job) => {
      if (!sponsored(job, input.account)) return { answer: NOT_FOUND }
      if (!holds(job, input.device, settle.lease)) return { answer: MISMATCH }
      if (settle.prUrl !== undefined) {
        const repository = PR_URL_PATTERN.exec(settle.prUrl)?.[1] ?? ""
        if (repository.toLowerCase() !== job.repository.fullName.toLowerCase())
          return { answer: { ok: false, status: 400, code: "EVERYWHERE_INVALID", reason: "prUrl: other repository" } }
      }
      if (settle.branch !== undefined && settle.branch !== expectedBranch(job))
        return { answer: { ok: false, status: 400, code: "EVERYWHERE_INVALID", reason: "branch: not this job's" } }
      if (job.state === "settled") return { answer: { ok: true, job, fresh: false } }
      if (job.state !== "claimed" && job.state !== "running")
        return { answer: { ok: false, status: 409, code: "JOB_ENDED" } }
      const result: JobResult = {
        ...(settle.branch !== undefined ? { branch: settle.branch } : {}),
        ...(settle.prUrl !== undefined ? { prUrl: settle.prUrl } : {}),
        ...(settle.headSha !== undefined ? { headSha: settle.headSha } : {}),
        ...(settle.files !== undefined ? { files: settle.files } : {}),
        ...(settle.checks !== undefined ? { checks: settle.checks } : {}),
        ...(settle.needs !== undefined ? { needs: [...settle.needs] } : {}),
      }
      const summary =
        settle.summary !== undefined && settle.summary.trim() !== ""
          ? { summaryEnc: sealJson(ctx.keys, settle.summary, summaryContext(job.jid)) }
          : {}
      return {
        next: ended(job, "settled", ctx.now, { outcome: settle.outcome, result, ...summary }),
        done: (written) => ({ ok: true, job: written, fresh: true }),
      }
    },
    () => NOT_FOUND,
    input.account,
  )
  if (verdict.ok && verdict.fresh)
    await audit(ctx, verdict.job, { event: "settle", device: input.device, code: settle.outcome })
  return verdict
}

// ---------------------------------------------------------------------------------------------------------------------
// Timeouts: the sweep (VE-06's cron) and the lazy sweep every jobs call makes
// ---------------------------------------------------------------------------------------------------------------------

export type EndedJob = { readonly job: JobRecord; readonly ending?: Ending }
type Swept = { readonly job: JobRecord; readonly ended: boolean; readonly ending?: Ending }

/**
 * EV-30: `lazy` is an account's own sweep, which leaves an overdue Actions run to the cron for ACTIONS_CRON_GRACE_MS;
 * never for a job whose authority ended, since no sweep reads its record and it is retired at its due time (A9).
 * `read` is how the job's run ended, as the cron read it before the change: its outcome, or "unread" when the read
 * failed. A running job's rid never changes, so the read is always this job's run.
 */
type Overdue = { readonly lazy: boolean; readonly read?: ActionsOutcome | "unread" }

/** How a sweep treats an overdue Actions run (EV-30): `lazy` for an account's own sweep; the cron's reader. */
type Sweep = { readonly lazy: boolean; readonly runEnd?: ActionsRunEnd }

/**
 * What a due job becomes (3.4): an unrouted job and a waiting one expire; an offer nobody claimed goes back to the
 * queue when it has one, else expires; a laptop job with no report for a lease length is `lost`; a dispatch with no
 * start hook in 900 s fails (`not-started`). An Actions run past its longest run is settled with the outcome @vector
 * recorded once it ended, and otherwise fails (outcome `failed`); an account's own sweep, and the cron while the record
 * cannot be read, leave it for ACTIONS_CRON_GRACE_MS first (EV-30). A Jira Actions run is due 50 minutes after intake:
 * unless the cron read that it ended, it expires then with `jira-actions-running`, with no grace. Under the `stop`
 * switch every live job ends at once: waiting ones expire and the rest are cancelled.
 */
function timeout(job: JobRecord, now: number, stop: boolean, overdue: Overdue): Decision<Swept> | undefined {
  const expire = (ending: Ending = job.platform === "jira" ? "jira-waiting" : "expired"): Decision<Swept> => ({
    next: ended(job, "expired", now, { outcome: "expired", ending }),
    done: (written) => ({ job: written, ended: true, ending }),
  })
  if (TERMINAL_STATES.has(job.state)) return undefined
  if (stop) {
    if (job.state === "waiting" || job.state === "received" || job.state === "offered") return expire()
    return { next: ended(job, "cancelled", now), done: (written) => ({ job: written, ended: true }) }
  }
  const due = job.due ?? dueOf(job)
  if (due === undefined || due > now) return undefined
  switch (job.state) {
    case "received":
    case "waiting":
      return expire()
    case "offered": {
      const until = job.queueUntil
      if (until !== undefined && until > now && job.bodyExpiresAt > now)
        return {
          next: withoutKeys(next(job, { state: "waiting", route: "queue", queueUntil: until }), "device", "lease"),
          done: (written) => ({ job: written, ended: false }),
        }
      return expire()
    }
    case "claimed":
      return {
        next: ended(job, "lost", now, { ending: "lost" }),
        done: (written) => ({ job: written, ended: true, ending: "lost" as const }),
      }
    case "running": {
      if (job.route !== "actions")
        return {
          next: ended(job, "lost", now, { ending: "lost" }),
          done: (written) => ({ job: written, ended: true, ending: "lost" as const }),
        }
      const read = overdue.read === "unread" ? undefined : overdue.read
      // EV-30: a Jira job cannot wait for the grace. Its run still publishes its draft pull request on GitHub.
      if (job.platform === "jira" && !read)
        return {
          next: ended(job, "expired", now, { outcome: "expired", ending: "jira-actions-running" }),
          done: (written) => ({ job: written, ended: true, ending: "jira-actions-running" as const }),
        }
      if ((overdue.lazy || overdue.read === "unread") && now < due + ACTIONS_CRON_GRACE_MS) return undefined
      return {
        next: ended(job, read ? "settled" : "failed", now, { outcome: read ?? "failed" }),
        done: (written) => ({ job: written, ended: true }),
      }
    }
    case "dispatched":
      return {
        next: ended(job, "failed", now, { ending: "not-started" }),
        done: (written) => ({ job: written, ended: true, ending: "not-started" as const }),
      }
    default:
      return undefined
  }
}

/**
 * Sweeps one job of an index. A job whose record is gone (it expired before any sweep, or was erased) leaves the
 * indexes named, and its body goes, so it neither comes up again nor holds a place under the live cap.
 */
async function sweepOne(
  ctx: JobsContext,
  jid: string,
  stop: boolean,
  indexes: readonly string[],
  sweep: Sweep,
): Promise<EndedJob | undefined> {
  let authorityEnded = false
  const observed = await readJob(ctx.store, jid)
  if (observed) {
    try { await jobGuards(ctx, observed) } catch (error) {
      if (!(error instanceof ApiError) || error.code !== "EVERYWHERE_AUTHORITY_CHANGED") throw error
      authorityEnded = true
    }
  }
  // EV-30: the cron reads how an overdue Actions run ended before the change, once; a failed read waits (`timeout`).
  // Only the cron has a reader, and it takes only due jobs (under `stop`, which reads nothing, it takes every job).
  const rid = observed?.state === "running" && observed.route === "actions" ? observed.rid : undefined
  const read =
    observed && rid && sweep.runEnd && !stop && !authorityEnded
      ? await sweep.runEnd(observed.sponsor, rid).catch((error) => {
          report("run-end", error, jid)
          return "unread" as const
        })
      : undefined
  const overdue: Overdue = { lazy: sweep.lazy && !authorityEnded, read }
  let gone = false
  const swept = await change<Swept | undefined>(
    authorityEnded ? { ...ctx, erasing: true } : ctx,
    jid,
    (job) => {
      const decision = timeout(job, ctx.now, stop, overdue)
      // A lost authorization may retire an already due job, never restart/requeue it or alter a live body's lifetime.
      if (authorityEnded && decision && "next" in decision && !TERMINAL_STATES.has(decision.next.state))
        return timeout(job, ctx.now, true, overdue) ?? { answer: undefined }
      return decision ?? { answer: undefined }
    },
    () => {
      gone = true
      return undefined
    },
  )
  if (gone) {
    for (const key of indexes) await ctx.store(["ZREM", key, jid])
    await deleteKeys(ctx.store, everywhereKeys.jobBody(jid))
    await ctx.store(["ZREM", everywhereKeys.jobsPosts(), jid])
    return undefined
  }
  if (!swept?.ended) return undefined
  // An Actions run the cron settled from @vector's record is audited with its outcome, as the settle hook audits it.
  await audit(ctx, swept.job, { event: "settle", code: swept.job.outcome ?? swept.job.state })
  return swept.ending ? { job: swept.job, ending: swept.ending } : { job: swept.job }
}

/**
 * Sweeps each job on its own: a job that fails (a record that does not decode, a change that kept losing) is logged
 * with its id and an error code and the rest go on, so one bad entry never stalls the sweep or an account's calls. A
 * record that does not decode keeps its place in the indexes: it may be a newer deployment's live job.
 */
async function sweepEach(
  ctx: JobsContext,
  jids: readonly string[],
  stop: boolean,
  indexes: readonly string[],
  sweep: Sweep,
): Promise<EndedJob[]> {
  const done: EndedJob[] = []
  for (const jid of jids) {
    try {
      const result = await sweepOne(ctx, jid, stop, indexes, sweep)
      if (result) done.push(result)
    } catch (error) {
      report("sweep", error, jid)
    }
  }
  return done
}

function members(value: unknown): string[] {
  if (value === null || value === undefined) return []
  if (!Array.isArray(value)) throw storeUnavailable()
  return value.filter((member): member is string => typeof member === "string" && JOB_ID_PATTERN.test(member))
}

/**
 * Ends or moves an account's due jobs: what every `pending`, `claim`, `decline`, `report` and `settle` call does
 * first, as the safety net beside the sweep cron (3.4). Answers the jobs that ended, for the adapters' fixed replies.
 * It reads no @vector record: an overdue Actions run is left to the cron for ACTIONS_CRON_GRACE_MS, then fails (EV-30);
 * one whose authority ended fails at its due time, as the cron fails it.
 */
export async function sweepAccount(
  ctx: JobsContext,
  account: string,
  options: { readonly stop?: boolean } = {},
): Promise<EndedJob[]> {
  const live = everywhereKeys.jobs(account)
  const jids = members(await ctx.store(["ZRANGE", live, 0, -1]))
  return sweepEach(ctx, jids, options.stop === true, [live, everywhereKeys.jobsDue()], { lazy: true })
}

/**
 * How many jobs one sweep takes when its caller names no `limit`, as the cron does. The owner guides' "Turning it off"
 * waits one more minute for every further batch of this size (packages/web/test/everywhere-docs.test.ts pins it).
 */
export const SWEEP_LIMIT = 200

/**
 * The sweep (VE-06's per-minute cron): every job whose next timeout has passed, oldest first, at most `limit`. Under
 * the `stop` switch every live job is taken, due or not. `runEnd` reads how an overdue Actions run ended (EV-30);
 * without it such a run fails at its due time.
 */
export async function sweepDue(
  ctx: JobsContext,
  options: { readonly limit?: number; readonly stop?: boolean; readonly runEnd?: ActionsRunEnd } = {},
): Promise<EndedJob[]> {
  const limit = options.limit ?? SWEEP_LIMIT
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000) throw new RangeError("Pick 1 to 1,000.")
  const max = options.stop ? "+inf" : ctx.now
  const due = everywhereKeys.jobsDue()
  const jids = members(await ctx.store(["ZRANGEBYSCORE", due, "-inf", max, "LIMIT", 0, limit]))
  return sweepEach(ctx, jids, options.stop === true, [due], { lazy: false, runEnd: options.runEnd })
}

// ---------------------------------------------------------------------------------------------------------------------
// Computers: when they were last seen and what they last said about themselves
// ---------------------------------------------------------------------------------------------------------------------

// The readiness vocabulary lives in packages/schema/src/everywhere.ts, which the desktop's jobs client shares
// (2026-11-16, EV-17).
export { READINESS_FIELDS, type Readiness } from "../../../packages/schema/src/everywhere.js"

type Seen = { readonly at: number; readonly device: string }

/** A JSON value that may be missing or damaged: either reads as undefined. For advisory records only. */
async function readSoft<T>(
  store: Store,
  key: string,
  decode: (value: unknown) => T | undefined,
): Promise<T | undefined> {
  const raw = await getValue(store, key)
  if (raw === undefined) return undefined
  try {
    return decode(JSON.parse(raw))
  } catch {
    return undefined
  }
}
type Ready = Readiness & { readonly account: string; readonly at: number }

function decodeSeen(value: unknown): Seen | undefined {
  return isObject(value) && isTime(value.at) && matches(DEVICE_ID_PATTERN)(value.device)
    ? { at: value.at as number, device: value.device as string }
    : undefined
}

function decodeReady(value: unknown): Ready | undefined {
  if (!isObject(value) || !matches(ACCOUNT_ID_PATTERN)(value.account) || !isTime(value.at)) return undefined
  for (const field of READINESS_FIELDS) if (typeof value[field] !== "boolean") return undefined
  return value as Ready
}

/** At most64 live readiness records per account; the index and value are inseparable under account authority. */
export const RECORD_SEEN_SCRIPT = luaKeyTypes(["string", "string", "zset"]) + [
  "if ARGV[4] ~= '' then",
  "redis.call('ZREMRANGEBYSCORE', KEYS[3], '-inf', ARGV[7])",
  "if not redis.call('ZSCORE', KEYS[3], ARGV[6]) and redis.call('ZCARD', KEYS[3]) >= 64 then return 0 end end",
  "redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])",
  "if ARGV[4] ~= '' then redis.call('SET', KEYS[2], ARGV[4], 'PX', ARGV[5])",
  "redis.call('ZADD', KEYS[3], ARGV[3], ARGV[6]) redis.call('PEXPIRE', KEYS[3], ARGV[5]) end return 1",
].join(" ")

/** Records the account's computer, and indexes every readiness record so deletion does not retain earlier devices. */
export async function recordSeen(
  ctx: Pick<JobsContext, "store" | "now" | "accountAuthority">,
  account: string,
  device: string,
  readiness?: Readiness,
): Promise<void> {
  if (!DEVICE_ID_PATTERN.test(device)) throw new RangeError("A device id.")
  const owner = account.toLowerCase()
  const ready: Ready | undefined = readiness ? { account: owner, at: ctx.now, ...pickReadiness(readiness) } : undefined
  const result = storeInteger(await authorizedScript(ctx.store, await accountGuards(ctx, owner), RECORD_SEEN_SCRIPT,
    [everywhereKeys.seen(owner), everywhereKeys.ready(owner, device), everywhereKeys.readyDevices(owner)],
    [JSON.stringify({ at: ctx.now, device }), KEEP_MS.seen, ctx.now, ready ? JSON.stringify(ready) : "", KEEP_MS.ready, device, ctx.now - KEEP_MS.ready]))
  if (result !== 1) throw storeUnavailable()
}

function pickReadiness(readiness: Readiness): Readiness {
  return {
    takesJobs: readiness.takesJobs,
    remote: readiness.remote,
    localMode: readiness.localMode,
    sandbox: readiness.sandbox,
    waitForComputer: readiness.waitForComputer,
    capsRoom: readiness.capsRoom,
    projects: readiness.projects,
  }
}

/** When the account's computers were last seen and the last one's readiness, for the router and `status`. */
export async function readComputer(
  store: Store,
  account: string,
): Promise<{ readonly lastSeen?: number; readonly readiness?: Readiness }> {
  const owner = account.toLowerCase()
  const seen = await readSoft(store, everywhereKeys.seen(owner), decodeSeen)
  if (!seen) return {}
  const ready = await readSoft(store, everywhereKeys.ready(owner, seen.device), decodeReady)
  return ready && ready.account === owner
    ? { lastSeen: seen.at, readiness: pickReadiness(ready) }
    : { lastSeen: seen.at }
}

/**
 * What `pending` does for the account's waiting jobs (3.4): when this computer can take jobs right now, each waiting
 * job is offered again and its signed offer answered over HTTPS, so the computer claims it like any offered job.
 */
export async function offerWaiting(ctx: JobsContext, account: string): Promise<{ offers: string[]; waiting: number }> {
  const jids = members(await ctx.store(["ZRANGE", everywhereKeys.jobs(account), 0, -1]))
  const offers: string[] = []
  let waiting = 0
  for (const jid of jids) {
    // Each job on its own: one that fails is logged and the computer still hears of the others.
    try {
      const job = await readJob(ctx.store, jid)
      if (!job || job.state !== "waiting" || !sponsored(job, account)) continue
      waiting++
      const offered = await offerJob(ctx, jid)
      if (offered.ok) offers.push(offered.offer.offer)
    } catch (error) {
      report("offer-waiting", error, jid)
    }
  }
  return { offers, waiting }
}

// ---------------------------------------------------------------------------------------------------------------------
// Erasing (E13): the jobs half of erase.ts
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Cancels every live job on an installation and erases their bodies and Actions links, then (EV-23) erases the sealed
 * summary of every job on it that ended in the last 30 days, found through `endedjobs:<installation>`. Such a record
 * stays for the sponsor's job list with its summary gone. A job that already ended has left the live index, so its
 * links are reached only by account erase and by their TTL, which ends with the body.
 */
export async function eraseInstallationJobs(ctx: JobsContext, installation: string): Promise<number> {
  ctx = { ...ctx, erasing: true }
  const key = everywhereKeys.installationJobs(installation)
  const endedKey = everywhereKeys.installationEnded(installation)
  let cancelled = 0
  for (const jid of members(await ctx.store(["ZRANGE", key, 0, -1]))) {
    try {
      const moved = await cancelJob(ctx, jid)
      if (moved.ok) cancelled++
    } catch (error) {
      if (!(error instanceof UndecodableJob)) throw error
      // A record this deployment cannot read is on this installation's live index, so it is this installation's job:
      // it goes, rather than stopping the erase for good.
      await deleteKeys(ctx.store, everywhereKeys.job(jid))
      await ctx.store(["ZREM", everywhereKeys.jobsDue(), jid])
    }
    // A job that is gone or already ended may still hold a body, and an Actions job may still hold links that its
    // end-of-job delete missed: erase them all the same.
    const job = await readJob(ctx.store, jid).catch(() => undefined)
    await deleteKeys(ctx.store, everywhereKeys.jobBody(jid), ...(job ? runLinks(job) : []))
  }
  // The jobs that ended (the ones just cancelled among them): each one's sealed summary goes.
  for (const jid of members(await ctx.store(["ZRANGE", endedKey, 0, -1]))) {
    let job: JobRecord | undefined
    try {
      job = await readJob(ctx.store, jid)
    } catch (error) {
      if (!(error instanceof UndecodableJob)) throw error
      // As above: a record this deployment cannot read on this installation's index is this installation's job.
      await deleteKeys(ctx.store, everywhereKeys.job(jid))
      await ctx.store(["ZREM", everywhereKeys.jobsDue(), jid])
      continue
    }
    if (job?.installation === installation && job.summaryEnc) await clearSummary(ctx, jid)
  }
  await deleteKeys(ctx.store, key, endedKey)
  return cancelled
}

/**
 * Erases everything the jobs module keeps for an account being deleted: its live jobs are cancelled, then every job
 * record and body of its last 30 days with its Actions links and its entry in its installation's ended set (EV-23),
 * its history and the readiness its last computer sent.
 */
export async function eraseAccountJobs(ctx: JobsContext, account: string): Promise<void> {
  ctx = { ...ctx, erasing: true }
  const owner = account.toLowerCase()
  for (const jid of members(await ctx.store(["ZRANGE", everywhereKeys.jobs(owner), 0, -1]))) {
    try {
      await cancelJob(ctx, jid)
    } catch (error) {
      // A record this deployment cannot read is deleted with the history below.
      if (!(error instanceof UndecodableJob)) throw error
    }
  }
  const history = everywhereKeys.jobHistory(owner)
  for (const jid of members(await ctx.store(["ZRANGE", history, 0, -1]))) {
    const job = await readJob(ctx.store, jid).catch(() => undefined)
    if (job && job.sponsor !== owner) continue
    // EV-23: the job's entry in its installation's ended set (the cancel above adds a live job's), which may be another
    // connector's installation. Removed before the record, which is the only place that names the installation.
    if (job) await ctx.store(["ZREM", everywhereKeys.installationEnded(job.installation), jid])
    await deleteKeys(
      ctx.store,
      everywhereKeys.job(jid),
      everywhereKeys.jobBody(jid),
      ...(job ? runLinks(job) : []),
      ...(job?.rid ? [everywhereKeys.runPr(job.rid)] : []),
    )
    await ctx.store(["ZREM", everywhereKeys.jobsDue(), jid])
    await ctx.store(["ZREM", everywhereKeys.jobsPosts(), jid])
    await ctx.store(["ZREM", everywhereKeys.jobsPrs(), jid])
  }
  const devices = membersOfDevices(await ctx.store(["ZRANGE", everywhereKeys.readyDevices(owner), 0, 63]))
  for (const device of devices) await deleteKeys(ctx.store, everywhereKeys.ready(owner, device))
  await deleteKeys(ctx.store, everywhereKeys.readyDevices(owner))
  const seen = await readSoft(ctx.store, everywhereKeys.seen(owner), decodeSeen)
  if (seen) await deleteKeys(ctx.store, everywhereKeys.ready(owner, seen.device))
  await deleteKeys(ctx.store, history, everywhereKeys.jobs(owner))
}

function membersOfDevices(value: unknown): string[] {
  if (!Array.isArray(value)) throw storeUnavailable()
  return value.filter((device): device is string => typeof device === "string" && DEVICE_ID_PATTERN.test(device))
}

/** The `JobEraser` erase.ts and the account routes take (VE-04), over a store and a clock. */
export function jobEraser(store: Store, now: () => number = Date.now): JobEraser {
  return {
    installation: async (installation, scopedStore = store) => {
      await eraseInstallationJobs({ store: scopedStore, keys: [], now: now(), erasing: true }, installation)
    },
    account: (account) => eraseAccountJobs({ store, keys: [], now: now(), erasing: true }, account),
  }
}
