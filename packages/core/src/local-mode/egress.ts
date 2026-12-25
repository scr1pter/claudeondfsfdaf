export * as Egress from "./egress"

import { AsyncLocalStorage } from "node:async_hooks"
import { randomUUID } from "node:crypto"
import { isMainThread, threadId } from "node:worker_threads"
import { Context, Effect, Layer } from "effect"
import type { LocalMode } from "@vectordevai/schema/local-mode"
import { makeGlobalNode } from "../effect/app-node"
import { isHelperName } from "../session/helper"
import { EgressAttribution } from "./attribution"
import { LocalCA } from "./ca"
import { EgressLine } from "./line"
import { EgressGuard } from "./guard"
import { EgressLogStore } from "./log-store"
import { LocalPolicy } from "./policy"
import { LocalSources } from "./sources"
import { LocalStartup } from "./startup"

// Written without the DOM lib's RequestInfo and BodyInit, so packages that typecheck core with only node and bun
// types (packages/cloud) accept this file.
type RequestTarget = Parameters<typeof globalThis.fetch>[0]
type RequestBody = NonNullable<RequestInit["body"]>

// Vector Local's egress service: the one place a labelled request is decided, logged and sent. It is process-global
// and takes no session ID; who a request is for travels in EgressAttribution's scope. Every source in the registry has
// one call site that asks `decide` or sends through `fetch` (or EgressHttpClient, which sends through `fetch`), and the
// backstop guard (`backstop()`) decides whatever else connects.
//
// The policy starts as Vector Local off: everything passes and nothing is logged. When anything Vector Local reads at
// start may turn it on (the environment, VECTOR_LOCAL=1, which Vector's children inherit, or a managed or user config
// file: LocalStartup), `backstop` starts it pending instead, before any other module runs: only this computer is
// reachable, for every purpose, until config sets the policy it resolves at start with `resolve` or `configure`. The
// engine's config resolves it synchronously when its module loads, before any layer or startup fetch, and hands each
// later one here as it takes effect (engine config.ts, refreshLocal); the desktop's main process resolves its own from
// the desktop's folders with LocalStartup.policy. From then on every decision reads it. While Vector Local is on, each
// decision is an event: in memory (the last 2,000), on disk when a log directory is configured, and in the counters
// the pane shows.
//
// Zero data retention keeps the same log. It decides model calls, agents' web requests, remote MCP servers and sharing
// at their own call sites, before they send anything, and hands this service only that it is on (`configureZdr`). While
// it is, every request decided here is an event too, with what zero data retention said about it, and a call site that
// refuses one for it logs that with `refused`. It decides nothing here: with Vector Local off every request still goes
// where it went, and the backstop only lists what no call site labelled. A thread starts with it on when the user's
// own settings turn it on (LocalStartup.zdr), so no request goes unlisted before the engine's settings are read. While
// both are off nothing is logged.
//
// Each thread of a process holds its own copy of this state (the TUI's engine thread, a Worker the guard preloaded),
// so the threads keep one between them over a BroadcastChannel, which never leaves the process: the policy set last
// reaches every thread, a Worker starts with the one in effect, and every event reaches every thread's memory and
// counters. Only the thread that configured the log last writes it to disk.

export type Request = {
  /** The registry source making the request (LocalSources). An id the registry does not have is purpose `unknown`. */
  readonly source: string
  readonly url: string | URL
  readonly method?: string
  /** A check the user started themselves, such as Check for updates. */
  readonly manual?: boolean
  readonly tool?: string
  /** A block the user caused, which the app tells them about (coalesced) rather than only listing it. */
  readonly notify?: boolean
  /** The size of the request's body, when it is known before it is sent. */
  readonly bytes?: number
  /** For a browser Vector drives: the page it opened, or something a page loaded, which is not counted as a page. */
  readonly resource?: LocalMode.Event["resource"]
  /** For a model call: what zero data retention said about it, and the provider's name as its owner sees it. */
  readonly zdr?: LocalMode.EventZdr
  readonly provider?: string
}

export type Decided = LocalPolicy.Verdict & {
  readonly purpose: LocalMode.Purpose
  /** The log line, while Vector Local or zero data retention is on. */
  readonly event?: LocalMode.Event
}

export type FetchInit = RequestInit & {
  readonly manual?: boolean
  readonly tool?: string
  /** A proxy of the caller's own (Bun's fetch option); it is granted to this request only. */
  readonly proxy?: string | { readonly url: string }
  readonly zdr?: Request["zdr"]
  readonly provider?: string
}

export type Filter = {
  readonly since?: number
  readonly session?: string
  readonly blocked?: boolean
  /** Only the lines written while this setting was on. */
  readonly setting?: LocalMode.Setting
}

/** Zero data retention as the log needs it: whether it is on, and whether the owner lets agents use the web. */
export type Zdr = { readonly enabled: boolean; readonly web: boolean }

export type LogOptions = { readonly directory: string; readonly retainDays?: number }

/** The fetch a labelled request's hops go through. */
export type Send = (input: RequestTarget, init?: RequestInit) => Promise<Response>

/** One download of a source (`download`): whether a one-time grant answered one of its asks, and whether it is open. */
export type Download = { readonly source: string; granted: boolean; open: boolean }

/** Unlabelled blocks and the blocks a user caused are told once per source in this window. */
export const NOTICE_WINDOW = 10 * 60 * 1000

const ZERO: LocalMode.Carried = { personal: 0, documents: 0, repository: 0 }
/** The tool a search engine's results page is opened for, which the desktop names on its log line. */
export const SEARCH_TOOL = "research_search"
const WEB = new Set<LocalMode.Purpose>(["web-page", "browser", "research-reader", "research-browser"])
const ZDR_OFF: Zdr = { enabled: false, web: false }

type Totals = {
  requests: number
  helper_requests: number
  model_calls: Record<string, number>
  pages: number
  /** The origins reached for web purposes, and those of the pages read, which are not "other hosts". */
  hosts: Set<string>
  pageOrigins: Set<string>
  searches: number
  carried: { personal: number; documents: number; repository: number }
  blocked: Record<string, number>
}

// Which policy is the latest across the threads of a process: a count each `configure` raises past the highest it has
// seen, then the thread's id, so two threads that set one at once agree on which wins.
type Version = readonly [count: number, thread: number]

// What the threads of a process tell each other (see the comment at the top). `log` says the sender now writes the
// log, so a thread that wrote it stops.
type Message =
  | { readonly kind: "policy"; readonly policy: LocalMode.Policy; readonly version: Version; readonly log: boolean }
  | { readonly kind: "zdr"; readonly zdr: Zdr; readonly version: Version }
  | { readonly kind: "ask" }
  | {
      readonly kind: "event"
      readonly event: LocalMode.Event
      readonly notify: boolean
      readonly agent: string | undefined
    }
  | { readonly kind: "erase" }

type State = {
  policy: LocalMode.Policy
  version: Version
  /** Whether this thread's policy was set by config or by another thread, rather than assumed at start. */
  known: boolean
  /** Zero data retention, which has a version of its own; undefined until settings or another thread set it. */
  zdr: Zdr
  zdrVersion?: Version
  channel?: BroadcastChannel
  ring: EgressLogStore.Ring
  /** How many events the ring has taken, which says when what `kept` read from disk no longer joins up with it. */
  logged: number
  /** What `kept` last read from disk, and for which filter. */
  read?: { readonly key: string; readonly at: number; readonly events: Promise<LocalMode.Event[]> }
  log?: LogOptions
  store?: EgressLogStore.Store
  /** Why the log could not be written to disk the last time it was opened. */
  problem?: string
  /** What zero data retention logged before the settings said where the log is; written once it opens. */
  early: LocalMode.Event[]
  /** The writes of a store that was let go, which reads and Erase wait for. */
  writing: Promise<void>
  listeners: Set<(event: LocalMode.Event) => void>
  noticeListeners: Set<(event: LocalMode.Event) => void>
  noticed: Map<string, number>
  /** One-time grants left by source; Infinity for a grant that lasts while this process runs. */
  grants: Map<string, number>
  /** The downloads running now (`download`), which `revoke` reaches. */
  downloads: Set<Download>
  /** Origins a source may read while the owner checks a server there (`checking`), counted by "source origin". */
  checks: Map<string, number>
  totals: Map<string, Totals>
}

// One state per thread, shared by every copy of this module a bundle or a test loads, as the guard reads it.
const KEY = Symbol.for("vector.egress.state")
const CHANNEL = "vector.egress"
const DOWNLOAD = Symbol.for("vector.egress.download")
const holder = globalThis as unknown as { [KEY]?: State; [DOWNLOAD]?: AsyncLocalStorage<Download | undefined> }
const state: State = (holder[KEY] ??= {
  policy: LocalPolicy.OFF,
  version: [0, threadId],
  known: false,
  zdr: ZDR_OFF,
  early: [],
  ring: EgressLogStore.ring(),
  logged: 0,
  writing: Promise.resolve(),
  listeners: new Set(),
  noticeListeners: new Set(),
  noticed: new Map(),
  grants: new Map(),
  downloads: new Set(),
  checks: new Map(),
  totals: new Map(),
})
// The download the code running now belongs to (`within`), shared by every copy of this module like the state.
const running = (holder[DOWNLOAD] ??= new AsyncLocalStorage<Download | undefined>())

export function policy() {
  return state.policy
}

/** Zero data retention as the log last heard it. ZdrState (the engine's) is what decides. */
export function zdr() {
  return state.zdr
}

/** Whether requests are logged at all: while Vector Local or zero data retention is on. */
export function recording() {
  return state.policy.enabled || state.zdr.enabled
}

/** Why the log is kept in memory only, when Vector could not write it to disk. */
export function logProblem() {
  return state.problem
}

/**
 * Holds every request but those to this computer, in every thread of this process, until config sets the policy it
 * resolves. The backstop starts a thread pending itself when the environment turns Vector Local on.
 */
export function pending() {
  return configure(LocalPolicy.PENDING)
}

/**
 * Sets the policy in effect, for every thread of this process, and returns it. With a log directory, the log is
 * written there while Vector Local is on; turning Vector Local off stops writing it and keeps what was written until
 * it is erased. A log directory Vector cannot use (a file in its place, a folder another user owns, a read-only disk)
 * changes nothing else: the policy applies, every event stays in memory, the returned policy's warnings say so, and
 * each later call tries again.
 */
export function configure(next: LocalMode.Policy, options: { readonly log?: LogOptions } = {}) {
  const applied = apply(next, options)
  state.version = [state.version[0] + 1, threadId]
  state.known = true
  post({ kind: "policy", policy: applied, version: state.version, log: options.log !== undefined })
  return applied
}

function apply(next: LocalMode.Policy, options: { readonly log?: LogOptions }) {
  state.policy = next
  if (options.log || !recording()) release()
  if (options.log) state.log = options.log
  const problem = write()
  if (problem && next.enabled) state.policy = { ...next, warnings: [...next.warnings, problem] }
  return state.policy
}

/**
 * Tells the log that zero data retention is on or off, in every thread of this process: the engine's settings do, each
 * time they are read (ZdrState.refresh), and the desktop's main process, which hears it from its engine. The log is
 * written where `configure` last said.
 */
export function configureZdr(next: Zdr) {
  applyZdr(next)
  state.zdrVersion = [(state.zdrVersion?.[0] ?? 0) + 1, threadId]
  post({ kind: "zdr", zdr: next, version: state.zdrVersion })
}

function applyZdr(next: Zdr) {
  state.zdr = next
  if (!recording()) release()
  write()
}

// Opens the log on disk while something is logged and this thread was told where it is. Returns why it could not.
function write() {
  if (!recording() || !state.log || state.store) return undefined
  const opened = openLog(state.log)
  state.problem = typeof opened === "string" ? opened : undefined
  if (typeof opened === "string") return opened
  state.store = opened
  state.early.splice(0).forEach(opened.append)
  return undefined
}

// Stops writing the log here; what was written stays until it is erased.
function release() {
  if (!state.store) return
  state.writing = Promise.all([state.writing, state.store.flush()]).then(() => undefined)
  state.store = undefined
}

/**
 * Joins this thread to the others of its process (see the comment at the top), once, and asks for the policy in
 * effect. The channel never keeps a thread alive.
 */
function join() {
  if (state.channel) return
  const channel = new BroadcastChannel(CHANNEL)
  ;(channel as { unref?: () => void }).unref?.()
  channel.onmessage = (event: { readonly data: unknown }) => receive(event.data as Message)
  state.channel = channel
  post({ kind: "ask" })
}

function post(message: Message) {
  state.channel?.postMessage(message)
}

function receive(message: Message) {
  if (message.kind === "ask") {
    if (state.known) post({ kind: "policy", policy: state.policy, version: state.version, log: false })
    if (state.zdrVersion) post({ kind: "zdr", zdr: state.zdr, version: state.zdrVersion })
    return
  }
  if (message.kind === "event") return remember(message.event, message.notify, message.agent)
  if (message.kind === "erase") {
    state.ring.clear()
    state.read = undefined
    state.totals.clear()
    state.noticed.clear()
    state.early = []
    void state.writing.then(() => state.store?.clear())
    return
  }
  if (message.kind === "zdr") {
    if (state.zdrVersion && !later(message.version, state.zdrVersion)) return
    state.zdrVersion = message.version
    return applyZdr(message.zdr)
  }
  if (!later(message.version, state.version)) return
  state.version = message.version
  state.known = true
  // Another thread writes the log now.
  if (message.log) {
    release()
    state.log = undefined
  }
  apply(message.policy, {})
}

function later(left: Version, right: Version) {
  return left[0] > right[0] || (left[0] === right[0] && left[1] > right[1])
}

/**
 * Resolves the policy from its sources and sets it. The cloud AI hosts a user may not list as a model server are the
 * registry's plus every provider address in `catalog`, the model catalog Vector has.
 */
export function resolve(
  sources: LocalPolicy.Sources & { readonly catalog?: Parameters<typeof LocalSources.cloudHosts>[0] },
  options: { readonly log?: LogOptions } = {},
) {
  const { catalog, ...rest } = sources
  return configure(
    LocalPolicy.resolve({
      ...rest,
      cloudHosts: rest.cloudHosts ?? (catalog ? LocalSources.cloudHosts(catalog) : undefined),
    }),
    options,
  )
}

/** Whether a labelled request may go, and its log line while Vector Local or zero data retention is on. */
export function decide(request: Request): Decided {
  const final = verdict(request)
  return { ...final, event: record(request, final) }
}

/**
 * Whether the labelled requests a caller is about to make may go. Each of them is decided again, and logged, as it is
 * sent, so only a refusal has a line here: nothing is sent after it.
 */
export function ahead(request: Request): Decided {
  const final = verdict(request)
  return final.decision === "allow" ? final : { ...final, event: record(request, final) }
}

function verdict(request: Request) {
  const purpose = LocalSources.get(request.source)?.purpose ?? "unknown"
  const ruled = LocalPolicy.decide(state.policy, {
    purpose,
    url: request.url,
    source: request.source,
    manual: request.manual,
  })
  // A one-time grant answers one ask, or every ask of the download it answered (`download`): a model or tool download,
  // or a manual update check the user confirmed. A server the owner is checking (`checking`) is read where allowing
  // the source would let it be.
  if (ruled.decision === "ask" && answered(request.source))
    return { ...ruled, purpose, decision: "allow" as const, reason: "You allowed this once." }
  if (ruled.decision !== "allow" && ruled.allowable && state.checks.has(checkKey(request.source, request.url)))
    return { ...ruled, purpose, decision: "allow" as const, rule: "allowed-source" as const, reason: CHECKING }
  return { ...ruled, purpose }
}

/**
 * Logs a decision a labelled call site made with a rule of its own, such as the research browsers' proxy refusing a
 * private address, while Vector Local or zero data retention is on.
 */
export function record(request: Request, verdict: LocalPolicy.Verdict) {
  if (!recording()) return undefined
  return push(
    {
      source: request.source,
      purpose: LocalSources.get(request.source)?.purpose ?? "unknown",
      origin: originOf(request.url),
      method: request.method ?? "GET",
      verdict,
      tool: request.tool,
      bytes: request.bytes,
      resource: request.resource,
      zdr: request.zdr,
      provider: request.provider,
    },
    request.notify,
  )
}

/**
 * Logs a request zero data retention refused before anything was sent, while it is on. `why.reason` is what the person
 * is told, and `why.refusal` the route rules' reason for a model call. A request with no address Vector could work out
 * is logged as going to an unknown place.
 */
export function refused(
  request: Omit<Request, "url" | "zdr" | "notify"> & { readonly url?: string | URL },
  why: { readonly reason: string; readonly refusal?: string },
) {
  if (!state.zdr.enabled) return undefined
  const url = request.url !== undefined && URL.canParse(String(request.url)) ? request.url : "unknown"
  return record(
    {
      ...request,
      url,
      zdr: {
        decision: "block",
        rule: "refused",
        reason: why.reason,
        ...(why.refusal === undefined ? {} : { refusal: why.refusal }),
      },
    },
    {
      decision: "block",
      rule: "zero-data-retention",
      class: LocalPolicy.classify(state.policy, url),
      reason: why.reason,
      allowable: false,
    },
  )
}

/** Lets the next ask from `source` through once, or every one while this process runs. */
export function grant(source: string, options: { readonly once: boolean } = { once: true }) {
  const left = state.grants.get(source) ?? 0
  state.grants.set(source, options.once ? left + 1 : Number.POSITIVE_INFINITY)
}

/** Whether a grant is waiting to answer `source`'s next ask. */
export function granted(source: string) {
  return (state.grants.get(source) ?? 0) > 0
}

/** Takes back what `grant` let through for `source`, so its next ask asks again, in a download running now too. */
export function revoke(source: string) {
  state.grants.delete(source)
  state.downloads.forEach((item) => {
    if (item.source === source) item.granted = false
  })
}

/**
 * Opens one download of `source`, which may take several requests and redirects (a model's files, a release asset
 * GitHub sends on to its asset host, an install's registry and git host). The asks made `within` it are its own: a
 * one-time grant that answers one of them answers every later one until it is closed, so one Allow once lets the whole
 * download through, and only that download. Another download of `source` running at the same time asks for itself.
 */
export function download(source: string): Download {
  const opened = { source, granted: false, open: true }
  state.downloads.add(opened)
  return opened
}

/** Closes a download `download` opened: an ask still made within it asks again. */
export function close(opened: Download) {
  opened.open = false
  opened.granted = false
  state.downloads.delete(opened)
}

/** Runs `run` within `opened`, or within no download, whatever it runs in now. */
export function within<T>(opened: Download | undefined, run: () => T): T {
  return running.run(opened, run)
}

/** Runs `run` as one download of `source` (see `download`), closed once it settles. */
export function downloading<T>(source: string, run: () => Promise<T>): Promise<T> {
  const opened = download(source)
  return within(opened, () => Promise.resolve().then(run)).finally(() => close(opened))
}

/**
 * Lets `source`'s requests to `origin` through while `run` runs, where allowing the source would let them through:
 * Add server reading a server the owner typed in before it is on the list. A request Vector Local refuses whatever
 * the user allows (an internet server with Web access None, a source that is not allowable) stays refused, every
 * request is still decided and logged, and no other origin is let through.
 */
export function checking<T>(source: string, origin: string | URL, run: () => Promise<T>): Promise<T> {
  const key = checkKey(source, origin)
  state.checks.set(key, (state.checks.get(key) ?? 0) + 1)
  const done = () => {
    const left = (state.checks.get(key) ?? 1) - 1
    if (left > 0) return void state.checks.set(key, left)
    state.checks.delete(key)
  }
  return Promise.resolve().then(run).finally(done)
}

/**
 * Sends one labelled request: every hop is decided and logged before it is made, the way `decide` does, and runs with
 * only that hop's destinations granted. A model call (purpose inference) never follows a redirect. A blocked hop, or
 * one that would need the user's answer, rejects with EgressBlocked; the user's answer comes back as `grant` or
 * `manual`. `send` is the fetch each hop goes through: the global one unless the caller has its own, such as a fetch
 * pinned to the addresses it checked.
 */
export async function fetch(
  source: string,
  input: RequestTarget,
  init: FetchInit = {},
  send: Send = (target, options) => globalThis.fetch(target, options),
): Promise<Response> {
  const { manual, tool, zdr, provider, ...rest } = init
  // Under Bun, a company's certificate authorities go with each request (LocalCA), Local on or off.
  const options = LocalCA.request(rest)
  if (!recording()) return send(input, options)
  // Zero data retention alone lists each hop, and changes how a request is sent in one way: a model call follows no
  // redirect, since what covers it is an agreement or a server checked for the address it is sent to.
  const local = state.policy.enabled
  const inference = (LocalSources.get(source)?.purpose ?? "unknown") === "inference"
  const mode = inference ? "error" : (options.redirect ?? (input instanceof Request ? input.redirect : "follow"))
  const first = mode === "follow" ? await EgressGuard.followedHop(input, options) : EgressGuard.firstHop(input, options)
  const hop = async (url: URL, current: EgressGuard.Hop, count: number): Promise<Response> => {
    const request = { source, url, method: current.method, manual, tool, bytes: bodySize(current.body), zdr, provider }
    // A request for this computer or your network, such as a local model's prompt, never goes through a proxy: it
    // goes direct, or, under Bun, is refused when the proxy environment would still carry it.
    if (local) EgressGuard.direct(url.hostname)
    if (local && EgressGuard.carried(url, options.proxy)) {
      const refused = proxyRefusal(url)
      record(request, refused)
      throw new EgressGuard.EgressBlocked(url.hostname, "fetch", refused.rule, refused.reason)
    }
    const decided = decide(request)
    if (decided.decision !== "allow")
      throw new EgressGuard.EgressBlocked(url.hostname, "fetch", decided.rule, decided.reason)
    const grants = EgressGuard.destinations(url, {
      proxy: options.proxy,
      exempt: decided.class === "listed" && LocalPolicy.exempt(state.policy, url),
    })
    const response = await EgressAttribution.granted({ source, purpose: decided.purpose, grants }, () =>
      send(count === 0 ? input : url, count === 0 ? { ...options, redirect: "manual" } : current),
    )
    const next = mode === "manual" ? undefined : EgressGuard.redirectTarget(response, url)
    if (!next) {
      if (count > 0) Object.defineProperty(response, "redirected", { value: true })
      return response
    }
    await response.body?.cancel()
    if (mode === "error")
      throw new TypeError(
        inference
          ? `${url.origin} answered a model call with a redirect, which Vector does not follow.`
          : `${url.origin} answered with a redirect, and this request follows none.`,
      )
    if (count >= EgressGuard.MAX_REDIRECTS)
      throw new TypeError(`Too many redirects: more than ${EgressGuard.MAX_REDIRECTS}.`)
    return hop(next, EgressGuard.redirectHop(current, response.status, url, next), count + 1)
  }
  return hop(new URL(input instanceof Request ? input.url : String(input)), first, 0)
}

/** The events in memory, oldest first. */
export function events(filter: Filter = {}) {
  return state.ring.list().filter((event) => matches(event, filter))
}

/**
 * The latest events with those on disk, oldest first: what was logged before this process started too, which `events`
 * does not know. At most as many as the ring holds.
 */
export async function kept(filter: Filter = {}) {
  const key = JSON.stringify([filter.since, filter.session, filter.blocked, filter.setting])
  // The view reads the log every few seconds. What is on disk is read once, and again only when the ring has turned
  // over since, so that no event falls between the two.
  if (state.read?.key !== key || state.logged - state.read.at >= EgressLogStore.RING_SIZE)
    state.read = { key, at: state.logged, events: onDisk(filter) }
  const disk = await state.read.events
  const recent = events(filter)
  const known = new Set(recent.map((event) => event.id))
  return [...disk.filter((event) => !known.has(event.id)), ...recent]
    .toSorted((a, b) => a.time - b.time)
    .slice(-EgressLogStore.RING_SIZE)
}

async function onDisk(filter: Filter) {
  const store = await stored()
  if (!store) return []
  return (
    store
      .latest({
        limit: EgressLogStore.RING_SIZE,
        keep: (event) => matches(event, filter),
        // A session's ID as a line writes it, so the lines of every other session are not decoded.
        holding: filter.session === undefined ? undefined : JSON.stringify(filter.session),
      })
      // A folder that was removed keeps nothing, and the ring still has this run's.
      .catch(() => [])
  )
}

/** Every event on disk, for Export; the events in memory when no log directory is configured. */
export async function exported(filter: Filter = {}) {
  const store = await stored()
  if (!store) return events(filter)
  const all = await store.read({ since: filter.since })
  return all.filter((event) => matches(event, filter))
}

// The log on disk, once the writes of a store that was let go are done; undefined when there is none Vector can use.
async function stored() {
  await state.writing
  const opened = state.store ?? (state.log ? openLog(state.log) : undefined)
  return typeof opened === "string" ? undefined : opened
}

function matches(event: LocalMode.Event, filter: Filter) {
  return (
    (filter.since === undefined || event.time >= filter.since) &&
    (filter.session === undefined || event.session_id === filter.session || event.root_session_id === filter.session) &&
    (filter.blocked === undefined || (event.decision !== "allow") === filter.blocked) &&
    (filter.setting === undefined || EgressLine.settings(event).includes(filter.setting))
  )
}

/** Erases the log: memory, counters and files, in every thread of this process. */
export async function erase() {
  state.ring.clear()
  state.read = undefined
  state.totals.clear()
  state.noticed.clear()
  state.early = []
  post({ kind: "erase" })
  await (await stored())?.clear()
}

/**
 * Vector Local's counters for one session (helpers roll into the session that launched them, and have their own), or
 * for the process: what it decided while it was on. A request only zero data retention decided is in the log and not
 * here.
 */
export function summary(sessionID?: string): LocalMode.Summary {
  const totals = state.totals.get(sessionID ?? "*")
  if (!totals)
    return {
      requests: 0,
      helper_requests: 0,
      model_calls: {},
      pages: 0,
      hosts: 0,
      searches: 0,
      carried: ZERO,
      blocked: {},
    }
  return {
    requests: totals.requests,
    helper_requests: totals.helper_requests,
    model_calls: { ...totals.model_calls },
    pages: totals.pages,
    hosts: [...totals.hosts].filter((origin) => !totals.pageOrigins.has(origin)).length,
    searches: totals.searches,
    carried: { ...totals.carried },
    blocked: { ...totals.blocked },
  }
}

/** Every event as it is recorded. Returns the function that stops listening. */
export function subscribe(listener: (event: LocalMode.Event) => void) {
  state.listeners.add(listener)
  return () => {
    state.listeners.delete(listener)
  }
}

/**
 * The blocks the user is told about: requests no call site labelled, and blocks the user caused, at most once per
 * source per NOTICE_WINDOW. Expected blocks are only listed. Returns the function that stops listening.
 */
export function notices(listener: (event: LocalMode.Event) => void) {
  state.noticeListeners.add(listener)
  return () => {
    state.noticeListeners.delete(listener)
  }
}

/**
 * Records an event made elsewhere, such as the desktop's own windows. The desktop records them only while it applies
 * Vector Local, so they are kept whatever this process's own policy says: in memory, and in the log file while it is
 * open here.
 */
export function report(event: LocalMode.Event) {
  remember(event, false)
  post({ kind: "event", event, notify: false, agent: undefined })
}

/**
 * Installs the backstop guard for this thread with this service's policy and log. Strict mode (tests, in a source
 * checkout only, never with Vector Local on: EgressGuard.strictFromEnvironment) installs the strict guard instead.
 * Nothing happens when a guard is already installed. When anything Vector Local reads at start may turn it on, the
 * policy starts pending until config resolves it. A Worker the guard started (guard-worker.ts) starts with the policy
 * its parent handed it instead, and every thread then keeps the policy the others set; one a sealed thread started is
 * sealed.
 */
export function backstop() {
  if (EgressGuard.installed()) return undefined
  // Only a Worker the guard started reads what it was handed from its environment (EgressGuard.handed); a value
  // inherited from anywhere else is dropped, and neither is passed on to a child process.
  const handed = EgressGuard.handed()
  start(handed && "policy" in handed ? handed : undefined)
  // The test variables mean nothing once Vector Local may be on, from any source it reads at start.
  const strict = EgressGuard.strictFromEnvironment(process.env, undefined, state.policy.enabled)
  if (strict)
    return EgressGuard.installStrict({
      names: strict.names,
      // A worker, or a process a strict parent started, reaches the parent's proxy through the environment.
      proxy: isMainThread && !strict.proxy,
      parentProxy: strict.proxy,
    })
  // A Worker started in a sealed thread (the brain's reader) is sealed too: any connection off this computer fails.
  if (handed && "sealed" in handed) return EgressGuard.installStrict({ proxy: false, throws: false })
  join()
  return EgressGuard.install({ policy, zdr, record: recordAttempt })
}

// The policy a thread starts with: the one its parent handed it, which the environment can only tighten, or pending
// when anything Vector Local reads at start may turn it on (LocalStartup). Zero data retention starts as its parent had
// it, or as the user's own settings say.
function start(handed: { readonly policy: LocalMode.Policy; readonly zdr?: Zdr } | undefined) {
  if (!state.zdrVersion) state.zdr = handed?.zdr ?? LocalStartup.zdr()
  const floor = LocalPolicy.resolve({ env: process.env }).enabled
  if (handed && (handed.policy.enabled || !floor)) {
    state.policy = handed.policy
    state.known = true
    return
  }
  if (!state.policy.enabled && (floor || LocalStartup.enabled())) state.policy = LocalPolicy.PENDING
}

// A connection the guard decided itself. A refusal of a request the guard had allowed (a name that resolved outside
// where it said it was, or one a proxy would still carry) keeps the label of the request that made it; anything else
// is unlabelled.
function recordAttempt(recorded: EgressGuard.Recorded) {
  const labelled =
    recorded.verdict.rule === "resolved-outside" || recorded.verdict.rule === "proxy-environment"
      ? recorded.scope
      : undefined
  const attempt = recorded.attempt
  push({
    source: labelled?.source ?? "unlabelled",
    purpose: labelled?.purpose ?? "unknown",
    origin: attempt.url ?? `${attempt.host.includes(":") ? `[${attempt.host}]` : attempt.host}:${attempt.port ?? ""}`,
    method: attempt.method ?? (attempt.kind === "fetch" || attempt.kind === "http" ? "GET" : "CONNECT"),
    verdict: recorded.verdict,
    frame: recorded.frame,
  })
}

function push(
  input: {
    readonly source: string
    readonly purpose: LocalMode.Purpose
    readonly origin: string
    readonly method: string
    readonly verdict: LocalPolicy.Verdict
    readonly tool?: string
    readonly frame?: string
    readonly bytes?: number
    readonly resource?: LocalMode.Event["resource"]
    readonly zdr?: LocalMode.EventZdr
    readonly provider?: string
  },
  notify = false,
) {
  const scope = EgressAttribution.current()
  const local = state.policy.enabled
  const said = state.zdr.enabled ? (input.zdr ?? passed(input)) : undefined
  // The line reads as the setting that decided it: zero data retention when it refused the request, or when it let
  // through one Vector Local was off for. A rule of a call site's own, such as a research browser's, keeps its words.
  const verdict =
    said && (said.decision === "block" || (!local && input.verdict.decision === "allow"))
      ? { decision: said.decision, rule: "zero-data-retention" as const, reason: said.reason }
      : input.verdict
  const event: LocalMode.Event = {
    id: randomUUID(),
    time: Date.now(),
    source: input.source,
    purpose: input.purpose,
    class: input.verdict.class,
    origin: input.origin,
    method: input.method.toUpperCase(),
    // What came back is not known when a request is decided, so only what it sends is counted.
    ...(input.bytes !== undefined ? { bytes_out: input.bytes } : {}),
    decision: verdict.decision,
    rule: verdict.rule,
    reason: verdict.reason,
    ...(scope?.sessionID ? { session_id: scope.sessionID } : {}),
    ...(scope?.rootID || scope?.sessionID ? { root_session_id: scope.rootID ?? scope.sessionID } : {}),
    ...(input.tool ? { tool: input.tool } : {}),
    carried: scope?.carried ?? ZERO,
    ...(input.frame ? { frame: input.frame } : {}),
    ...(input.resource ? { resource: input.resource } : {}),
    ...(said ? { zdr: said, settings: local ? ["local" as const, "zdr" as const] : ["zdr" as const] } : {}),
    ...(said && input.provider ? { provider: input.provider } : {}),
    ...(said && input.purpose === "inference" && scope?.agent ? { agent: scope.agent } : {}),
  }
  const told = notify || (event.decision !== "allow" && event.source === "unlabelled")
  remember(event, told, scope?.agent)
  post({ kind: "event", event, notify: told, agent: scope?.agent })
  return event
}

function remember(event: LocalMode.Event, notify: boolean, agent?: string) {
  state.ring.push(event)
  state.logged += 1
  state.store?.append(event)
  if (!state.store && !state.known && event.zdr) state.early = [...state.early, event].slice(-EgressLogStore.RING_SIZE)
  // The counters are Vector Local's, so what only zero data retention decided is not in them.
  if (EgressLine.decidedBy(event).includes("local"))
    new Set(["*", event.root_session_id ?? "*", event.session_id ?? "*"]).forEach((key) => count(key, event, agent))
  state.listeners.forEach((listener) => listener(event))
  if (!notify || event.decision === "allow") return
  const last = state.noticed.get(event.source)
  if (last !== undefined && event.time - last < NOTICE_WINDOW) return
  state.noticed.set(event.source, event.time)
  state.noticeListeners.forEach((listener) => listener(event))
}

function count(key: string, event: LocalMode.Event, agent: string | undefined) {
  const totals =
    state.totals.get(key) ??
    state.totals
      .set(key, {
        requests: 0,
        helper_requests: 0,
        model_calls: {},
        pages: 0,
        hosts: new Set(),
        pageOrigins: new Set(),
        searches: 0,
        carried: { ...ZERO },
        blocked: {},
      })
      .get(key)!
  totals.requests += 1
  if (agent && isHelperName(agent)) totals.helper_requests += 1
  if (event.decision !== "allow") {
    totals.blocked[event.source] = (totals.blocked[event.source] ?? 0) + 1
    return
  }
  if (event.purpose === "inference") totals.model_calls[event.origin] = (totals.model_calls[event.origin] ?? 0) + 1
  // A search is a search engine's results page the research browser opened for research_search (the desktop labels
  // it with the tool), or a request to a search server, as an earlier version logged one.
  const search = event.purpose === "web-search" || (event.tool === SEARCH_TOOL && event.resource === "page")
  if (search) totals.searches += 1
  if (WEB.has(event.purpose)) {
    // What a page loaded (an image, a script, a frame) is another host it reached, not a page read; a page's own
    // origin, and a search's, is not one of the other hosts.
    if (event.resource !== "subresource" && !search) totals.pages += 1
    if (event.resource !== "subresource") totals.pageOrigins.add(event.origin)
    totals.hosts.add(event.origin)
  }
  totals.carried.personal += event.carried.personal
  totals.carried.documents += event.carried.documents
  totals.carried.repository += event.carried.repository
}

// What zero data retention says about a request no call site checked for it. It stops none of these.
function passed(input: { readonly purpose: LocalMode.Purpose; readonly origin: string }): LocalMode.EventZdr {
  if (input.purpose === "unknown") return { decision: "allow", rule: "unlabelled", reason: ZDR_UNLABELLED }
  if (input.purpose === "inference")
    return URL.canParse(input.origin) && LocalPolicy.loopback(new URL(input.origin).hostname)
      ? { decision: "allow", rule: "this-computer", reason: ZDR_THIS_COMPUTER }
      : { decision: "allow", rule: "unchecked", reason: ZDR_UNCHECKED }
  if (state.zdr.web && (WEB.has(input.purpose) || input.purpose === "mcp"))
    return { decision: "allow", rule: "web-allowed", reason: ZDR_WEB }
  return { decision: "allow", rule: "not-a-model-call", reason: ZDR_NOT_A_MODEL_CALL }
}

function proxyRefusal(url: URL): LocalPolicy.Verdict {
  return {
    decision: "block",
    rule: "proxy-environment",
    class: LocalPolicy.classify(state.policy, url),
    reason: EgressGuard.PROXY_LOCAL,
    allowable: false,
  }
}

// A body's size in bytes when it is known without reading it: text, bytes, a Blob or form fields.
function bodySize(body: RequestBody | null | undefined) {
  if (typeof body === "string") return Buffer.byteLength(body)
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return body.byteLength
  if (body instanceof Blob) return body.size
  if (body instanceof URLSearchParams) return Buffer.byteLength(body.toString())
  return undefined
}

// The network log on disk, or why Vector cannot use its folder: opening it makes the folder and sets it to 0700
// synchronously, which throws for a file in its place, a folder another user owns or a read-only disk.
function openLog(log: LogOptions): EgressLogStore.Store | string {
  try {
    return EgressLogStore.open(log)
  } catch (error) {
    const code = error instanceof Error && "code" in error && typeof error.code === "string" ? ` (${error.code})` : ""
    return `Vector could not write its network log in ${log.directory}${code}, so it keeps this session's log in memory only. It tries again the next time it reads its settings.`
  }
}

const CHECKING = "You asked Vector to read this server."
/** Why zero data retention lets a model call to a server on this computer go. */
export const ZDR_THIS_COMPUTER = "This model server runs on this computer."
const ZDR_UNCHECKED = "This model call didn't go through zero data retention's check."
const ZDR_WEB = "You let agents use the web."
const ZDR_NOT_A_MODEL_CALL = "This isn't a model call, so it goes through."
const ZDR_UNLABELLED = "No part of Vector named this request. Zero data retention lists it and lets it through."

function checkKey(source: string | undefined, input: string | URL) {
  return `${source ?? ""} ${originOf(input)}`
}

// Whether the user answered an ask of `source`: a one-time grant left, or one that answered an earlier ask of the open
// download of `source` this ask is made within. Another download's grant never answers it.
function answered(source: string) {
  const now = running.getStore()
  const current = now?.source === source && now.open ? now : undefined
  if (current?.granted) return true
  if (!take(source)) return false
  if (current) current.granted = true
  return true
}

function take(source: string) {
  const left = state.grants.get(source) ?? 0
  if (left <= 0) return false
  state.grants.set(source, left - 1)
  return true
}

function originOf(input: string | URL) {
  const text = String(input)
  if (!URL.canParse(text)) return "unknown"
  const url = new URL(text)
  return LocalPolicy.origin(url) ?? `${url.protocol}//${url.host}`
}

export interface Interface {
  readonly policy: () => Effect.Effect<LocalMode.Policy>
  readonly decide: (request: Request) => Effect.Effect<Decided>
  readonly fetch: (
    source: string,
    input: RequestTarget,
    init?: FetchInit,
  ) => Effect.Effect<Response, EgressGuard.EgressBlocked | Error>
  readonly grant: (source: string, options?: { readonly once: boolean }) => Effect.Effect<void>
  readonly events: (filter?: Filter) => Effect.Effect<readonly LocalMode.Event[]>
  readonly summary: (rootID?: string) => Effect.Effect<LocalMode.Summary>
  readonly subscribe: (listener: (event: LocalMode.Event) => void) => Effect.Effect<() => void>
}

export class Service extends Context.Service<Service, Interface>()("@vector/Egress") {}

export const layer = Layer.succeed(
  Service,
  Service.of({
    policy: () => Effect.sync(policy),
    decide: (request) => Effect.sync(() => decide(request)),
    fetch: (source, input, init) =>
      Effect.tryPromise({
        try: () => fetch(source, input, init),
        catch: (cause) =>
          cause instanceof EgressGuard.EgressBlocked || cause instanceof Error ? cause : new Error(String(cause)),
      }),
    grant: (source, options) => Effect.sync(() => grant(source, options)),
    events: (filter) => Effect.sync(() => events(filter)),
    summary: (rootID) => Effect.sync(() => summary(rootID)),
    subscribe: (listener) => Effect.sync(() => subscribe(listener)),
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [] })
