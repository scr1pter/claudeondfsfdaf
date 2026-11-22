import { ENABLED_SOURCES, type RunSource } from "../../../../packages/schema/src/codium-run-trigger.js"
import {
  ACCOUNT_ID_PATTERN,
  ACTIONS_JOB_PROMPT,
  JOB_ID_PATTERN,
  PLATFORMS,
  isRepositoryName,
  type PlatformId,
} from "../../../../packages/schema/src/everywhere.js"
import type { SwitchState } from "../../../../packages/schema/src/everywhere-policy.js"
import type { RepoBinding, WorkflowMode } from "../../cloud-agents-binding.js"
import type { listCloudRuns, RunEnd, RunSettleListener, RunStartListener } from "../../cloud-agents-runs.js"
import type { prepareCloudRun } from "../../cloud-agents-start.js"
import type { GithubIdentity, GithubOidcPurpose } from "../../github-oidc.js"
import { ApiError } from "../../http.js"
import { persistentStore } from "../../persistent-store.js"
import type { GithubHandoffBinding, GithubHandoffIdentity } from "../github/adapter.js"
import type { ActionsOutcome, ActionsRunEnd, JobRecord, JobsContext } from "../jobs.js"
import { everywhereKeys } from "../keys.js"
import type { Ports, PreparedDispatch, Repository } from "../ports.js"
import { getValue, type Store } from "../store.js"

/*
 * VE-30a (contract 3.4 step 6, 3.6, E8, E11): the Actions route's ports over @vector. A failed read or a refused step
 * answers no Actions route, and nothing here logs. @vector's modules load on first use, so a platform intake does not
 * load the App, its JWT library or the binding store at cold start. This module writes no `ticket:` link: dispatchJob
 * writes it under the job's guards just before its fenced transition (jobs.ts). A dispatch abandoned before dispatchJob
 * leaves none; one whose fenced transition loses leaves a link to a cancelled ticket until the body ends, which is
 * harmless: the start hook (startDispatched) takes a ticket only for a job that is `dispatched` with that hash.
 *
 * VE-30b (EV-30, R-A2, R-A3): the listeners on @vector's run hooks (`createRunHooks`, registered by run-hooks.ts) and
 * the cron's reader of how an overdue run ended (`createActionsRunEnd`). Neither ever holds a store that can write
 * @vector's records: the listeners hold Vector everywhere's store, and the reader only lists runs. The live mode reader
 * (`createLiveMode`, EV-30) reads the workflow through the App and waits on EVERYWHERE_BODY_MIN_CLI (EV-28).
 *
 * VE-31 (EV-31, R-A5): the GitHub handoff's binding port and verifier (`createHandoffBinding`, `createHandoffVerifier`).
 *
 * EV-19: the repository port. A mapped or named `owner/name` resolves only to a binding the installation's connector
 * holds in @vector (the bind proved the binder's write access), read live with the App's single-repository token, which
 * checks the installation and the binder's access again on every read. `shared` is false only for a live "private".
 */

export type CloudPortsDeps = {
  /** @vector's store, for the binding read and prepareCloudRun's ticket. Default: persistentStore. */
  readonly store?: typeof persistentStore
  /**
   * The live read with the App's single-repository token: github-app.ts attachmentRepository. GitHub's `private` is
   * also true for an internal repository, so only a `visibility` of "private" is private; the helper answers that field
   * only when GitHub names one of its three words, and a repository it does not call public with no such field reads
   * "internal" (not private).
   */
  readonly app?: {
    readonly attachmentRepository: (
      binding: RepoBinding,
    ) => Promise<{ readonly publicRepository: boolean; readonly visibility?: string }>
    /**
     * EV-30: github-app.ts workflowMode, the live mode of `.github/workflows/vector.yml` on the default branch and the
     * CLI version it pins. Optional, so an attachment-only stand-in still fits; absent, no mode is read.
     */
    readonly workflowMode?: (
      binding: RepoBinding,
    ) => Promise<{ readonly mode: WorkflowMode; readonly cli?: string } | undefined>
  }
  /** Default: prepareCloudRun (R-A1). */
  readonly prepare?: typeof prepareCloudRun
  /**
   * The live mode read. "codium" means the workflow is in Codium mode by workflowModeOf's rule (github-app.ts) and its
   * pinned CLI reads the job body (EV-28); anything else, or a failed read, is no Actions route. Default (EV-30):
   * `createLiveMode` over the App's workflowMode, installed only while EVERYWHERE_BODY_MIN_CLI (or a test's
   * `minimumCli`) is set. Without a reader there is no prepareCloud.
   */
  readonly liveMode?: (binding: RepoBinding) => Promise<WorkflowMode | undefined>
  /** Tests only: stands in for EVERYWHERE_BODY_MIN_CLI, which production leaves unset until a release exists. */
  readonly minimumCli?: string
  /** Default: ENABLED_SOURCES, which reserves slack, linear and jira until the owner says yes (R-C8/R-A8). */
  readonly sources?: ReadonlySet<RunSource>
}

/**
 * EV-28/EV-30: the oldest published CLI whose agent phase reads an everywhere job's body by reference. Releases are the
 * owner's and none carries it yet, so it is unset: the default live mode reader is not installed, `createLiveMode`
 * answers no mode, and the Actions route fails closed. Setting it to that release's `major.minor.patch` is a one-line
 * follow-up (docs/vector/build/v2-p0/everywhere-repository-port.md, owner items).
 */
export const EVERYWHERE_BODY_MIN_CLI = undefined as string | undefined

/**
 * EV-30: the live mode reader over the App's workflowMode. "codium" only for a Codium workflow whose pinned CLI is at
 * least the minimum; "own-key" for an own-key one; none while the minimum is unset (no read at all), for a binding with
 * no installation, a Codium file with no single plain pin or an older one, an App with no workflowMode, or a failed read.
 */
export function createLiveMode(deps: Pick<CloudPortsDeps, "app" | "minimumCli"> = {}) {
  const minimum = deps.minimumCli ?? EVERYWHERE_BODY_MIN_CLI
  return async (binding: RepoBinding): Promise<WorkflowMode | undefined> => {
    const app = deps.app ?? defaultApp
    if (minimum === undefined || !binding.installationId || !app.workflowMode) return undefined
    const read = await app.workflowMode(binding).catch(() => undefined)
    if (read?.mode !== "codium") return read?.mode
    return read.cli !== undefined && cliAtLeast(read.cli, minimum) ? "codium" : undefined
  }
}

export function createCloudPorts(
  deps: CloudPortsDeps = {},
): Pick<Ports, "cloudSource" | "binding" | "visibility" | "repository" | "prepareCloud"> {
  const sources = deps.sources ?? ENABLED_SOURCES
  // EV-30: the App's live mode read, only once a pinned-CLI minimum exists; until then there is no reader, so no
  // prepareCloud and no read per dispatch.
  const liveMode =
    deps.liveMode ?? ((deps.minimumCli ?? EVERYWHERE_BODY_MIN_CLI) === undefined ? undefined : createLiveMode(deps))
  // Jira has no Actions route whatever the sources say (EV-30): a Jira job must end before 50 minutes from intake
  // (4.4), and an Actions run takes @vector's plan limit, up to 120 minutes.
  const cloudSource = (platform: PlatformId) => platform !== "github" && platform !== "jira" && sources.has(platform)
  const ports = {
    cloudSource,
    binding: async (repositoryId: number) => {
      const binding = await currentBinding(repositoryId, deps.store)
      if (!binding) return undefined
      return {
        account: binding.account,
        appInstalled: binding.installationId !== undefined,
        codiumMode: binding.workflowMode === "codium",
      }
    },
    visibility: async (repositoryId: number) => {
      const binding = await currentBinding(repositoryId, deps.store)
      return binding && liveVisibility(binding, deps.app)
    },
    // EV-19: never rejects. An unknown or another account's name, a suspended binding, one with no installation, a
    // failed store or App read, and a module that fails to load all answer none, so the trigger asks for a repository.
    repository: async (fullName: string, scope: { readonly connector: string }): Promise<Repository | undefined> => {
      if (!isRepositoryName(fullName) || !ACCOUNT_ID_PATTERN.test(scope.connector)) return undefined
      const folded = fullName.toLowerCase()
      const bindings = await connectorBindings(scope.connector.toLowerCase(), deps.store).catch(() => undefined)
      const binding = bindings?.find((entry) => entry.repository.toLowerCase() === folded)
      if (!binding || binding.suspended || !binding.installationId) return undefined
      const id = Number(binding.repositoryId)
      if (!Number.isSafeInteger(id) || id <= 0) return undefined
      const visibility = await liveVisibility(binding, deps.app)
      if (visibility === undefined) return undefined
      // The binding's own spelling, whatever case the mapping or the command used.
      return { id, fullName: binding.repository, shared: visibility !== "private" }
    },
  }
  // Absent until a platform is an enabled run source and the mode is read live, so routing reads no binding.
  if (!liveMode || !PLATFORMS.some(cloudSource)) return ports
  return {
    ...ports,
    prepareCloud: async (input) => {
      if (
        !cloudSource(input.source) ||
        input.bodyReference !== input.jid ||
        !JOB_ID_PATTERN.test(input.jid) ||
        !ACCOUNT_ID_PATTERN.test(input.sponsor)
      )
        return undefined
      const binding = await currentBinding(input.repositoryId, deps.store)
      if (!binding || binding.workflowMode !== "codium" || binding.account !== input.sponsor.toLowerCase())
        return undefined
      // Read before the ticket is issued: a public, internal or unread repository never takes a platform job (E11). A
      // binding with no installation has no read, so it never counts as private.
      if ((await liveVisibility(binding, deps.app)) !== "private") return undefined
      // The stored mode is a bind-time snapshot (EV-26); only the live read decides.
      if ((await liveMode(binding).catch(() => undefined)) !== "codium") return undefined
      const prepared = await (deps.prepare ?? defaultPrepare)(
        {
          source: input.source,
          account: binding.account,
          requestedBy: input.requestedBy,
          target: { kind: "github-run", repositoryId: input.repositoryId },
          prompt: `${ACTIONS_JOB_PROMPT}${input.jid}`,
          purpose: "task",
          jobId: input.jid,
        },
        { store: deps.store ?? persistentStore },
      ).catch(() => undefined)
      if (!prepared?.ok) return undefined
      return {
        ticketHash: prepared.ticketHash,
        // The router ignores a failed commit, and the 900 s start rule ends the job. Only the reason code is kept.
        commit: async () => {
          const sent = await prepared.dispatch()
          if (!sent.ok) throw new Error(sent.reason)
        },
        cancel: async () => {
          await prepared.cancel()
        },
      } satisfies PreparedDispatch
    },
  }
}

/**
 * The GitHub handoff's binding port, wired by runtime.ts productionHandoffDeps with the flag on. `laptopFirst` stays
 * false until Q13/R-A6, so every production handoff answers handled:false. `shared: true` is only the route's fallback
 * for a token with no visibility claim; the route otherwise follows the token's signed `repository_visibility` (EV-31).
 * The stored visibility is not read: it is a bind-time snapshot, recorded as "private" when the bind token carried no
 * visibility claim.
 */
export function createHandoffBinding(deps: Pick<CloudPortsDeps, "store"> = {}) {
  return async (repositoryId: number) => {
    const binding = await currentBinding(repositoryId, deps.store)
    if (!binding?.installationId) return undefined
    return {
      account: binding.account,
      githubId: Number(binding.binder.githubId),
      ownerId: Number(binding.ownerId),
      installationId: Number(binding.installationId),
      laptopFirst: false,
      codiumMode: binding.workflowMode === "codium",
      workflowVersion: binding.workflowVersion,
      defaultRef: binding.defaultRef,
      repository: { id: Number(binding.repositoryId), fullName: binding.repository, shared: true },
    } satisfies GithubHandoffBinding
  }
}

/** @vector's verifyGithubOidc, or a test's verifier over a local JWKS. */
type OidcVerify = (token: string, purpose: GithubOidcPurpose) => Promise<GithubIdentity>

/**
 * VE-31 (R-A5): the GitHub handoff's verifier over @vector's `verifyGithubOidc` with the `handoff` audience, which
 * takes the mint's workflow, ref and runner rules and only issue_comment, issues and pull_request_review_comment.
 * github-oidc.js (and jose) load on first use, so no other everywhere route loads them. Like the mint route, it takes
 * only GitHub's own runners. Its refusals keep their codes (401, 403, 503); any other failure is 503
 * GITHUB_UNAVAILABLE, never the route's HANDOFF_UNCERTAIN, which would stop the Actions run although no job exists.
 * The jti is not consumed: the route's `handoff:<repository>:<run>` key admits one handoff per run. The route's `now`
 * is not used, since the verifier keeps its own clock. The ids are decimal strings no larger than MAX_SAFE_INTEGER
 * (githubId), so Number() is exact.
 */
export function createHandoffVerifier(deps: { readonly verify?: OidcVerify } = {}) {
  return async (token: string) => {
    const identity = await verifiedHandoff(token, deps.verify).catch((error: unknown) => {
      if (error instanceof ApiError) throw error
      throw new ApiError(503, "GITHUB_UNAVAILABLE", "GitHub verification is temporarily unavailable.")
    })
    if (identity.runnerEnvironment !== "github-hosted")
      throw new ApiError(403, "RUNNER_NOT_SUPPORTED", "Use one of GitHub’s runners.")
    return {
      repositoryId: Number(identity.repositoryId),
      repository: identity.repository,
      ownerId: Number(identity.ownerId),
      actorId: Number(identity.actorId),
      runId: Number(identity.runId),
      runAttempt: Number(identity.runAttempt),
      eventName: identity.event,
      ref: identity.ref,
      ...(identity.repositoryVisibility === undefined ? {} : { repositoryVisibility: identity.repositoryVisibility }),
    } satisfies GithubHandoffIdentity
  }
}

/**
 * How @vector's run outcomes end an everywhere job (EV-30). `draft` is a run a gateway stop code ended early (a plan
 * limit, an expired run, capacity, a missing perk, plans turned off) that kept its work as a draft: none of the
 * everywhere outcomes names that set, so it reads `failed`.
 */
export const ACTIONS_OUTCOME: Readonly<Record<RunEnd["outcome"], ActionsOutcome>> = {
  changes: "changes",
  "no-changes": "no-changes",
  draft: "failed",
  failed: "failed",
  refused: "refused",
  cancelled: "cancelled",
}

/** What a listener needs once a run turns out to be an everywhere job's: loaded then, never at registration. */
export type RunJobDeps = {
  readonly context: () => JobsContext
  /** Posts a settled job's result once: the jobs routes' and the cron's `settled` hook (events.ts). */
  readonly settled: (job: JobRecord) => Promise<void>
  readonly switch: () => Promise<SwitchState>
}

/** `store` is Vector everywhere's, for the settle index; @vector's store never reaches a listener. */
export type RunHooksDeps = { readonly store: Store; readonly load: () => Promise<RunJobDeps> }

/**
 * The listeners on @vector's run hooks (R-A2, R-A3). Both finish inside their notify's 5 s budget or stop at its next
 * gate, and both are idempotent: the transitions are fenced, a start moves only a `dispatched` job with that ticket,
 * and a settle moves only that run's `running` job. Under the `stop` switch neither moves a job (E10); the sweep
 * cancels it instead.
 * - start: only a ticket that carries a job id is an everywhere dispatch's, so every other @vector run costs no read.
 *   `startDispatched` moves the job to `running` and links the run (`run:<rid>`, `run:<rid>:settle`).
 * - settle: the settle index names the job, so every other @vector settle costs one GET. A fresh settle is posted
 *   while the budget lasts; otherwise the transition's reply outbox and the cron's `postPending` post it once. The
 *   reported pull request is dropped (E6, E17): it comes from the model-driven agent phase, and no check confirms
 *   that its head branch is this run's yet.
 */
export function createRunHooks(deps: RunHooksDeps) {
  return {
    start: async (ticketHash, rid, jobId, signal) => {
      if (jobId === undefined || !JOB_ID_PATTERN.test(jobId) || signal.aborted) return
      const jobs = await deps.load()
      if ((await jobs.switch()) === "stop" || signal.aborted) return
      const { startDispatched } = await import("../jobs.js")
      await startDispatched(jobs.context(), ticketHash, rid, jobId)
    },
    settle: async (rid, end, signal) => {
      if (signal.aborted) return
      const jid = await getValue(deps.store, everywhereKeys.runSettle(rid))
      if (jid === undefined || signal.aborted) return
      const jobs = await deps.load()
      if ((await jobs.switch()) === "stop" || signal.aborted) return
      const { settleDispatched } = await import("../jobs.js")
      const settled = await settleDispatched(jobs.context(), jid, { rid, outcome: ACTIONS_OUTCOME[end.outcome] })
      if (settled.ok && settled.fresh && !signal.aborted) await jobs.settled(settled.job)
    },
  } satisfies { readonly start: RunStartListener; readonly settle: RunSettleListener }
}

/**
 * The cron's reader of how an overdue Actions run ended (3.6: "settled from `listCloudRuns`"): the sponsor's newest
 * 200 runs, which is all @vector keeps per account, and of those only the one with this rid. An ended run answers its
 * outcome; an open or unknown one answers undefined; a failed read, or one damaged record among the 200, rejects.
 * While the cloud-agents service is off its run state is not read (cloud-agents-run-registration.ts), so the answer is
 * undefined with no read, and the job fails at its due time.
 */
export function createActionsRunEnd(
  deps: {
    readonly list?: typeof listCloudRuns
    readonly enabled?: () => boolean | Promise<boolean>
    readonly store?: typeof persistentStore
  } = {},
): ActionsRunEnd {
  return async (account, rid) => {
    if (!(await (deps.enabled ?? cloudAgentsOn)())) return undefined
    const runs = await (deps.list ?? defaultList)(account, { limit: 200 }, deps.store ?? persistentStore)
    // @vector's record holds an outcome only once the run ended (cloud-agents-runs.ts decodes them together).
    const outcome = runs.find((entry) => entry.rid === rid)?.outcome
    return outcome && ACTIONS_OUTCOME[outcome]
  }
}

/**
 * The repository's active binding. A missing, suspended or unreadable one answers none, and so does an id that is not
 * a repository id: bindingFor refuses it before any store command. A module that fails to load is an unreadable one
 * too, so the `binding` port never rejects.
 */
async function currentBinding(repositoryId: number, store = persistentStore) {
  const binding = await readBinding(repositoryId, store).catch(() => undefined)
  return binding && !binding.suspended ? binding : undefined
}

/** The verified token, refused unless it was signed for the handoff (a verifier injected for another purpose). */
async function verifiedHandoff(token: string, verify: OidcVerify | undefined) {
  const { githubOidcAudiences, verifyGithubOidc } = await import("../../github-oidc.js")
  const identity = await (verify ?? verifyGithubOidc)(token, "handoff")
  if (identity.audience !== githubOidcAudiences.handoff)
    throw new ApiError(401, "OIDC_INVALID", "The GitHub Actions identity token is invalid or expired.")
  return identity
}

async function readBinding(repositoryId: number, store: typeof persistentStore) {
  const { bindingFor } = await import("../../cloud-agents-binding.js")
  return bindingFor(String(repositoryId), store)
}

/** The connector's own @vector bindings (EV-19), loaded on first use like `readBinding`. The account is lowercase. */
async function connectorBindings(account: string, store = persistentStore) {
  const { bindingsForAccount } = await import("../../cloud-agents-binding.js")
  return bindingsForAccount(account, store)
}

/**
 * The helper also refuses an archived or disabled repository, a moved default branch, a suspended or another owner's
 * installation and a binder without write access, and each of those reads as a failed read, which counts as public.
 * "private" needs GitHub's own `visibility` word (EV-19); `internal` stays not private, since an Enterprise-internal
 * repository is visible beyond the binder.
 */
async function liveVisibility(binding: RepoBinding, app: NonNullable<CloudPortsDeps["app"]> = defaultApp) {
  if (!binding.installationId) return undefined
  const read = await app.attachmentRepository(binding).catch(() => undefined)
  if (read?.publicRepository === true) return "public"
  if (read?.publicRepository !== false) return undefined
  return read.visibility === "private" ? "private" : "internal"
}

const defaultApp: NonNullable<CloudPortsDeps["app"]> = {
  attachmentRepository: async (binding) => {
    const { githubApp } = await import("../../github-app.js")
    return githubApp.attachmentRepository(binding)
  },
  workflowMode: async (binding) => {
    const { githubApp } = await import("../../github-app.js")
    return githubApp.workflowMode(binding)
  },
}

/** Plain `major.minor.patch` only: a prerelease, a tag or anything else is never at least the minimum. */
function cliAtLeast(version: string, minimum: string) {
  const parse = (value: string) => /^(\d{1,9})\.(\d{1,9})\.(\d{1,9})$/.exec(value)?.slice(1).map(Number)
  const have = parse(version)
  const need = parse(minimum)
  if (!have || !need) return false
  for (let index = 0; index < 3; index++) if (have[index] !== need[index]) return have[index]! > need[index]!
  return true
}

async function defaultPrepare(...input: Parameters<typeof prepareCloudRun>) {
  const { prepareCloudRun } = await import("../../cloud-agents-start.js")
  return prepareCloudRun(...input)
}

async function defaultList(...input: Parameters<typeof listCloudRuns>) {
  const { listCloudRuns } = await import("../../cloud-agents-runs.js")
  return listCloudRuns(...input)
}

async function cloudAgentsOn() {
  const { cloudAgentsEnabled } = await import("../../model-plan-config.js")
  return cloudAgentsEnabled()
}
