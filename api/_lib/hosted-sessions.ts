import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { Option, Schema } from "effect"
import type { EntitlementSnapshot } from "../../packages/schema/src/codium-entitlements.js"
import { Hosted } from "../../packages/schema/src/hosted.js"
import { codiumKey } from "./codium-keys.js"
import { readSwitch } from "./codium-switches.js"
import { readSnapshot } from "./codium-snapshot.js"
import { accountDeleting, deletingRefusal, requireAccountOpen } from "./codium-tombstone.js"
import {
  hostedAccess,
  hostedBrowserAllowed,
  hostedCaps,
  hostedDownloadAccess,
  hostedOpen,
  hoursUsedShare,
  requireHostedDownload,
  requireHostedStart,
  unavailable,
  type HostedCaps,
} from "./hosted-entitlement.js"
import { chargeRetention, closeBlock, hostedAccount, hostedLedgerConfigured, openBlock } from "./hosted-ledger.js"
import {
  MAX_COMPUTERS,
  TIMEOUT_GRACE_MS,
  accountComputerPrefix,
  bootHostedComputer,
  computerName,
  destroyHostedComputer,
  hostedProvider,
  hostedProviderConfigured,
  setHostedRunToken,
  startHostedComputer,
  stopHostedComputer,
  type ProviderOptions,
} from "./hosted-provider.js"
import { BLOCK_MINUTES, HOLD_MINUTES, HOSTED_DISK_GB_MAX } from "./hosted-rates.js"
import {
  hostedRunSigningConfigured,
  hostedViewerConfigured,
  mintDownloadToken,
  mintHostedRunToken,
  mintViewerToken,
  readHostedRunToken,
  refuseBrowserShaped,
  viewerPublicKey,
  type HostedRunClaims,
} from "./hosted-tokens.js"
import { ApiError, type ApiRequest } from "./http.js"
import { readEntitlement } from "./model-plan-account.js"
import { stripeMode } from "./model-plan-stripe.js"
import { persistentStore } from "./persistent-store.js"
import { presignR2, r2Configured } from "./r2-presign.js"
import { requireUnrevokedAccount } from "./revocation.js"
import { runTokenRevoked } from "./codium-provisioners.js"

/*
 * The cloud computer's sessions (contract WP A53): one job on one computer Vector hosts, from the start checks to the
 * stop, with take-over, the live view's tokens, the daemon's heartbeat and the session's files. The reaper, the nightly
 * job, the drift check and the hosted provisioner (hosted-crons.ts) drive the same records.
 *
 * Money (M8). A session never runs on time nobody held: its first block of time is held before the computer starts
 * (WP A51's `openBlock`), the reaper holds each next block before the current one ends, and when one cannot be held the
 * session wraps up and stops by the end of the last hold (`stopBy`). The computer is told to stop before its block is
 * closed, so every minute it ran is charged; a block nothing closed is charged its whole hold when it lapses.
 *
 * Trust (S1, S7). Every limit comes from the entitlement snapshot and the owner's switches, never from what a client
 * sends. The computer holds no long-lived credential: its run token is added by the provider's proxy for the run-API
 * host only and lives about as long as the block it was minted with; the live view's tokens last five minutes and are
 * single use; a request carrying a run token is refused when it looks like a browser's (`Origin`, `Sec-Fetch-*`,
 * cookies), so no web page the computer's browser opens can borrow it.
 *
 * Download-only sessions (H1a). An account whose plan ended (or no longer includes a cloud computer) may start
 * download-only sessions, one at a time on each computer whose disk is still kept for download (`hosted:disk-due`,
 * §4.4): `mode: "download"`. Each gets no job, browser, live view, take-over or recording; its heartbeat answers ask
 * only to pack and upload the disk; it lasts one block, held like any block from the plan's final period; its run
 * token is refused at chat and /models (S3). The first upload confirmed for a computer charges that disk's retention to
 * the final period, once per kept window (`chargeDownloadRetention`, PR3), so a download that delivers nothing charges
 * none, and Vector pays at most one archive's worth of each computer's uploads.
 *
 * Image floor (H2a). Each computer keeps the image generation its daemon last reported in a signed heartbeat, for as
 * long as the provider keeps its disk after that beat. With `VECTOR_HOSTED_MIN_GENERATION` set, a job start passes over
 * an included computer that reported a lower generation and is refused, before any lease, hold or provider call, when
 * every included computer did (409 `HOSTED_REBUILD_REQUIRED`). A computer that never reported one, or whose report
 * lapsed, is allowed. Download-only starts, running sessions and their renewals are never checked. Only deleting the
 * computer's disk rebuilds it (`eraseHostedComputer`).
 *
 * Store keys (all under the Codium prefix; §4.6 names `hosted:running:<id>`, `hosted:jobs:due` and
 * `hosted:minutes:<id>:<epoch>`, the rest are this package's):
 * - `hosted:session:<sid>`       the session record (JSON, compare-and-set), kept 35 days after it ends;
 * - `hosted:sessions:<account>`  ZSET of the account's sessions by start time;
 * - `hosted:live`                ZSET of sessions whose computer may be running (the reaper's list);
 * - `hosted:lease:<account>`     HASH computer number → `<sid>:<until>`: computers at once, by lease;
 * - `hosted:job:<sid>`           the job prompt, until the computer's daemon collects it;
 * - `hosted:beat:<sid>`          the daemon's last report; `hosted:model:<sid>` the session's last model request;
 * - `hosted:hostd:<sid>`         the daemon's own key, registered by its first heartbeat (signed heartbeats only);
 * - `hosted:archives:<account>`  SET of sessions an upload link for packed files was signed for (account deletion);
 * - `hosted:handoff-alert:<sid>` a hand-over alert went out in the last 10 minutes (WP A56's phone alert);
 * - `hosted:viewer:<jti>`        viewer tokens issued (5 minutes);
 * - `hosted:computers:<account>` SET of computer numbers the account has had; `hosted:names` HASH name → account;
 * - `hosted:generation:<account>` HASH computer number → `<generation>:<until>`, the image generation its daemon last
 *   reported (signed beats only, H2a) and when that lapses with the disk (the beat plus the session's `diskDays`),
 *   deleted with the computer, read only for numbers `hosted:computers:<account>` still holds and dropped when a start
 *   adds the number to it again;
 * - `hosted:suspend:<account>`, `hosted:suspended`  fair-use or owner holds on the account's cloud computer;
 * - `hosted:egress:<account>:<day>`, `hosted:pages:<account>:<hour>`  fair-use counters;
 * - `hosted:download-egress:<account>:<n>`  bytes download-only sessions uploaded from computer n that the nightly
 *   egress charge has not set against its reading yet (H1a: Vector pays that upload, up to `ARCHIVE_MAX_BYTES` per
 *   computer and kept window);
 * - `hosted:download-uploaded:<account>:<n>`  every byte download-only sessions uploaded from computer n, kept until
 *   its disk's deletion date (the bound on what Vector pays); both deleted with the computer (`eraseHostedComputer`)
 *   and, for every number an account could have, with its disks and on account deletion (hosted-crons.ts);
 * - `hosted:recent`              ZSET of accounts by their last session activity (the drift check's list).
 */

const DAY_MS = 86_400_000
const ACCOUNT = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
/** A session record is kept this long after it ends (drift checks, the true-up and the download link). */
export const SESSION_KEEP_MS = 35 * DAY_MS
/** A computer's lease outlives its block's stopBy by this much, so the reconciler sees it first. */
const LEASE_SLACK_MS = 2 * 60_000
/** A run token outlives the block it was minted with by this much. */
const TOKEN_SLACK_MS = 10 * 60_000
/** The reaper refreshes a run token once it has less than this left. */
export const TOKEN_REFRESH_MS = 8 * 60_000
/** A session stuck in `starting` this long is ended. */
export const START_STALE_MS = 10 * 60_000
/** A computer the provider cannot stop is given up on this long past its stopBy (its block lapsed and was charged). */
export const STOP_GIVE_UP_MS = 30 * 60_000
/** S3's largest single upload, which R2 shares: the packed files must fit one PUT. */
const ARCHIVE_MAX_BYTES = 5 * 1024 ** 3
/** Why files the computer could not pack (O2) are not offered: they pack to more than `ARCHIVE_MAX_BYTES`. */
const TOO_LARGE_MESSAGE = "This computer's files are over 5 GB, too large to pack for download."
/**
 * A download-only start needs this long before the disk's deletion date (H1a): its one block, and an hour for the
 * person to fetch the files before the disk and its packed copy are deleted.
 */
const DOWNLOAD_START_MARGIN_MS = BLOCK_MINUTES * 60_000 + Hosted.DOWNLOAD_LINK_MS / 24
/** The highest image generation a heartbeat may report, and the highest floor (H2a). */
const GENERATION_MAX = 1_000_000

export type SessionOptions = ProviderOptions & { fetcher?: typeof fetch; clock?: () => number }

// ── Store keys ─────────────────────────────────────────────────────────────────────────────────────────────────────

export const hostedSessionKey = (id: string) => codiumKey("hosted", "session", id)
export const hostedSessionsKey = (account: string) => codiumKey("hosted", "sessions", account)
export const hostedLiveKey = () => codiumKey("hosted", "live")
export const hostedLeaseKey = (account: string) => codiumKey("hosted", "lease", account)
export const hostedJobKey = (id: string) => codiumKey("hosted", "job", id)
export const hostedBeatKey = (id: string) => codiumKey("hosted", "beat", id)
export const hostedHostdKey = (id: string) => codiumKey("hosted", "hostd", id)
export const hostedArchivesKey = (account: string) => codiumKey("hosted", "archives", account)
export const hostedHandoffAlertKey = (id: string) => codiumKey("hosted", "handoff-alert", id)
export const hostedModelKey = (id: string) => codiumKey("hosted", "model", id)
export const hostedViewerKey = (jti: string) => codiumKey("hosted", "viewer", jti)
export const hostedComputersKey = (account: string) => codiumKey("hosted", "computers", account)
export const hostedGenerationKey = (account: string) => codiumKey("hosted", "generation", account)
export const hostedNamesKey = () => codiumKey("hosted", "names")
/** The nightly job's last provider readings per computer (HASH name → JSON); deleted with the computer. */
export const hostedUsageKey = () => codiumKey("hosted", "usage")
export const hostedSuspendKey = (account: string) => codiumKey("hosted", "suspend", account)
export const hostedSuspendedKey = () => codiumKey("hosted", "suspended")
export const hostedEgressKey = (account: string, day: string) => codiumKey("hosted", "egress", account, day)
export const hostedPagesKey = (account: string, hour: string) => codiumKey("hosted", "pages", account, hour)
export const hostedRecentKey = () => codiumKey("hosted", "recent")
export const hostedDownloadEgressKey = (account: string, computer: number) =>
  codiumKey("hosted", "download-egress", account, computer)
export const hostedDownloadUploadedKey = (account: string, computer: number) =>
  codiumKey("hosted", "download-uploaded", account, computer)

// ── Records ────────────────────────────────────────────────────────────────────────────────────────────────────────

const Takeover = Schema.Struct({ since: Schema.Number, until: Schema.Number })
const Download = Schema.Struct({
  requestedAt: Schema.Number,
  readyAt: Schema.optional(Schema.Number),
  bytes: Schema.optional(Schema.Number),
  /**
   * When the packed files were deleted with the disk: by the nightly deletion pass (§4.4) or with the computer
   * (`eraseHostedComputer`). No link is given or followed after it.
   */
  erasedAt: Schema.optional(Schema.Number),
  /**
   * The computer reported that the files pack to more than one upload takes (`packFailed`, O2): they are never ready in
   * this session, nothing more is asked of it, and a download-only session ends at the reaper's next pass.
   */
  failed: Schema.optional(Schema.Literal("too-large")),
})
const SessionRecord = Schema.Struct({
  v: Schema.Literal(1),
  id: Schema.String,
  account: Schema.String,
  computer: Schema.Int,
  size: Schema.Literals(Hosted.SIZES),
  source: Schema.Literals(Hosted.SESSION_SOURCES),
  /** What the session is for (H1a); absent means a job. */
  mode: Schema.optional(Schema.Literals(Hosted.SESSION_MODES)),
  title: Schema.optional(Schema.String),
  state: Schema.Literals(Hosted.SESSION_STATES),
  /** Why the session wraps up or ended. */
  reason: Schema.optional(Schema.Literals(Hosted.END_REASONS)),
  createdAt: Schema.Number,
  /** When the job must be done: the first block's start plus the job's minutes. */
  deadline: Schema.Number,
  /** Whether the computer's browser may be used (§4.2). */
  browser: Schema.Boolean,
  /** The period it started in (the drift check). */
  periodStart: Schema.Number,
  /** The current block: its number, start, when its minutes are up and the latest it may run on its hold. */
  block: Schema.Int,
  blockStartedAt: Schema.Number,
  endsAt: Schema.Number,
  stopBy: Schema.Number,
  /** When the first block started, i.e. when the session's time began. */
  startedAt: Schema.optional(Schema.Number),
  runningAt: Schema.optional(Schema.Number),
  viewerUrl: Schema.optional(Schema.String),
  /** When the computer's current run token expires. */
  tokenUntil: Schema.optional(Schema.Number),
  takeover: Schema.optional(Takeover),
  /** How many take-overs the session had (each restarts the recorder, which skips a segment number: WP A55). */
  takeovers: Schema.optional(Schema.Int),
  releasedAt: Schema.optional(Schema.Number),
  wrapBy: Schema.optional(Schema.Number),
  stoppedAt: Schema.optional(Schema.Number),
  endedAt: Schema.optional(Schema.Number),
  download: Schema.optional(Download),
  /**
   * How many days the provider keeps the computer's disk after this session stops (the start's `diskDays`). The image
   * generation's record lives that long from each beat (H2a); absent on a record from before H2a.
   */
  diskDays: Schema.optional(Schema.Int),
})
export type SessionRecord = typeof SessionRecord.Type

const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(SessionRecord))

/**
 * SAVE. Compare-and-set of one record: writes ARGV[2] (lifetime ARGV[3] ms) only while the key still holds ARGV[1]
 * ('' for a key that does not exist yet). 1 when written, 0 when the record moved on.
 */
const SAVE = `local current = redis.call('GET', KEYS[1]) if not current then current = '' end if current ~= ARGV[1] then return 0 end redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3]) return 1`

/**
 * CLAIM. Computers at once, by lease: the session ARGV[1] takes the lowest of computers ARGV[6]..ARGV[2] (ARGV[6] is 1
 * when absent; a download-only start names its one computer, H1a) whose lease is free or lapsed (until ≤ ARGV[4]),
 * holding it until ARGV[3]; a session that already holds one keeps it. The hash lives at least ARGV[5] ms. Answers the
 * computer, or 0 when every one is leased.
 */
const CLAIM = `local now = tonumber(ARGV[4]) local free = nil
for n = tonumber(ARGV[6] or '1'), tonumber(ARGV[2]) do
  local v = redis.call('HGET', KEYS[1], tostring(n))
  if v then
    local s, u = string.match(v, '^([^:]+):(%d+)$')
    if s == ARGV[1] then redis.call('HSET', KEYS[1], tostring(n), ARGV[1] .. ':' .. ARGV[3]) return n end
    if (not s or tonumber(u) <= now) and not free then free = n end
  elseif not free then free = n end
end
if not free then return 0 end
redis.call('HSET', KEYS[1], tostring(free), ARGV[1] .. ':' .. ARGV[3])
local ttl = redis.call('PTTL', KEYS[1]) if ttl < tonumber(ARGV[5]) then redis.call('PEXPIRE', KEYS[1], ARGV[5]) end
return free`

/**
 * LEASE. Renews (ARGV[3] = until, the hash living at least ARGV[4] ms) or releases (ARGV[3] = '') computer ARGV[1]'s
 * lease, only while session ARGV[2] holds it. 1 when done, 0 when another session holds it or none.
 */
const LEASE = `local v = redis.call('HGET', KEYS[1], ARGV[1]) if not v or string.sub(v, 1, string.len(ARGV[2]) + 1) ~= ARGV[2] .. ':' then return 0 end
if ARGV[3] == '' then redis.call('HDEL', KEYS[1], ARGV[1]) return 1 end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2] .. ':' .. ARGV[3])
local ttl = redis.call('PTTL', KEYS[1]) if ttl < tonumber(ARGV[4]) then redis.call('PEXPIRE', KEYS[1], ARGV[4]) end
return 1`

export const HOSTED_SESSION_SCRIPTS = Object.freeze({ SAVE, CLAIM, LEASE })

function store(command: readonly (string | number)[], fetcher: typeof fetch) {
  return persistentStore(command, fetcher)
}

/** A session's record, or undefined when there is none (or it cannot be read as one). */
export async function readSessionRecord(id: string, fetcher: typeof fetch = fetch) {
  if (!Hosted.SESSION_ID.test(id)) return undefined
  const raw = await store(["GET", hostedSessionKey(id)], fetcher)
  if (typeof raw !== "string") return undefined
  return Option.getOrUndefined(decodeRecord(raw))
}

function recordKeepMs(record: SessionRecord, now: number) {
  const end = record.endedAt ?? Math.max(record.deadline + TIMEOUT_GRACE_MS, now)
  return Math.max(60_000, end + SESSION_KEEP_MS - now)
}

/**
 * Changes a record with compare-and-set: `change` gets the current record and answers the next one, or undefined to
 * leave it. Retried when another writer moved it in between. Answers the record as stored.
 */
export async function updateSessionRecord(
  id: string,
  change: (record: SessionRecord) => SessionRecord | undefined,
  options: { fetcher?: typeof fetch; clock?: () => number } = {},
) {
  const fetcher = options.fetcher ?? fetch
  const clock = options.clock ?? Date.now
  for (let attempt = 0; attempt < 8; attempt++) {
    const raw = await store(["GET", hostedSessionKey(id)], fetcher)
    if (typeof raw !== "string") throw notFound()
    const current = Option.getOrUndefined(decodeRecord(raw))
    if (!current) throw unavailable()
    const next = change(current)
    if (!next) return current
    const saved = await store(
      ["EVAL", SAVE, 1, hostedSessionKey(id), raw, JSON.stringify(next), recordKeepMs(next, clock())],
      fetcher,
    )
    if (Number(saved) === 1) return next
  }
  throw unavailable()
}

async function createRecord(record: SessionRecord, fetcher: typeof fetch, now: number) {
  const saved = await store(
    ["EVAL", SAVE, 1, hostedSessionKey(record.id), "", JSON.stringify(record), recordKeepMs(record, now)],
    fetcher,
  )
  if (Number(saved) !== 1) throw unavailable()
}

/** A session as its owner sees it: states, times and counts (P1). */
export function sessionView(record: SessionRecord): Hosted.SessionView {
  return {
    id: record.id,
    state: record.state,
    ...(record.reason ? { reason: record.reason } : {}),
    computer: record.computer,
    size: record.size,
    source: record.source,
    ...(record.title ? { title: record.title } : {}),
    createdAt: record.createdAt,
    deadline: record.deadline,
    ...(record.runningAt !== undefined ? { runningAt: record.runningAt } : {}),
    ...(record.endedAt !== undefined ? { endedAt: record.endedAt } : {}),
    ...(record.wrapBy !== undefined && record.state === "wrapping" ? { wrapBy: record.wrapBy } : {}),
    ...(record.takeover && record.state === "takeover" ? { takeover: record.takeover } : {}),
    ...(record.download
      ? {
          download: {
            requestedAt: record.download.requestedAt,
            ...(record.download.readyAt !== undefined ? { readyAt: record.download.readyAt } : {}),
            ...(record.download.failed ? { failed: record.download.failed } : {}),
          },
        }
      : {}),
    ...(record.mode === "download" ? { mode: "download" as const } : {}),
  }
}

// ── Configuration ──────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Why cloud computer sessions cannot run here, as setting names only: the provider (WP A52), the ledger (WP A51) and
 * the two signing keys. Empty when they can. `computer`'s readiness in the perk listing is this list being empty.
 */
export function hostedSessionProblems(options: Pick<SessionOptions, "provider"> = {}) {
  const problems: string[] = []
  if (options.provider === undefined ? !hostedProviderConfigured() : !options.provider.configured())
    problems.push("the provider (VECTOR_HOSTED_PROVIDER and its settings)")
  if (!hostedLedgerConfigured()) problems.push("the ledger (SUPABASE_*, VECTOR_HOSTED_ACCOUNT_SALT)")
  if (!hostedRunSigningConfigured()) problems.push("VECTOR_HOSTED_RUN_SIGNING_KEY")
  if (!hostedViewerConfigured()) problems.push("VECTOR_HOSTED_VIEWER_SIGNING_KEY")
  return problems
}

export function hostedSessionsConfigured(options: Pick<SessionOptions, "provider"> = {}) {
  return hostedSessionProblems(options).length === 0
}

/**
 * The image floor (H2a, `VECTOR_HOSTED_MIN_GENERATION`): the oldest image generation a computer may have reported for a
 * job to start on it. Blank, unset or 0 is no floor. Anything but a whole number up to `GENERATION_MAX` is "invalid",
 * which stops job starts (503) and never asks anyone to rebuild. Downloads never read it, so it is not one of
 * `hostedSessionProblems`.
 */
function hostedMinGeneration() {
  const configured = process.env.VECTOR_HOSTED_MIN_GENERATION?.trim()
  if (!configured) return undefined
  const value = Number(configured)
  if (!/^\d+$/.test(configured) || value > GENERATION_MAX) return "invalid" as const
  return value === 0 ? undefined : value
}

/**
 * The computers among `known` (numbers the account still has, `knownComputers`) whose daemon last reported an image
 * generation below `floor`. Each entry is `<generation>:<until>`; one past its `until` (its disk may have lapsed at the
 * provider, R12) reads as never reported, and so does an entry for a number the account no longer has (its disk was
 * deleted), whatever is left in the hash.
 */
async function computersBelow(account: string, known: number[], floor: number, now: number, fetcher: typeof fetch) {
  const flat = await store(["HGETALL", hostedGenerationKey(account)], fetcher)
  const pairs = Array.isArray(flat) ? flat : []
  const reported = new Map(
    pairs.flatMap((field, index) => (index % 2 === 0 ? [[Number(field), String(pairs[index + 1])] as const] : [])),
  )
  return new Set(
    known.filter((computer) => {
      const entry = /^(\d+):(\d+)$/.exec(reported.get(computer) ?? "")
      return entry !== null && Number(entry[2]) > now && Number(entry[1]) > 0 && Number(entry[1]) < floor
    }),
  )
}

// ── Suspensions ────────────────────────────────────────────────────────────────────────────────────────────────────

export type Suspension = { reason: "abuse" | "owner"; detail?: string; at: number }

/** The hold on `account`'s cloud computer (a fair-use limit or the owner), or undefined. */
export async function readSuspension(account: string, fetcher: typeof fetch = fetch): Promise<Suspension | undefined> {
  const raw = await store(["GET", hostedSuspendKey(account)], fetcher)
  if (raw === null || raw === undefined) return undefined
  try {
    const value = JSON.parse(String(raw)) as Suspension
    if ((value.reason === "abuse" || value.reason === "owner") && Number.isFinite(value.at)) return value
  } catch {}
  // An unreadable hold still holds (fail closed).
  return { reason: "owner", at: 0 }
}

/** Puts a hold on `account`'s cloud computer; the reaper stops its sessions on its next pass. */
export async function suspendHostedAccount(
  account: string,
  input: { reason: Suspension["reason"]; detail?: string; at: number },
  fetcher: typeof fetch = fetch,
) {
  if (!ACCOUNT.test(account)) throw request()
  const value: Suspension = {
    reason: input.reason,
    ...(input.detail ? { detail: input.detail.slice(0, 200) } : {}),
    at: input.at,
  }
  await store(["SET", hostedSuspendKey(account), JSON.stringify(value)], fetcher)
  await store(["ZADD", hostedSuspendedKey(), input.at, account], fetcher)
  return value
}

/** Lifts the hold on `account`'s cloud computer. */
export async function releaseHostedSuspension(account: string, fetcher: typeof fetch = fetch) {
  if (!ACCOUNT.test(account)) throw request()
  await store(["DEL", hostedSuspendKey(account)], fetcher)
  await store(["ZREM", hostedSuspendedKey(), account], fetcher)
}

/** The accounts on hold, newest first (owner page). */
export async function listSuspensions(fetcher: typeof fetch = fetch) {
  const accounts = await store(["ZREVRANGE", hostedSuspendedKey(), 0, 199], fetcher)
  const found: (Suspension & { account: string })[] = []
  for (const account of Array.isArray(accounts) ? accounts : []) {
    if (typeof account !== "string") continue
    const suspension = await readSuspension(account, fetcher)
    if (suspension) found.push({ account, ...suspension })
  }
  return found
}

function suspendedError(suspension: Suspension) {
  return new ApiError(403, "HOSTED_FROZEN", "The cloud computer is on hold for this account. Contact Vector support.", {
    detail: { reason: suspension.reason === "abuse" ? "fair-use" : "owner" },
  })
}

// ── Leases ─────────────────────────────────────────────────────────────────────────────────────────────────────────

async function claimComputer(
  account: string,
  session: string,
  computers: number,
  until: number,
  now: number,
  fetcher: typeof fetch,
  first = 1,
) {
  const claimed = await store(
    ["EVAL", CLAIM, 1, hostedLeaseKey(account), session, computers, until, now, until - now + DAY_MS, first],
    fetcher,
  )
  const computer = Number(claimed)
  if (!Number.isSafeInteger(computer) || computer < 0 || computer > MAX_COMPUTERS) throw unavailable()
  return computer
}

async function renewLease(record: SessionRecord, until: number, now: number, fetcher: typeof fetch) {
  await store(
    ["EVAL", LEASE, 1, hostedLeaseKey(record.account), record.computer, record.id, until, until - now + DAY_MS],
    fetcher,
  )
}

async function releaseLease(record: Pick<SessionRecord, "account" | "computer" | "id">, fetcher: typeof fetch) {
  await store(["EVAL", LEASE, 1, hostedLeaseKey(record.account), record.computer, record.id, "", 0], fetcher)
}

/** Computer number → the session leasing it now, for `account`. */
export async function readLeases(account: string, fetcher: typeof fetch, now: number) {
  const flat = await store(["HGETALL", hostedLeaseKey(account)], fetcher)
  const leases = new Map<number, string>()
  if (!Array.isArray(flat)) return leases
  for (let index = 0; index + 1 < flat.length; index += 2) {
    const match = /^([^:]+):(\d+)$/.exec(String(flat[index + 1]))
    const computer = Number(flat[index])
    if (match && Number(match[2]) > now && Number.isSafeInteger(computer)) leases.set(computer, match[1]!)
  }
  return leases
}

// ── Starting ───────────────────────────────────────────────────────────────────────────────────────────────────────

export type StartInput = {
  size: Hosted.Size
  jobMinutes: number
  prompt: string
  title?: string
  source: Hosted.SessionSource
}

/**
 * The body of a start: `{size, jobMinutes, prompt, title?}`. The source is the caller's, never the body's. Anything
 * else in the body is ignored, in particular any count, plan or hour: those come from the snapshot (S1).
 */
export function parseStart(input: unknown, source: Hosted.SessionSource): StartInput {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw request()
  const body = input as Record<string, unknown>
  if (typeof body.prompt !== "string") throw request("Say what the computer should do.")
  const prompt = body.prompt.trim()
  if (!prompt || prompt.length > Hosted.PROMPT_MAX || prompt.includes("\u0000"))
    throw request("Say what the computer should do, in at most 32,000 characters.")
  let title: string | undefined
  if (body.title !== undefined && body.title !== null) {
    if (typeof body.title !== "string") throw request()
    title = body.title.trim().replace(/\s+/g, " ")
    if (!title || title.length > Hosted.TITLE_MAX || /[\u0000-\u001f\u007f]/.test(title)) throw request()
  }
  return {
    size: body.size as Hosted.Size,
    jobMinutes: body.jobMinutes as number,
    prompt,
    ...(title ? { title } : {}),
    source,
  }
}

/** A new session id: `hs_` and 26 base32 letters (130 random bits). */
export function newSessionId() {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567"
  const bytes = randomBytes(26)
  let id = "hs_"
  for (const byte of bytes) id += alphabet[byte & 31]
  return id
}

function tokenExpiry(stopBy: number, deadline: number) {
  return Math.min(stopBy + TOKEN_SLACK_MS, deadline + TIMEOUT_GRACE_MS)
}

function diskDays(caps: HostedCaps) {
  return Math.max(1, Math.min(90, caps.diskDays))
}

/**
 * Starts a cloud computer session for `account` (§WP A53's start checks, in order): the owner's switch, the provider
 * and the rest of the hosted configuration, the plan from the snapshot (state, size, job length, hours: WP A51's
 * `requireHostedStart`), a hold on the account, the image floor (H2a: refused when every included computer reported
 * an image below it), computers at once by lease (passing over a computer below the floor), the first block's hold,
 * creating or resuming the computer with its run token, and the boot step. Anything that fails after the hold gives it
 * back (or charges only what the computer ran). Answers the session.
 */
export async function startHostedSession(
  account: string,
  input: StartInput,
  options: SessionOptions = {},
): Promise<Hosted.SessionView> {
  const fetcher = options.fetcher ?? fetch
  const clock = options.clock ?? Date.now
  if (hostedSessionProblems(options).length) throw unavailable()
  const suspension = await readSuspension(account, fetcher)
  if (suspension) throw suspendedError(suspension)
  const start = await requireHostedStart(account, { size: input.size, jobMinutes: input.jobMinutes }, { fetcher, clock })
  const floor = hostedMinGeneration()
  if (floor === "invalid") throw unavailable()
  const below =
    floor === undefined
      ? new Set<number>()
      : await computersBelow(account, await knownComputers(account, fetcher), floor, clock(), fetcher)
  const included = Array.from({ length: start.caps.computers }, (_, index) => index + 1)
  const stale = included.filter((computer) => below.has(computer))
  if (stale.length > 0 && stale.length === included.length) throw rebuildRequired(stale)
  const now = clock()
  const id = newSessionId()
  const until = now + HOLD_MINUTES * 60_000 + LEASE_SLACK_MS
  // A computer below the floor is passed over: its lease goes back at once and the next free one is claimed (H2a).
  // Each claim starts above the last, so there are at most MAX_COMPUTERS of them.
  const claim = async (first: number): Promise<number> => {
    const claimed = await claimComputer(account, id, start.caps.computers, until, now, fetcher, first)
    if (!below.has(claimed)) return claimed
    await releaseLease({ account, computer: claimed, id }, fetcher).catch(() => undefined)
    return claim(claimed + 1)
  }
  const computer = await claim(1)
  if (computer === 0 && stale.length > 0)
    throw new ApiError(429, "HOSTED_BUSY", "Every cloud computer your plan includes is running or needs to be rebuilt.")
  if (computer === 0)
    throw new ApiError(429, "HOSTED_BUSY", "All the cloud computers your plan includes are running. Stop one first.")
  const record: SessionRecord = {
    v: 1,
    id,
    account,
    computer,
    size: start.size,
    source: input.source,
    ...(input.title ? { title: input.title } : {}),
    state: "starting",
    createdAt: now,
    deadline: now + start.jobMinutes * 60_000,
    browser: start.browser,
    periodStart: start.snapshot.periodStart,
    block: 0,
    blockStartedAt: now,
    endsAt: now,
    stopBy: now,
    diskDays: diskDays(start.caps),
  }
  try {
    await createRecord(record, fetcher, now)
    await store(["ZADD", hostedSessionsKey(account), now, id], fetcher)
    await store(["ZADD", hostedLiveKey(), now, id], fetcher)
    await store(["ZADD", hostedRecentKey(), now, account], fetcher)
    // A number the account does not have now is a computer made anew: a generation left for it is not this one's (H2a).
    if (Number(await store(["SADD", hostedComputersKey(account), computer], fetcher)) > 0)
      await store(["HDEL", hostedGenerationKey(account), computer], fetcher)
    await store(["HSET", hostedNamesKey(), computerName(account, computer), account], fetcher)
    await store(
      ["SET", hostedJobKey(id), JSON.stringify({ prompt: input.prompt, ...(input.title ? { title: input.title } : {}) }), "PX", start.jobMinutes * 60_000 + DAY_MS],
      fetcher,
    )
  } catch (error) {
    await abandonSession(record, fetcher, clock).catch(() => undefined)
    throw error
  }
  return launchSession(record, { jobMinutes: start.jobMinutes, diskDays: diskDays(start.caps) }, options)
}

/**
 * The second half of a start, for both kinds of session: the first block's hold (`openBlock`), the record's times, the
 * computer's lease, its run token, creating or resuming the computer and the boot step. A download-only start (H1a)
 * holds its block from the plan's final period (or the current one) and charges nothing else: the kept disk's
 * retention waits for the session's upload to be confirmed (`chargeDownloadRetention`, PR3). Anything that fails after
 * the hold gives it back (or charges only what the computer ran).
 */
async function launchSession(
  record: SessionRecord,
  launch: {
    jobMinutes: number
    diskDays: number
    download?: true
  },
  options: SessionOptions,
): Promise<Hosted.SessionView> {
  const fetcher = options.fetcher ?? fetch
  const clock = options.clock ?? Date.now
  const account = record.account
  const id = record.id
  let block: Awaited<ReturnType<typeof openBlock>>
  try {
    block = await openBlock(
      account,
      { session: id, size: record.size, ...(launch.download ? { download: true as const } : {}) },
      { fetcher, clock },
    )
  } catch (error) {
    await abandonSession(record, fetcher, clock).catch(() => undefined)
    if (launch.download && error instanceof ApiError && error.code === "MODEL_PLAN_EXHAUSTED")
      throw new ApiError(
        402,
        "MODEL_PLAN_EXHAUSTED",
        "Your Vector Codium plan cannot cover getting this computer's files ready.",
      )
    throw error
  }
  const deadline = block.startedAt + launch.jobMinutes * 60_000
  const tokenUntil = tokenExpiry(block.stopBy, deadline)
  let current: SessionRecord
  try {
    current = await updateSessionRecord(
      id,
      (value) => ({
        ...value,
        deadline,
        block: block.block,
        blockStartedAt: block.startedAt,
        startedAt: block.startedAt,
        endsAt: block.endsAt,
        stopBy: block.stopBy,
        tokenUntil,
      }),
      { fetcher, clock },
    )
  } catch (error) {
    // Nothing was asked of the provider yet: the block closes at its own start, so nothing is charged (P8 review).
    await failSession({ ...record, block: block.block }, block.startedAt, options).catch(() => undefined)
    throw error
  }
  await renewLease(current, block.stopBy + LEASE_SLACK_MS, clock(), fetcher).catch(() => undefined)
  let started: Awaited<ReturnType<typeof startHostedComputer>>
  try {
    const runToken = mintHostedRunToken({ account, session: id, source: record.source, iat: clock(), exp: tokenUntil })
    started = await startHostedComputer(
      account,
      { computer: record.computer, session: id, size: record.size, deadline, runToken, diskDays: launch.diskDays },
      options,
    )
  } catch (error) {
    // Whether a computer started is not known from the error (a timeout may hide one that did): failSession asks the
    // provider to stop it and charges up to that stop when one was running, nothing when none was (M8).
    const ran = await failSession(current, block.startedAt, options).catch(() => "unknown" as const)
    markStartFailure(error, ran === "ran" ? "ran" : "start")
    throw error
  }
  try {
    await bootHostedComputer(account, { computer: record.computer, session: id, runHost: started.runHost }, options)
  } catch (error) {
    // The computer ran: it is stopped and its minutes are charged, as every minute a computer runs is (M8).
    await endHostedSession(current, "failed", options).catch(() => undefined)
    markStartFailure(error, "ran")
    throw error
  }
  current = await updateSessionRecord(
    id,
    (value) =>
      value.state === "starting"
        ? { ...value, state: "running", runningAt: clock(), viewerUrl: started.viewerUrl }
        : undefined,
    { fetcher, clock },
  )
  return sessionView(current)
}

export type DownloadInput = { computer: number; source: Hosted.SessionSource }

/**
 * The body of a download-only start (H1a): `{mode: "download", computer}`, nothing else. The source is the caller's.
 * What the start may do comes from the snapshot and the computer's kept disk, never from the body (S1).
 */
export function parseDownloadStart(input: unknown, source: Hosted.SessionSource): DownloadInput {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw request()
  const body = input as Record<string, unknown>
  if (body.mode !== "download" || Object.keys(body).some((key) => key !== "mode" && key !== "computer"))
    throw request("A download names only the computer.")
  const computer = body.computer
  if (typeof computer !== "number" || !Number.isSafeInteger(computer) || computer < 1 || computer > MAX_COMPUTERS)
    throw request("Choose one of your computers.")
  return { computer, source }
}

/**
 * A download-only start (H1a; §4.4: an ended plan's disks are kept 14 days for download, then deleted), in order: the
 * hosted configuration and the media bucket, the account not being deleted, no hold on its cloud computer, the owner's
 * switch and gate, the plan's answer for a download (`requireHostedDownload`: an ended plan whose final period was
 * kept, or a live plan without a computer), the disk still inside its kept date with a block and an hour to spare, the
 * computer one the account has, and its lease. The session then starts as any other (`launchSession`) with one block
 * held from that period, no job, no browser and its files already asked for, so the computer's first answers ask it to
 * pack and upload them. The start charges only that block: the kept disk's retention is charged once the session's
 * upload is confirmed (`chargeDownloadRetention`, PR3), so a download that delivers nothing charges none. The image
 * floor (H2a) does not apply: a kept disk's files stay downloadable whatever image it was made from.
 */
export async function startHostedDownload(
  account: string,
  input: DownloadInput,
  options: SessionOptions = {},
): Promise<Hosted.SessionView> {
  const fetcher = options.fetcher ?? fetch
  const clock = options.clock ?? Date.now
  if (hostedSessionProblems(options).length || !r2Configured("media")) throw unavailable()
  await requireAccountOpen(account, fetcher)
  const suspension = await readSuspension(account, fetcher)
  if (suspension) throw suspendedError(suspension)
  const service = await readSwitch("hosted", fetcher, { now: clock() })
  if (service === "on" && !(await hostedOpen(account, fetcher)))
    throw new ApiError(503, "HOSTED_UNAVAILABLE", "The cloud computer is not available on Vector yet.")
  const plan = requireHostedDownload(await readEntitlement(account, fetcher, clock()), service)
  const now = clock()
  // The date first: once it passed, the nightly pass deletes the computers and forgets them.
  const due = await readDiskDue(account, fetcher)
  if (due === undefined || due <= now) throw diskGone()
  // The block must end, and the person have time to fetch the files, before the disk and its packed copy are deleted.
  if (due - now < DOWNLOAD_START_MARGIN_MS)
    throw new ApiError(
      409,
      "HOSTED_DOWNLOAD_UNAVAILABLE",
      "Too little time is left before this computer's disk is deleted.",
    )
  if (!(await knownComputers(account, fetcher)).includes(input.computer)) throw request("Choose one of your computers.")
  // The provider must still have the computer, before any lease or block is held for it (H1a R12).
  await requireListedComputer(account, input.computer, options)
  const id = newSessionId()
  const computer = await claimComputer(
    account,
    id,
    input.computer,
    now + HOLD_MINUTES * 60_000 + LEASE_SLACK_MS,
    now,
    fetcher,
    input.computer,
  )
  if (computer === 0) throw new ApiError(429, "HOSTED_BUSY", "This computer is already getting its files ready.")
  const days = Math.max(1, Math.min(90, Math.ceil((due - now) / DAY_MS)))
  const record: SessionRecord = {
    v: 1,
    id,
    account,
    computer,
    size: "standard",
    source: input.source,
    mode: "download",
    state: "starting",
    createdAt: now,
    deadline: now + BLOCK_MINUTES * 60_000,
    browser: false,
    periodStart: plan.snapshot.periodStart,
    block: 0,
    blockStartedAt: now,
    endsAt: now,
    stopBy: now,
    download: { requestedAt: now },
    diskDays: days,
  }
  try {
    await createRecord(record, fetcher, now)
    await store(["ZADD", hostedSessionsKey(account), now, id], fetcher)
    await store(["ZADD", hostedLiveKey(), now, id], fetcher)
    await store(["ZADD", hostedRecentKey(), now, account], fetcher)
    // The nightly deletion reads the live list before it deletes: a start that raced it sees the date gone here.
    const still = await readDiskDue(account, fetcher)
    if (still === undefined || still <= clock()) throw diskGone()
  } catch (error) {
    await abandonSession(record, fetcher, clock).catch(() => undefined)
    throw error
  }
  return launchSession(record, { jobMinutes: BLOCK_MINUTES, diskDays: days, download: true }, options)
}

/**
 * Charges a download-only session's kept disk its retention, once the session's upload is confirmed (PR3, O6; called
 * from `recordHeartbeat`'s confirmation, which runs once per session). It reads the plan as the start does
 * (`readEntitlement`) and charges only while the plan may download (`final` or `current`): `chargeRetention`, once per
 * computer and kept window (`due`, the disk's deletion date; nothing when no date is set), held and settled from the
 * period the start's block was held from, checked against that snapshot's daily share and shortened to what the period
 * can still pay. A charge refused there leaves the disk kept at Vector's cost (H1a R3).
 */
async function chargeDownloadRetention(record: SessionRecord, due: number | undefined, options: SessionOptions) {
  if (due === undefined) return
  const fetcher = options.fetcher ?? fetch
  const clock = options.clock ?? Date.now
  const snapshot = await readEntitlement(record.account, fetcher, clock())
  const access = hostedDownloadAccess(snapshot)
  if (!snapshot || (access !== "final" && access !== "current")) return
  await chargeRetention(
    record.account,
    {
      computer: computerName(record.account, record.computer),
      gb: HOSTED_DISK_GB_MAX,
      days: Hosted.ENDED_DISK_DAYS,
      final: access === "final",
      snapshot,
      due,
    },
    { fetcher, clock },
  )
}

/** When the account's computers' disks are to be deleted (§4.4), or undefined when no date is set. */
async function readDiskDue(account: string, fetcher: typeof fetch) {
  const raw = await store(["ZSCORE", hostedDiskDueKey(), account], fetcher)
  const due = Number(raw)
  return raw !== null && raw !== undefined && Number.isFinite(due) && due > 0 ? due : undefined
}

/** The computer numbers the account has had (`hosted:computers:<account>`), 1 to `MAX_COMPUTERS`, in order. */
async function knownComputers(account: string, fetcher: typeof fetch) {
  const known = await store(["SMEMBERS", hostedComputersKey(account)], fetcher)
  const numbers = (Array.isArray(known) ? known : [])
    .map(Number)
    .filter((value) => Number.isSafeInteger(value) && value >= 1 && value <= MAX_COMPUTERS)
  return [...new Set(numbers)].sort((a, b) => a - b)
}

function diskGone() {
  return new ApiError(409, "HOSTED_DOWNLOAD_UNAVAILABLE", "This computer's disk is no longer kept.")
}

/**
 * H1a R12: a download-only start asks the provider for the account's computers before anything is held, and is refused
 * as a passed date is (`diskGone`, the schema table's 409 for a start that cannot be served) when the provider no
 * longer lists this one: its disk is gone, so a block held for it would pay for an empty computer the provider makes
 * afresh. A provider that cannot be read refuses it too (503, fail closed), with nothing held. The provider's listing
 * carries no disk state of its own (`ComputerStatus`), so a listed computer whose saved disk expired at the provider is
 * not caught here (codium-server-review.md, hosted-r12).
 */
async function requireListedComputer(account: string, computer: number, options: SessionOptions) {
  const provider = options.provider === undefined ? hostedProvider() : options.provider
  if (!provider?.configured()) throw unavailable()
  const name = computerName(account, computer)
  const listed = await provider.list(accountComputerPrefix(account)).catch(() => {
    throw unavailable()
  })
  if (!listed.some((item) => item.name === name)) throw diskGone()
}

/** A start that failed before any block was held: the lease and the record go, nothing was charged. */
async function abandonSession(record: SessionRecord, fetcher: typeof fetch, clock: () => number) {
  await releaseLease(record, fetcher).catch(() => undefined)
  await updateSessionRecord(
    record.id,
    (current) => ({ ...current, state: "ended", reason: "failed", endedAt: clock() }),
    { fetcher, clock },
  ).catch(() => undefined)
  await store(["ZREM", hostedLiveKey(), record.id], fetcher).catch(() => undefined)
  await store(["DEL", hostedJobKey(record.id)], fetcher).catch(() => undefined)
}

/**
 * How a start failed after its first block was held (the Done by Morning queue reads it, WP A55): `start` when the
 * provider was asked and no computer is known to have run, `ran` when one ran (it was stopped and charged).
 */
export type StartFailure = "start" | "ran"
const startFailures = new WeakMap<object, StartFailure>()

function markStartFailure(error: unknown, failure: StartFailure) {
  if (error && typeof error === "object") startFailures.set(error, failure)
}

/** How a start that threw `error` failed, when it got as far as the provider; undefined otherwise. */
export function hostedStartFailure(error: unknown): StartFailure | undefined {
  return error && typeof error === "object" ? startFailures.get(error) : undefined
}

/**
 * A start whose computer may not have started (M8, P8 review): the provider is asked to stop it first. When it answers
 * that a computer was running, the block closes at that stop, so every minute it ran is charged (`ran`); when none was,
 * at the block's own start, so nothing is (`none`). When the provider cannot answer, the session is left stopping with
 * its block open: the reaper's stop closes the block when the computer stops, or the block lapses and is charged in
 * full (`unknown`).
 */
async function failSession(record: SessionRecord, startedAt: number, options: SessionOptions) {
  const fetcher = options.fetcher ?? fetch
  const clock = options.clock ?? Date.now
  let stopped: Awaited<ReturnType<typeof stopHostedComputer>>
  try {
    stopped = await stopHostedComputer(record.account, record.computer, options)
  } catch {
    await updateSessionRecord(
      record.id,
      (value) =>
        value.state === "ended" || value.state === "stopping" ? undefined : { ...value, state: "stopping", reason: "failed" },
      { fetcher, clock },
    )
    return "unknown" as const
  }
  const ran = stopped === "stopped" || stopped === "stopping"
  const endedAt = ran ? clock() : startedAt
  await closeBlock(record.account, { session: record.id, block: record.block, endedAt }, { fetcher, clock })
  if (ran)
    await updateSessionRecord(
      record.id,
      (value) => (value.stoppedAt === undefined ? { ...value, stoppedAt: endedAt } : undefined),
      { fetcher, clock },
    ).catch(() => undefined)
  await finishEnd(record.id, "failed", options)
  return ran ? ("ran" as const) : ("none" as const)
}

// ── Stopping ───────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Ends a session: marks it stopping (with why), stops its computer (its disk is saved), closes its block at the moment
 * the computer stopped (so exactly what ran is charged), gives back its computer's lease and ends it. A provider that
 * cannot stop the computer leaves the session stopping, and the reaper tries again every minute; once the session is
 * `STOP_GIVE_UP_MS` past its stopBy its block has lapsed and been charged in full, so the session ends anyway. Answers
 * the record as it is now.
 */
export async function endHostedSession(
  record: SessionRecord,
  reason: Hosted.EndReason,
  options: SessionOptions = {},
): Promise<SessionRecord> {
  const fetcher = options.fetcher ?? fetch
  const clock = options.clock ?? Date.now
  let current = await updateSessionRecord(
    record.id,
    (value) =>
      value.state === "ended" || value.state === "stopping"
        ? undefined
        : { ...value, state: "stopping", reason, takeover: undefined },
    { fetcher, clock },
  )
  if (current.state === "ended") return current
  if (current.stoppedAt === undefined) {
    const now = clock()
    let stoppedAt = now
    try {
      await stopHostedComputer(current.account, current.computer, options)
    } catch (error) {
      if (now < current.stopBy + STOP_GIVE_UP_MS) throw error
      stoppedAt = Math.min(now, current.stopBy)
    }
    current = await updateSessionRecord(
      current.id,
      (value) => (value.stoppedAt === undefined ? { ...value, stoppedAt } : undefined),
      { fetcher, clock },
    )
  }
  await closeBlock(
    current.account,
    { session: current.id, block: current.block, endedAt: current.stoppedAt! },
    { fetcher, clock },
  )
  return finishEnd(current.id, current.reason ?? reason, options)
}

async function finishEnd(id: string, reason: Hosted.EndReason, options: SessionOptions) {
  const fetcher = options.fetcher ?? fetch
  const clock = options.clock ?? Date.now
  const now = clock()
  const ended = await updateSessionRecord(
    id,
    (value) =>
      value.state === "ended"
        ? undefined
        : {
            ...value,
            state: "ended",
            reason: value.reason ?? reason,
            endedAt: now,
            stoppedAt: value.stoppedAt ?? now,
            takeover: undefined,
          },
    { fetcher, clock },
  )
  await releaseLease(ended, fetcher).catch(() => undefined)
  await store(["ZREM", hostedLiveKey(), id], fetcher)
  await store(["DEL", hostedJobKey(id), hostedBeatKey(id), hostedModelKey(id)], fetcher).catch(() => undefined)
  await store(["ZADD", hostedRecentKey(), now, ended.account], fetcher).catch(() => undefined)
  // The nightly true-up looks at sessions that ended since its last pass.
  await store(["ZADD", hostedTrueUpKey(ended.account), now, id], fetcher).catch(() => undefined)
  return ended
}

/** Sessions of `account` that ended and wait for the nightly true-up (ZSET sid → when it ended). */
export const hostedTrueUpKey = (account: string) => codiumKey("hosted", "trueup", account)

/**
 * Tells a session to wrap up by `wrapBy` (never later than its hold allows), for `reason`. A session already wrapping
 * keeps the earlier time. Control goes back to the agent so it can save its work.
 */
export async function wrapHostedSession(
  record: SessionRecord,
  wrapBy: number,
  reason: Hosted.EndReason,
  options: SessionOptions = {},
) {
  const at = Math.min(wrapBy, record.stopBy)
  return updateSessionRecord(
    record.id,
    (value) => {
      if (value.state === "wrapping") return value.wrapBy !== undefined && value.wrapBy <= at ? undefined : { ...value, wrapBy: at }
      if (value.state !== "running" && value.state !== "takeover" && value.state !== "starting") return undefined
      return { ...value, state: "wrapping", wrapBy: at, reason, takeover: undefined }
    },
    options,
  )
}

// ── Block renewal (the reaper) ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Holds a session's next block (WP A51's `openBlock` with `renew`), renews its computer's lease and gives its computer
 * a run token for the new block. Throws the ledger's refusal when the block cannot be held.
 */
export async function renewHostedBlock(record: SessionRecord, options: SessionOptions = {}) {
  const fetcher = options.fetcher ?? fetch
  const clock = options.clock ?? Date.now
  const block = await openBlock(
    record.account,
    { session: record.id, size: record.size, renew: record.block },
    { fetcher, clock },
  )
  const next = await updateSessionRecord(
    record.id,
    (value) => ({ ...value, block: block.block, blockStartedAt: block.startedAt, endsAt: block.endsAt, stopBy: block.stopBy }),
    { fetcher, clock },
  )
  await renewLease(next, block.stopBy + LEASE_SLACK_MS, clock(), fetcher).catch(() => undefined)
  return refreshRunToken(next, options).catch(() => next)
}

/** Gives the session's computer a fresh run token, valid until a little after its current block's stopBy. */
export async function refreshRunToken(record: SessionRecord, options: SessionOptions = {}) {
  const fetcher = options.fetcher ?? fetch
  const clock = options.clock ?? Date.now
  const tokenUntil = tokenExpiry(record.stopBy, record.deadline)
  const now = clock()
  if (tokenUntil <= now) return record
  const runToken = mintHostedRunToken({
    account: record.account,
    session: record.id,
    source: record.source,
    iat: now,
    exp: Math.min(tokenUntil, now + 60 * 60_000),
  })
  await setHostedRunToken(record.account, { computer: record.computer, runToken }, options)
  return updateSessionRecord(record.id, (value) => ({ ...value, tokenUntil }), { fetcher, clock })
}

// ── The person's actions ───────────────────────────────────────────────────────────────────────────────────────────

/** `account`'s session `id`, or 404 (a session of another account is not found either). */
export async function requireOwnSession(account: string, id: unknown, fetcher: typeof fetch = fetch) {
  if (typeof id !== "string" || !Hosted.SESSION_ID.test(id)) throw notFound()
  const record = await readSessionRecord(id, fetcher)
  if (!record || record.account !== account) throw notFound()
  return record
}

/**
 * The account's sessions, newest first (at most 50), with live ones first. A running session whose computer handed
 * itself to the person (its credential guard or a CAPTCHA, WP A54) says so (`handoff`, WP A56), so the person's
 * surfaces can ask them to take over.
 */
export async function listHostedSessions(account: string, fetcher: typeof fetch = fetch) {
  const ids = await store(["ZREVRANGE", hostedSessionsKey(account), 0, 49], fetcher)
  const views: Hosted.SessionView[] = []
  for (const id of Array.isArray(ids) ? ids : []) {
    if (typeof id !== "string") continue
    const record = await readSessionRecord(id, fetcher)
    if (!record || record.account !== account) continue
    const view = sessionView(record)
    if (record.state === "running" && record.mode !== "download") {
      const handoff = (await readBeat(record.id, fetcher).catch(() => undefined))?.handoff
      if (handoff && Hosted.HANDOFFS.includes(handoff.reason) && Number.isSafeInteger(handoff.since))
        view.handoff = { reason: handoff.reason, since: handoff.since }
    }
    views.push(view)
  }
  return views.sort(
    (a, b) => Number(b.state !== "ended") - Number(a.state !== "ended") || b.createdAt - a.createdAt,
  )
}

/** The person stops a session. Idempotent: an ended session is answered as it is. */
export async function stopHostedSession(account: string, id: unknown, options: SessionOptions = {}) {
  const record = await requireOwnSession(account, id, options.fetcher)
  if (record.state === "ended") return sessionView(record)
  try {
    return sessionView(await endHostedSession(record, "stopped", options))
  } catch {
    // The provider did not answer: the session stays stopping and the reaper finishes the stop.
    const current = await readSessionRecord(record.id, options.fetcher)
    return sessionView(current ?? record)
  }
}

/**
 * The person takes control (at most `Hosted.TAKEOVER_MS` at a time): the agent is paused, since the gateway refuses the
 * session's model requests while it lasts (409 HOSTED_SESSION_PAUSED), and the computer stops recording.
 */
export async function takeOverHostedSession(account: string, id: unknown, options: SessionOptions = {}) {
  const clock = options.clock ?? Date.now
  const record = await requireOwnSession(account, id, options.fetcher)
  const now = clock()
  const next = await updateSessionRecord(
    record.id,
    (value) => {
      if (value.mode === "download") throw downloadOnly()
      if (value.state === "takeover") return undefined
      if (value.state !== "running") throw notRunning(value)
      return {
        ...value,
        state: "takeover",
        takeover: { since: now, until: now + Hosted.TAKEOVER_MS },
        takeovers: (value.takeovers ?? 0) + 1,
      }
    },
    options,
  )
  return sessionView(next)
}

/** The person gives control back to the agent. */
export async function releaseHostedSession(account: string, id: unknown, options: SessionOptions = {}) {
  const clock = options.clock ?? Date.now
  const record = await requireOwnSession(account, id, options.fetcher)
  const next = await updateSessionRecord(
    record.id,
    (value) =>
      value.state === "takeover" ? { ...value, state: "running", takeover: undefined, releasedAt: clock() } : undefined,
    options,
  )
  return sessionView(next)
}

/**
 * A live view link for the person: the computer's viewer address with a single-use, five-minute viewer token in its
 * fragment. `control` only while the person holds a take-over.
 */
export async function issueViewer(account: string, id: unknown, mode: unknown, options: SessionOptions = {}) {
  const fetcher = options.fetcher ?? fetch
  const clock = options.clock ?? Date.now
  if (mode !== "view" && mode !== "control") throw request("Choose view or control.")
  const record = await requireOwnSession(account, id, fetcher)
  if (record.mode === "download") throw downloadOnly()
  if (!["running", "takeover", "wrapping"].includes(record.state) || !record.viewerUrl) throw notRunning(record)
  if (mode === "control" && record.state !== "takeover")
    throw new ApiError(409, "HOSTED_TAKEOVER_REQUIRED", "Take over the computer before you control it.")
  const now = clock()
  const minted = mintViewerToken({
    session: record.id,
    computer: computerName(account, record.computer),
    mode,
    now,
  })
  const recorded = await store(
    ["SET", hostedViewerKey(minted.claims.jti), record.id, "NX", "PX", Hosted.VIEWER_TOKEN_MS],
    fetcher,
  )
  if (recorded !== "OK") throw unavailable()
  const base = record.viewerUrl.replace(/#.*$/, "")
  return {
    url: `${base}#${Hosted.VIEWER_FRAGMENT}=${minted.token}`,
    mode,
    expiresAt: minted.claims.exp * 1000,
  }
}

// ── Files ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Where a session's packed files live in the media bucket. */
export function archiveKey(account: string, id: string) {
  return `hosted/${stripeMode()}/${hostedAccount(account).slice(0, 32)}/${id}/files.tar.gz`
}

/**
 * Deletes the packed files of `account`'s sessions from the media bucket (account deletion, P5; P8 review): every
 * session an upload link was signed for (`hosted:archives:<account>`) and every one among `ids` whose record says its
 * files were asked for. The bucket's 2-day rule is not relied on (the owner may not have set it). A bucket that answers
 * anything but 2xx or 404 throws, so the deletion is retried. Run before the session records are deleted. Answers how
 * many objects were deleted or already gone.
 */
export async function eraseSessionArchives(account: string, ids: readonly string[], options: SessionOptions = {}) {
  const fetcher = options.fetcher ?? fetch
  const signed = await store(["SMEMBERS", hostedArchivesKey(account)], fetcher)
  const sessions = new Set((Array.isArray(signed) ? signed : []).map(String))
  for (const id of ids) {
    if (sessions.has(id) || !Hosted.SESSION_ID.test(id)) continue
    const record = await readSessionRecord(id, fetcher)
    if (record?.account === account && record.download) sessions.add(id)
  }
  return deleteArchives(account, [...sessions], options)
}

/** Deletes exactly these sessions' packed files from the media bucket; 2xx or 404 each, or it throws. */
async function deleteArchives(account: string, ids: readonly string[], options: SessionOptions) {
  const fetcher = options.fetcher ?? fetch
  const clock = options.clock ?? Date.now
  let erased = 0
  for (const id of ids) {
    if (!Hosted.SESSION_ID.test(id)) continue
    // Files may be in the bucket: the deletion waits until it can reach it.
    if (!r2Configured("media")) throw unavailable()
    const target = presignR2("media", { method: "DELETE", key: archiveKey(account, id), expiresIn: 60, now: clock() })
    const answer = await fetcher(target.url, { method: "DELETE", redirect: "error", signal: AbortSignal.timeout(10_000) })
    if (!answer.ok && answer.status !== 404) throw unavailable()
    erased++
  }
  return erased
}

/**
 * Marks each of `ids` whose files were packed (`download.erasedAt`) once its packed files went with the disk: from then
 * on `requestDownload` gives no new link for it and `downloadRedirect` follows none, with or without a deletion date. A
 * record that lapsed (its own TTL) in between has nothing left to mark and is skipped; any other failure throws.
 */
export async function markArchivesErased(ids: readonly string[], at: number, options: SessionOptions = {}) {
  const fetcher = options.fetcher ?? fetch
  for (const id of ids)
    if ((await readSessionRecord(id, fetcher))?.download?.readyAt !== undefined)
      await updateSessionRecord(
        id,
        (value) =>
          value.download && value.download.erasedAt === undefined
            ? { ...value, download: { ...value.download, erasedAt: at } }
            : undefined,
        options,
      ).catch((error: unknown) => {
        if (error instanceof ApiError && error.statusCode === 404) return undefined
        throw error
      })
}

function publicOrigin() {
  try {
    return new URL(process.env.VECTOR_PUBLIC_URL || "https://vectordev.ai").origin
  } catch {
    return "https://vectordev.ai"
  }
}

/**
 * The person asks for a session's files. Once the computer has packed and uploaded them, the answer is a link valid
 * `Hosted.DOWNLOAD_LINK_MS` (`{ready: true, url, expiresAt}`); before that, a running session is asked to pack them
 * (`{ready: false}`) and the person asks again. An ended session whose files were never packed has none to give. A
 * download-only session (H1a) asked for its files when it started, so it answers `{ready: false}` from its start. While
 * the account's disks have a deletion date (§4.4), no link outlives it, and none is given once it passed: the nightly
 * pass deletes the packed files with the disks and marks each record whose files it deleted (`download.erasedAt`)
 * before it forgets the date, so none is given after that either. Deleting a computer (`eraseHostedComputer`) deletes
 * and marks its sessions' packed files the same way. No link is given, and none leads anywhere, while the plan's
 * disks are kept with no download (`requireFilesAllowed`). A link also leads nowhere once the media bucket's own rule
 * removed the packed files (owner-actions/hosted-computer.md); the person then asks a running session again. Files
 * that are gone answer 410 `HOSTED_DOWNLOAD_UNAVAILABLE` here and on the link; a request that cannot be served, 409,
 * and files the computer reported too large to pack (`download.failed`, O2) 409 with that reason.
 */
export async function requestDownload(account: string, id: unknown, options: SessionOptions = {}) {
  const fetcher = options.fetcher ?? fetch
  const clock = options.clock ?? Date.now
  if (!r2Configured("media")) throw unavailable()
  const record = await requireOwnSession(account, id, fetcher)
  await requireFilesAllowed(account, fetcher)
  const now = clock()
  if (record.download?.failed === "too-large")
    throw new ApiError(409, "HOSTED_DOWNLOAD_UNAVAILABLE", TOO_LARGE_MESSAGE)
  if (record.download?.readyAt !== undefined) {
    const due = await readDiskDue(account, fetcher)
    if (record.download.erasedAt !== undefined || (due !== undefined && due <= now))
      throw new ApiError(410, "HOSTED_DOWNLOAD_UNAVAILABLE", "This session's files are no longer kept.")
    const link = mintDownloadToken({ session: record.id, now, ...(due !== undefined ? { until: due } : {}) })
    return {
      ready: true as const,
      url: `${publicOrigin()}/api/hosted/sessions/${record.id}/download?t=${link.token}`,
      expiresAt: link.expiresAt,
    }
  }
  const packing = record.mode === "download" ? ["starting", "running", "wrapping"] : ["running", "takeover", "wrapping"]
  if (!packing.includes(record.state))
    throw new ApiError(409, "HOSTED_DOWNLOAD_UNAVAILABLE", "This session's files were not saved for download.")
  await updateSessionRecord(
    record.id,
    (value) => (value.download ? undefined : { ...value, download: { requestedAt: now } }),
    { fetcher, clock },
  )
  return { ready: false as const }
}

/** A 15-minute signed link to a session's packed files, for a valid download link (no sign-in: the link is the key). */
export async function downloadRedirect(id: string, options: SessionOptions = {}) {
  const fetcher = options.fetcher ?? fetch
  const clock = options.clock ?? Date.now
  const record = await readSessionRecord(id, fetcher)
  if (!record || record.download?.readyAt === undefined) throw notFound()
  await requireFilesAllowed(record.account, fetcher)
  if (record.download.erasedAt !== undefined)
    throw new ApiError(410, "HOSTED_DOWNLOAD_UNAVAILABLE", "This session's files are no longer kept.")
  const key = archiveKey(record.account, id)
  const head = presignR2("media", { method: "HEAD", key, expiresIn: 60, now: clock() })
  const found = await fetcher(head.url, { method: "HEAD", redirect: "error", signal: AbortSignal.timeout(10_000) }).catch(
    () => undefined,
  )
  if (!found?.ok) throw new ApiError(410, "HOSTED_DOWNLOAD_UNAVAILABLE", "This session's files are no longer kept.")
  return presignR2("media", {
    method: "GET",
    key,
    expiresIn: 900,
    now: clock(),
    response: {
      contentType: "application/gzip",
      cacheControl: "private, no-store",
      contentDisposition: `attachment; filename="vector-cloud-computer-${id}.tar.gz"`,
    },
  }).url
}

/**
 * §4.4 keeps a frozen plan's disks, and a lost dispute's, with no download, and an account being deleted downloads
 * nothing. A session's packed files are a copy of its disk, so they follow the same rule, whatever the session. The
 * tombstone is read first: a deletion sets it before the stored snapshot says closing, and the link route has no
 * caller check, so a link given before the deletion would otherwise still lead to the files in that window.
 */
async function requireFilesAllowed(account: string, fetcher: typeof fetch) {
  await requireAccountOpen(account, fetcher)
  const snapshot = await readSnapshot(account, fetcher)
  const access = hostedDownloadAccess(snapshot)
  if (access === "frozen") throw new ApiError(403, "HOSTED_FROZEN", "The cloud computer is on hold for this account.")
  if (access === "closing") throw deletingRefusal()
  if (snapshot?.state === "ended" && snapshot.reason === "disputed")
    throw new ApiError(
      409,
      "HOSTED_DOWNLOAD_UNAVAILABLE",
      "This computer's files cannot be downloaded for this account.",
    )
}

// ── The computer's side (the run-API host) ─────────────────────────────────────────────────────────────────────────

/**
 * The run token of a request to the computer's own endpoints (the heartbeat): no browser headers (S7), a valid `vht_`
 * token, run tokens of the account not revoked, and the account not revoked. Account tokens and sessions get 401: these
 * endpoints are the computer's only (S3).
 */
export async function requireHostedRunRequest(
  request: Pick<ApiRequest, "headers">,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<HostedRunClaims> {
  refuseBrowserShaped(request.headers)
  const header = request.headers.authorization
  const bearer = /^Bearer\s+(\S+)$/i.exec((Array.isArray(header) ? header[0] : header) ?? "")?.[1]
  if (!bearer || !bearer.startsWith("vht_"))
    throw new ApiError(401, "MODEL_PLAN_RUN_EXPIRED", "This run is no longer authorized. Save your work and finish the run.")
  const claims = readHostedRunToken(bearer, now)
  if (await runTokenRevoked(claims.account, claims.iat, fetcher))
    throw new ApiError(401, "MODEL_PLAN_RUN_EXPIRED", "This run is no longer authorized. Save your work and finish the run.")
  await requireUnrevokedAccount(claims.account, fetcher)
  return claims
}

/**
 * The gateway's `vht_` verifier (§4.8 `registerRunVerifier`): a valid token for a session of the same account that is
 * not stopping or ended, and not a download-only session (H1a: it runs no agent, so its token gets no chat or /models,
 * S3). The gateway then refuses model requests while the session is not live (`assertHostedSessionLive`).
 */
export async function verifyHostedRunToken(token: string, fetcher: typeof fetch = fetch, now = Date.now()) {
  const claims = readHostedRunToken(token, now)
  if (await runTokenRevoked(claims.account, claims.iat, fetcher))
    throw new ApiError(401, "MODEL_PLAN_RUN_EXPIRED", "This run is no longer authorized. Save your work and finish the run.")
  const record = await readSessionRecord(claims.session, fetcher)
  if (
    !record ||
    record.account !== claims.account ||
    record.state === "ended" ||
    record.state === "stopping" ||
    record.mode === "download"
  )
    throw new ApiError(401, "MODEL_PLAN_RUN_EXPIRED", "This run is no longer authorized. Save your work and finish the run.")
  return {
    account: { id: claims.account },
    kind: "run" as const,
    purpose: "hosted" as const,
    run: {
      id: claims.session,
      source: claims.source,
      deadline: claims.exp,
      service: "hosted" as const,
      sessionId: claims.session,
    },
  }
}

/**
 * Whether a session's agent may make a model request now (§4.8 `assertHostedSessionLive`): the session is starting,
 * running or wrapping (not under the person's control, not stopping or ended), its current block still holds its time,
 * and its deadline has not passed by more than the provider's grace. Never for a download-only session (H1a).
 */
export async function assertHostedSessionLive(sessionId: string, fetcher: typeof fetch = fetch, now = Date.now()) {
  const record = await readSessionRecord(sessionId, fetcher)
  if (!record || record.mode === "download") return false
  return (
    (record.state === "starting" || record.state === "running" || record.state === "wrapping") &&
    now < record.stopBy &&
    now < record.deadline + TIMEOUT_GRACE_MS
  )
}

/** Records the session's last model request (the gateway's `afterSettle`), for the idle and fair-use checks. */
export async function recordHostedModelRequest(sessionId: string, at: number, fetcher: typeof fetch = fetch) {
  if (!Hosted.SESSION_ID.test(sessionId)) return
  await store(["SET", hostedModelKey(sessionId), String(at), "PX", 2 * DAY_MS], fetcher)
}

export type Beat = {
  at: number
  activeAt?: number
  cpu?: number
  busySince?: number
  pageLoads: number
  egressBytes: number
  booted: boolean
  done: boolean
  archiveBytes?: number
  /** The base image generation the computer's disk was made from (WP A54). */
  generation?: number
  /** The latest hand-over to the person the daemon reported, and since when (WP A54). */
  handoff?: { reason: Hosted.Handoff; since: number }
}

/** The daemon's last report for a session, or undefined. */
export async function readBeat(id: string, fetcher: typeof fetch = fetch): Promise<Beat | undefined> {
  const raw = await store(["GET", hostedBeatKey(id)], fetcher)
  if (typeof raw !== "string") return undefined
  try {
    const value = JSON.parse(raw) as Beat
    return Number.isFinite(value.at) ? value : undefined
  } catch {
    return undefined
  }
}

/** The session's last model request (ms), or undefined. */
export async function readModelRequest(id: string, fetcher: typeof fetch = fetch) {
  const raw = await store(["GET", hostedModelKey(id)], fetcher)
  const at = Number(raw)
  return raw !== null && raw !== undefined && Number.isSafeInteger(at) ? at : undefined
}

function count(value: unknown, max: number) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max ? value : undefined
}

/** The heartbeat's body, checked: unknown or malformed fields are dropped, never trusted. */
export function parseHeartbeat(input: unknown): Hosted.Heartbeat {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw request()
  const body = input as Record<string, unknown>
  const cpu = typeof body.cpu === "number" && Number.isFinite(body.cpu) && body.cpu >= 0 && body.cpu <= 100 ? body.cpu : undefined
  const activeAt = count(body.activeAt, Number.MAX_SAFE_INTEGER)
  const pageLoads = count(body.pageLoads, 10_000_000)
  const egressBytes = count(body.egressBytes, Number.MAX_SAFE_INTEGER)
  const archiveBytes = count(body.archiveBytes, ARCHIVE_MAX_BYTES)
  const generation = count(body.generation, GENERATION_MAX)
  const handoff = Hosted.HANDOFFS.find((reason) => reason === body.handoff)
  return {
    ...(cpu !== undefined ? { cpu } : {}),
    ...(activeAt !== undefined ? { activeAt } : {}),
    ...(pageLoads !== undefined ? { pageLoads } : {}),
    ...(egressBytes !== undefined ? { egressBytes } : {}),
    ...(body.booted === true ? { booted: true } : {}),
    ...(body.done === true ? { done: true } : {}),
    ...(archiveBytes !== undefined && archiveBytes > 0 ? { archiveBytes } : {}),
    ...(body.uploaded === true ? { uploaded: true } : {}),
    ...(body.packFailed === "too-large" ? { packFailed: "too-large" as const } : {}),
    ...(generation !== undefined && generation > 0 ? { generation } : {}),
    ...(handoff ? { handoff } : {}),
  }
}

export function utcDay(at: number) {
  return new Date(at).toISOString().slice(0, 10)
}

/**
 * Something a later package adds to a running session's heartbeat answer (WP A55: Done by Morning's recording links).
 * It gets the session, the daemon's raw report (fields this module does not know are its to read) and the answer to
 * add to. A hook that fails is skipped: the heartbeat itself never fails because of one.
 */
export type HostedHeartbeatHook = (context: {
  record: SessionRecord
  input: unknown
  answer: Hosted.HeartbeatAnswer
  now: number
  fetcher: typeof fetch
  clock: () => number
}) => Promise<void>
const heartbeatHooks = new Map<string, HostedHeartbeatHook>()

/** Registers a heartbeat hook once per id, by static import from the heartbeat's route (hosted-jobs-runtime.ts). */
export function registerHostedHeartbeatHook(id: string, hook: HostedHeartbeatHook) {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(id) || heartbeatHooks.has(id))
    throw new Error("A hosted heartbeat hook must have one unique id.")
  heartbeatHooks.set(id, hook)
}
/**
 * Tests only: takes the hook under `id` out (or puts `hook` there) and returns the one that was there, so a test file
 * that registers its own hook can run in one process with files that load hosted-jobs-runtime.ts, and give it back.
 */
export function swapHostedHeartbeatHookForTest(id: string, hook: HostedHeartbeatHook | undefined) {
  const previous = heartbeatHooks.get(id)
  if (hook) heartbeatHooks.set(id, hook)
  else heartbeatHooks.delete(id)
  return previous
}
export function utcHour(at: number) {
  return new Date(at).toISOString().slice(0, 13)
}

/**
 * Whether a heartbeat comes from the computer's daemon (P8 review). The provider's proxy adds the session's run token
 * to every request for the run-API host, whichever process on the computer sends it, so the token alone cannot tell
 * the daemon (root) from the agent. The daemon makes its own key before anything else runs and sends it with its first
 * beats (`hostdKey`); the first one registers it for the session (SET NX), and the job, without which no agent starts,
 * is handed out only to beats signed with it. Every beat must carry `mac`, the HMAC of `hostdMacInput(session, body)`
 * with that key: anything else is refused, so the agent can neither report for the daemon (CPU, activity, done, the
 * hand-over, recording segments) nor register a key of its own.
 */
async function requireDaemonBeat(id: string, input: Record<string, unknown>, keepMs: number, fetcher: typeof fetch) {
  const refuse = () => new ApiError(403, "HOSTED_RUN_REFUSED", "This report is not from the cloud computer's daemon.")
  const { mac, ...signed } = input
  if (typeof mac !== "string" || !Hosted.HOSTD_MAC.test(mac)) throw refuse()
  const offered = typeof signed.hostdKey === "string" && Hosted.HOSTD_KEY.test(signed.hostdKey) ? signed.hostdKey : undefined
  let key = await store(["GET", hostedHostdKey(id)], fetcher)
  if (typeof key !== "string" && offered) {
    await store(["SET", hostedHostdKey(id), offered, "NX", "PX", keepMs], fetcher)
    key = await store(["GET", hostedHostdKey(id)], fetcher)
  }
  if (typeof key !== "string" || !Hosted.HOSTD_KEY.test(key) || (offered !== undefined && offered !== key)) throw refuse()
  const expected = createHmac("sha256", Buffer.from(key, "base64url")).update(Hosted.hostdMacInput(id, signed)).digest()
  const given = Buffer.from(mac, "base64url")
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw refuse()
}

/**
 * What the media bucket holds of an upload a beat reported (O1, O4): `confirmed` when it answers 200 with the size the
 * upload was signed for, `rejected` when it holds no object (404) or one of another size, and `unknown` when the check
 * cannot tell: it failed or timed out, answered another status, or gave no length.
 */
async function checkUpload(key: string, bytes: number, now: number, fetcher: typeof fetch) {
  const head = presignR2("media", { method: "HEAD", key, expiresIn: 60, now })
  const found = await fetcher(head.url, { method: "HEAD", redirect: "error", signal: AbortSignal.timeout(10_000) }).catch(
    () => undefined,
  )
  if (!found) return "unknown" as const
  if (found.status === 404) return "rejected" as const
  const length = found.headers.get("content-length")?.trim()
  if (found.status !== 200 || !length || !/^\d+$/.test(length)) return "unknown" as const
  return Number(length) === bytes ? ("confirmed" as const) : ("rejected" as const)
}

/**
 * Signs the PUT of a session's packed files at `bytes` for the heartbeat's answer (WP A54). The session is noted first,
 * so account deletion finds the object even if no later beat confirms it.
 */
async function signUpload(record: SessionRecord, key: string, bytes: number, now: number, fetcher: typeof fetch) {
  await store(["SADD", hostedArchivesKey(record.account), record.id], fetcher)
  const put = presignR2("media", {
    method: "PUT",
    key,
    contentLength: bytes,
    contentType: "application/gzip",
    expiresIn: 900,
    now,
  })
  return { url: put.url, headers: put.headers, expiresAt: put.expiresAt }
}

/**
 * The computer's daemon reports (`POST /api/hosted/sessions/<id>/heartbeat` on the run-API host, with the session's run
 * token): its CPU, its agent's last activity, page loads and egress (cumulative), whether it booted, finished or packed
 * the files the person asked for. The answer tells it the session's state, who has control, its deadline, whether the
 * browser may be used, the viewer tokens' key and, until it booted, its job. A download-only session's answers (H1a)
 * say `mode: "download"`, never carry a job, a browser or anything a heartbeat hook adds, and ask at once to pack and
 * upload the disk; the bytes it uploads are noted so the nightly egress charge leaves them to Vector, at most one
 * archive's worth per computer until its disk's deletion date. A beat's image generation is also kept for the
 * computer (`hosted:generation:<account>`, H2a), so the image floor can read it after the session ends.
 *
 * The files (WP A54, O1, O4): a beat with no size is asked to pack, one with a size gets an upload link for it, and one
 * that says `uploaded` has the upload checked in the bucket (`checkUpload`). Only a confirmed upload makes the files
 * ready, and only then is a download-only session's kept disk charged its retention (`chargeDownloadRetention`, PR3).
 * For a job session a check that cannot tell gets a fresh link, so its hostd keeps the copy, and a rejected upload gets
 * no answer, so hostd drops the copy and its next beat is asked to pack again. For a download-only session a rejected
 * upload is answered `pack`, so hostd packs the disk again, and a check that cannot tell gets no answer. A beat that
 * says the files are too large to pack (`packFailed`, O2) marks the session's request `failed`, and nothing about the
 * files is asked again.
 */
export async function recordHeartbeat(
  claims: HostedRunClaims,
  id: string,
  input: unknown,
  options: SessionOptions = {},
): Promise<Hosted.HeartbeatAnswer> {
  const fetcher = options.fetcher ?? fetch
  const clock = options.clock ?? Date.now
  if (claims.session !== id) throw new ApiError(403, "HOSTED_RUN_REFUSED", "This run token is for another session.")
  const record = await readSessionRecord(id, fetcher)
  if (!record || record.account !== claims.account) throw notFound()
  const beat = parseHeartbeat(input)
  const now = clock()
  await requireDaemonBeat(
    id,
    input as Record<string, unknown>,
    Math.max(60_000, record.deadline + TIMEOUT_GRACE_MS + DAY_MS - now),
    fetcher,
  )
  const answer: Hosted.HeartbeatAnswer = {
    state: record.state,
    control: record.state === "takeover" ? "person" : "agent",
    deadline: record.deadline,
    ...(record.state === "wrapping" && record.wrapBy !== undefined ? { wrapBy: record.wrapBy } : {}),
    browser: record.browser && record.mode !== "download",
    viewerKey: viewerPublicKey(),
    ...(record.mode === "download" ? { mode: "download" as const } : {}),
  }
  if (record.state === "ended" || record.state === "stopping") return answer
  const previous = await readBeat(id, fetcher)
  const pageLoads = beat.pageLoads ?? previous?.pageLoads ?? 0
  const egressBytes = beat.egressBytes ?? previous?.egressBytes ?? 0
  // A counter that went down means the daemon restarted: what it reports now is all new.
  const pagesDelta = pageLoads >= (previous?.pageLoads ?? 0) ? pageLoads - (previous?.pageLoads ?? 0) : pageLoads
  const egressDelta =
    egressBytes >= (previous?.egressBytes ?? 0) ? egressBytes - (previous?.egressBytes ?? 0) : egressBytes
  if (pagesDelta > 0) {
    const key = hostedPagesKey(record.account, utcHour(now))
    await store(["INCRBY", key, pagesDelta], fetcher)
    await store(["PEXPIRE", key, 2 * 3_600_000], fetcher)
  }
  if (egressDelta > 0) {
    const key = hostedEgressKey(record.account, utcDay(now))
    await store(["INCRBY", key, egressDelta], fetcher)
    await store(["PEXPIRE", key, 2 * DAY_MS], fetcher)
  }
  const busy = beat.cpu !== undefined && beat.cpu >= 80
  const activeAt = Math.max(
    previous?.activeAt ?? 0,
    beat.activeAt !== undefined ? Math.min(Math.max(beat.activeAt, record.createdAt), now) : 0,
  )
  const next: Beat = {
    at: now,
    ...(activeAt > 0 ? { activeAt } : {}),
    ...(beat.cpu !== undefined ? { cpu: beat.cpu } : {}),
    ...(busy ? { busySince: previous?.busySince ?? now } : {}),
    pageLoads,
    egressBytes,
    booted: Boolean(previous?.booted || beat.booted),
    done: Boolean(previous?.done || beat.done),
    ...(beat.archiveBytes !== undefined ? { archiveBytes: beat.archiveBytes } : previous?.archiveBytes !== undefined ? { archiveBytes: previous.archiveBytes } : {}),
    ...(beat.generation !== undefined ? { generation: beat.generation } : {}),
    ...(beat.handoff
      ? { handoff: { reason: beat.handoff, since: previous?.handoff?.reason === beat.handoff ? previous.handoff.since : now } }
      : {}),
  }
  // The computer's own record of its image (H2a): only past requireDaemonBeat, so only hostd's signed reports count.
  // Every such beat writes it again with when it lapses: the provider keeps the disk `diskDays` after the session
  // stops, which is after this beat, so the record never outlives the disk (R12). A session record from before H2a
  // counts one day, the shortest a disk is kept.
  if (beat.generation !== undefined)
    await store(
      [
        "HSET",
        hostedGenerationKey(record.account),
        record.computer,
        `${beat.generation}:${now + (record.diskDays ?? 1) * DAY_MS}`,
      ],
      fetcher,
    )
  await store(
    ["SET", hostedBeatKey(id), JSON.stringify(next), "PX", Math.max(60_000, record.deadline + TIMEOUT_GRACE_MS + DAY_MS - now)],
    fetcher,
  )
  // A download-only session gets no job: nothing but the daemon's packing and upload runs on its computer.
  if (record.mode !== "download" && !next.booted) {
    const job = await store(["GET", hostedJobKey(id)], fetcher)
    if (typeof job === "string") {
      try {
        const value = JSON.parse(job) as { prompt?: unknown; title?: unknown }
        if (typeof value.prompt === "string")
          answer.job = { prompt: value.prompt, ...(typeof value.title === "string" ? { title: value.title } : {}) }
      } catch {}
    }
  } else if (record.mode !== "download" && beat.booted) await store(["DEL", hostedJobKey(id)], fetcher)
  const download = record.download
  // Files too large to pack (O2) are never asked for again.
  if (download && download.readyAt === undefined && download.failed === undefined && r2Configured("media")) {
    const key = archiveKey(record.account, id)
    if (beat.packFailed === "too-large") {
      // O2: the work folder packs to more than one upload takes. A download-only session ends at the reaper's next
      // pass and says why; the person's request for a job session's files answers why.
      await updateSessionRecord(
        id,
        (value) =>
          value.download && value.download.readyAt === undefined && value.download.failed === undefined
            ? { ...value, download: { ...value.download, failed: "too-large" as const } }
            : undefined,
        { fetcher, clock },
      )
    } else if (beat.uploaded && next.archiveBytes !== undefined) {
      // The upload is checked against the size it was signed for, which the beat that reports it may leave out.
      const check = await checkUpload(key, next.archiveBytes, now, fetcher)
      if (check === "unknown" && record.mode !== "download") {
        // O1: a check that could not tell is tried again on the next beat. A job session's hostd keeps its copy only
        // while an answer asks for something, so it gets a fresh link, which it leaves unused while it reports the
        // upload. A rejected upload gets no answer: hostd drops the copy, and its next beat, with no size, is asked to
        // pack again.
        answer.upload = await signUpload(record, key, next.archiveBytes, now, fetcher)
      } else if (check === "confirmed") {
        const saved = await updateSessionRecord(
          id,
          (value) =>
            value.download && value.download.readyAt === undefined
              ? { ...value, download: { ...value.download, readyAt: now, bytes: next.archiveBytes } }
              : undefined,
          { fetcher, clock },
        )
        // H1a: Vector pays a download-only session's upload, at most one archive's worth per computer until its
        // disk's deletion date; the nightly egress charge sets these bytes against the computer's reading.
        if (
          record.mode === "download" &&
          saved.download?.readyAt === now &&
          saved.download.bytes === next.archiveBytes
        ) {
          const uploaded = hostedDownloadUploadedKey(record.account, record.computer)
          const total = Number(await store(["INCRBY", uploaded, next.archiveBytes], fetcher))
          const kept = await readDiskDue(record.account, fetcher)
          const due = kept ?? now + Hosted.ENDED_DISK_DAYS * DAY_MS
          await store(["PEXPIRE", uploaded, Math.max(DAY_MS, due - now)], fetcher)
          const waived = Math.max(0, Math.min(next.archiveBytes, ARCHIVE_MAX_BYTES - (total - next.archiveBytes)))
          if (waived > 0) {
            const key = hostedDownloadEgressKey(record.account, record.computer)
            await store(["INCRBY", key, waived], fetcher)
            await store(["PEXPIRE", key, 7 * DAY_MS], fetcher)
          }
          // PR3, O6: the kept disk's retention is charged here, once its files are confirmed, never at the start. A
          // charge that fails leaves the files ready and the disk kept at Vector's cost.
          await chargeDownloadRetention(record, kept, { fetcher, clock }).catch(() => undefined)
        }
      } else if (check === "rejected" && record.mode === "download") {
        // O4: the bucket holds no such object, or one of another size. H1b's hostd takes `pack` answered to a beat
        // that said `uploaded` as that, and packs the disk again and uploads anew. A check that could not tell gets no
        // answer: the next beat, which still reports the upload, checks again.
        answer.pack = true
      }
    } else if (beat.archiveBytes === undefined) {
      // The person asked for the files and the computer holds no packed copy now (WP A54). This beat's own size
      // decides, never one an earlier beat left: a computer that dropped its copy is asked to pack again (O1).
      answer.pack = true
    } else answer.upload = await signUpload(record, key, beat.archiveBytes, now, fetcher)
  }
  if (record.mode === "download") return answer
  for (const hook of heartbeatHooks.values())
    await hook({ record, input, answer, now, fetcher, clock }).catch(() => undefined)
  return answer
}

// ── Status and computers ───────────────────────────────────────────────────────────────────────────────────────────

/**
 * What the person's surfaces show about the cloud computer (`GET /api/hosted/status`): whether it can be used here, what
 * the plan's state lets it do now, the plan's public caps (with the trust ramp), the share of this month's hours used,
 * the live sessions and, while the account's disks are kept for download after its plan ended or no longer includes a
 * cloud computer, the kept disks (`kept`, H1c; `keptDisks`). Shares, counts and times only (P1). Reads the snapshot (no
 * Stripe call while it is fresh, M4).
 */
export async function hostedStatus(account: string, snapshot: EntitlementSnapshot | undefined, options: SessionOptions = {}) {
  const fetcher = options.fetcher ?? fetch
  const clock = options.clock ?? Date.now
  const now = clock()
  const [service, open, suspension] = await Promise.all([
    readSwitch("hosted", fetcher, { now }),
    hostedOpen(account, fetcher),
    readSuspension(account, fetcher),
  ])
  const configured = hostedSessionsConfigured(options)
  const caps = snapshot ? hostedCaps(snapshot, now) : null
  const access = hostedAccess(snapshot, service === "off" ? "stop" : service, now)
  const all = await listHostedSessions(account, fetcher)
  const sessions = all.filter((session) => session.state !== "ended")
  const hours = caps && snapshot ? await hoursUsedShare(snapshot, fetcher, now).catch(() => undefined) : undefined
  // The start's own gates, in `startHostedDownload`'s order: configured, no hold, the switch on and the owner's gate.
  const kept = configured
    ? await keptDisks(account, snapshot, all, open && service === "on" && !suspension, fetcher, now)
    : undefined
  return {
    available: configured && open && service === "on",
    access: suspension ? ("stop" as const) : access,
    ...(suspension ? { onHold: true } : {}),
    ...(caps && snapshot
      ? {
          plan: {
            computers: caps.computers,
            hours: caps.hours,
            jobMinutes: caps.jobMin,
            diskDays: caps.diskDays,
            sizes: [...caps.sizes],
            browser: hostedBrowserAllowed(snapshot, now),
            ...(snapshot.ramp.hostedUntil > now ? { rampUntil: snapshot.ramp.hostedUntil } : {}),
          },
        }
      : {}),
    ...(hours !== undefined ? { hours: { used: hours } } : {}),
    sessions,
    ...(kept ? { kept } : {}),
  }
}

/**
 * The account's kept disks for the status (H1c), or undefined when the screens have nothing to offer about them. They
 * show while the disks have a deletion date still ahead (§4.4) and the media bucket is set, and only for a plan whose
 * files may be downloaded (`requireFilesAllowed`: not frozen, not after a lost dispute, not while closing) that no
 * longer includes a cloud computer. Then `open` when a download-only start could go ahead now as far as the status can
 * tell (`startable`: the start's own gates, and the plan's `final` or `current` answer), `late` when it could but less
 * than a block and an hour is left (`DOWNLOAD_START_MARGIN_MS`), and `closed` otherwise, sent only while some session
 * has packed files to offer: `requestDownload` still gives their link. The money and the lease are the start's to
 * decide (S1). Each computer comes with its preferred session (`Hosted.KeptDisks`); a job session's packed files count,
 * since they are a copy of the same disk (H1a R11), until a later job session starts on that computer. An account being
 * deleted gets none (its tombstone, read only on this path; a tombstone that cannot be read hides the offer too).
 */
async function keptDisks(
  account: string,
  snapshot: EntitlementSnapshot | undefined,
  sessions: Hosted.SessionView[],
  startable: boolean,
  fetcher: typeof fetch,
  now: number,
): Promise<Hosted.KeptDisks | undefined> {
  const access = hostedDownloadAccess(snapshot)
  if (access === "live" || access === "frozen" || access === "closing") return undefined
  if (snapshot?.state === "ended" && snapshot.reason === "disputed") return undefined
  if (!r2Configured("media")) return undefined
  const due = await readDiskDue(account, fetcher)
  if (due === undefined || due <= now) return undefined
  // A download-only start and the file link refuse an account being deleted (`requireFilesAllowed`): offer nothing.
  if (await accountDeleting(account, fetcher).catch(() => true)) return undefined
  // `listHostedSessions` answers live sessions first, then the newest first.
  const disks = (await knownComputers(account, fetcher)).map((computer) => {
    const mine = sessions.filter((session) => session.computer === computer)
    // Files packed before a later job session started on the computer may be older than its disk, so they are not
    // offered; a download-only session leaves the disk as it was.
    const changed = Math.max(0, ...mine.filter((item) => item.mode !== "download").map((item) => item.createdAt))
    const current = mine.filter((item) => item.download?.readyAt === undefined || item.createdAt >= changed)
    const session =
      current.find((item) => item.mode === "download" && item.state !== "ended") ??
      current.find((item) => item.download?.readyAt !== undefined) ??
      current.find((item) => item.mode === "download")
    return { computer, ...(session ? { session } : {}) }
  })
  const mayStart = startable && (access === "final" || access === "current")
  const packed = disks.some((disk) => disk.session?.download?.readyAt !== undefined)
  if (disks.length === 0 || (!mayStart && !packed)) return undefined
  return { state: !mayStart ? "closed" : due - now < DOWNLOAD_START_MARGIN_MS ? "late" : "open", until: due, disks }
}

/**
 * The account's computers: which are running a session, which must be rebuilt before a job starts on them (`rebuild`,
 * H2a: while the image floor is set, on an included computer of a plan that has not ended, whose report is below it;
 * never the generation itself), and when their disks are deleted if a deletion is set.
 */
export async function hostedComputers(account: string, snapshot: EntitlementSnapshot | undefined, options: SessionOptions = {}) {
  const fetcher = options.fetcher ?? fetch
  const clock = options.clock ?? Date.now
  const now = clock()
  const known = await knownComputers(account, fetcher)
  const numbers = new Set(known)
  const caps = snapshot ? hostedCaps(snapshot, now) : null
  for (let n = 1; n <= (caps?.computers ?? 0); n++) numbers.add(n)
  const leases = await readLeases(account, fetcher, now)
  const deletion = Number(await store(["ZSCORE", hostedDiskDueKey(), account], fetcher))
  const floor = hostedMinGeneration()
  // `rebuild` only where a job start would check it: an included computer of a plan that has not ended (H2a). An ended
  // plan's kept disk, or a computer the plan no longer includes, can only be downloaded, so nothing asks to erase it.
  const below =
    typeof floor === "number" && caps !== null && hostedAccess(snapshot, "on", now) !== "stop"
      ? await computersBelow(account, known.filter((computer) => computer <= caps.computers), floor, now, fetcher)
      : new Set<number>()
  return {
    computers: [...numbers]
      .sort((a, b) => a - b)
      .map((computer) => ({
        computer,
        running: leases.has(computer),
        ...(leases.has(computer) ? { session: leases.get(computer)! } : {}),
        included: caps !== null && computer <= caps.computers,
        ...(below.has(computer) ? { rebuild: true as const } : {}),
      })),
    ...(Number.isSafeInteger(deletion) && deletion > 0 ? { disksDeletedAt: deletion } : {}),
  }
}

/** Accounts whose computers' disks are to be deleted, scored by when (§4.4's ended and lost-dispute retention). */
export const hostedDiskDueKey = () => codiumKey("hosted", "disk-due")
/**
 * The deletion date (ms) the subscriber was emailed about (hosted-crons.ts `sendHostedDiskNotice`, P1-10): set once the
 * notice for that date is sent, lapsing a day after it; deleted when the plan comes back and on account deletion (P5).
 */
export const hostedDiskNoticeKey = (account: string) => codiumKey("hosted", "disk-notice", account)

/**
 * The person deletes one of their computers and its saved disk. Refused while a session runs on it. This is also the
 * only rebuild of a computer below the image floor (H2a): its reported generation goes with it, and the next start
 * makes it again from the base snapshot. Nothing deletes a disk for the floor on its own. The packed files of its
 * sessions are copies of the disk, so they go with it as the nightly deletion's do (§4.4, `runHostedNightly`), before
 * the computer leaves the account's list: a bucket that cannot be reached fails the deletion, which is asked again.
 */
export async function eraseHostedComputer(account: string, computer: unknown, options: SessionOptions = {}) {
  const fetcher = options.fetcher ?? fetch
  const clock = options.clock ?? Date.now
  if (typeof computer !== "number" || !Number.isSafeInteger(computer) || computer < 1 || computer > MAX_COMPUTERS)
    throw request("Choose one of your computers.")
  const leases = await readLeases(account, fetcher, clock())
  if (leases.has(computer))
    throw new ApiError(409, "HOSTED_SESSION_RUNNING", "A session is running on this computer. Stop it first.")
  const result = await destroyHostedComputer(account, computer, options)
  // A record that lapsed (its own TTL) can give no link, so its packed files are left to the bucket's own rule.
  const listed = await store(["ZRANGE", hostedSessionsKey(account), 0, -1], fetcher)
  const packed: string[] = []
  for (const id of Array.isArray(listed) ? listed : []) {
    const record = typeof id === "string" ? await readSessionRecord(id, fetcher) : undefined
    if (record?.account === account && record.computer === computer && record.download) packed.push(record.id)
  }
  await deleteArchives(account, packed, { fetcher, clock })
  await markArchivesErased(packed, clock(), { fetcher, clock })
  const name = computerName(account, computer)
  await store(["HDEL", hostedGenerationKey(account), computer], fetcher)
  // H1a's egress waiver and upload count are this disk's: a computer made again under the number starts with neither,
  // and nothing named by the account outlives the computer (P5), its last provider reading included.
  await store(
    ["DEL", hostedDownloadEgressKey(account, computer), hostedDownloadUploadedKey(account, computer)],
    fetcher,
  )
  await store(["SREM", hostedComputersKey(account), computer], fetcher)
  await store(["HDEL", hostedNamesKey(), name], fetcher)
  await store(["HDEL", hostedUsageKey(), name], fetcher)
  return { computer, deleted: result === "deleted" }
}

// ── Errors ─────────────────────────────────────────────────────────────────────────────────────────────────────────

function request(message = "This cloud computer request is not valid.") {
  return new ApiError(400, "HOSTED_REQUEST", message)
}

function notFound() {
  return new ApiError(404, "HOSTED_SESSION_NOT_FOUND", "This cloud computer session was not found.")
}

/** Every computer the plan includes reported an image below the floor (H2a): the numbers only, never a generation. */
function rebuildRequired(computers: number[]) {
  return new ApiError(409, "HOSTED_REBUILD_REQUIRED", "This cloud computer needs to be rebuilt.", {
    detail: { computers },
  })
}

function downloadOnly() {
  return request("This session only gets the computer's files ready to download.")
}

function notRunning(record: SessionRecord) {
  return new ApiError(409, "HOSTED_SESSION_ENDED", "This cloud computer session is not running.", {
    detail: { state: record.state },
  })
}
