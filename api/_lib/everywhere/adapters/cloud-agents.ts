import { ENABLED_SOURCES, type RunSource } from "../../../../packages/schema/src/codium-run-trigger.js"
import {
  ACCOUNT_ID_PATTERN,
  ACTIONS_JOB_PROMPT,
  JOB_ID_PATTERN,
  PLATFORMS,
  TIMING,
  isRepositoryName,
  type PlatformId,
} from "../../../../packages/schema/src/everywhere.js"
import type { SwitchState } from "../../../../packages/schema/src/everywhere-policy.js"
import type { RepoBinding, WorkflowMode } from "../../cloud-agents-binding.js"
import type { RunEnd, RunSettleListener, RunStartListener } from "../../cloud-agents-runs.js"
import type { prepareCloudRun } from "../../cloud-agents-start.js"
import type { GithubIdentity, GithubOidcPurpose } from "../../github-oidc.js"
import { ApiError } from "../../http.js"
import { persistentStore } from "../../persistent-store.js"
import type { GithubHandoffBinding, GithubHandoffIdentity } from "../github/adapter.js"
import type { ActionsOutcome, ActionsRunEnd, JobRecord, JobsContext, RunPullRequest } from "../jobs.js"
import { everywhereKeys } from "../keys.js"
import type { Ports, PreparedDispatch } from "../ports.js"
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
 * @vector's records: the listeners hold Vector everywhere's store, and the reader only lists runs.
 *
 * VE-31 (EV-31, R-A5): the GitHub handoff's binding port and verifier (`createHandoffBinding`, `createHandoffVerifier`).
 */

export type CloudPortsDeps = {
  /** @vector's store, for the binding read and prepareCloudRun's ticket. Default: persistentStore. */
  readonly store?: typeof persistentStore
  /**
   * The live read with the App's single-repository token: github-app.ts attachmentRepository. GitHub's `private` is
   * also true for an internal repository, so only a `visibility` of "private" is private. Missing or unknown
   * visibility for a nonpublic repository reads "internal".
   */
  readonly app?: {
    readonly attachmentRepository: (
      binding: RepoBinding,
      options?: { readonly includeFullName?: true },
    ) => Promise<{
      readonly publicRepository: boolean
      readonly visibility?: string
      readonly fullName?: string
    }>
  }
  /** Default: prepareCloudRun (R-A1). */
  readonly prepare?: typeof prepareCloudRun
  /**
   * The live read of `.github/workflows/vector.yml` at the default branch, with the App's single-repository token (no
   * production builder yet: EV-29 and EV-30 closed without one, and it is the lane work "the live mode reader" in
   * Left open). "codium" means the workflow is in Codium mode by workflowModeOf's rule (github-app.ts) and its pinned
   * CLI reads the job body (EV-28); anything else, or a failed read, is no Actions route. Without it there is no
   * prepareCloud.
   */
  readonly liveMode?: (binding: RepoBinding) => Promise<WorkflowMode | undefined>
  /** Default: ENABLED_SOURCES, which reserves slack, linear and jira until the owner says yes (R-C8/R-A8). */
  readonly sources?: ReadonlySet<RunSource>
  /** The clock a Jira run's limit counts down on (EV-30). Default: Date.now. */
  readonly now?: () => number
}

export function createCloudPorts(
  deps: CloudPortsDeps = {},
): Pick<Ports, "cloudSource" | "binding" | "visibility" | "prepareCloud"> {
  const sources = deps.sources ?? ENABLED_SOURCES
  const liveMode = deps.liveMode
  // A Jira job must end before 50 minutes from intake (4.4), so its run carries a limit on its ticket (EV-30).
  const cloudSource = (platform: PlatformId) => platform !== "github" && sources.has(platform)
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
      // Checked before any read: a Jira job with too little time left never takes the Actions route.
      const limit = runLimit(input.source, input.receivedAt, (deps.now ?? Date.now)())
      if (limit === "too-late") return undefined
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
          ...(limit === undefined ? {} : { maxRunSeconds: limit }),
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
 * A run's limit in seconds (EV-30), or none for a platform that keeps the plan's longest run. A Jira job ends 50 minutes
 * after intake (4.4). Its run may mint as late as the ticket's 900 s after this call, and its publish job may take 15
 * minutes after the run's limit, so the limit is what is left of the 50 minutes after both, and never more than a
 * laptop's 35 minutes. With less than 5 minutes left there is no Actions route.
 */
function runLimit(source: PlatformId, receivedAt: number, now: number) {
  if (source !== "jira") return undefined
  const left = receivedAt + TIMING.jiraEndMs - TIMING.dispatchStartMs - TIMING.actionsPublishMs - now
  const limit = Math.min(left, TIMING.jiraRunMs)
  if (!Number.isSafeInteger(receivedAt) || !(limit >= TIMING.jiraActionsMinRunMs)) return "too-late" as const
  return Math.floor(limit / 1000)
}

/** Read live visibility using the same active GitHub App binding as the run's verified token. */
export function createRunBodyVisibility(deps: Pick<CloudPortsDeps, "store" | "app"> = {}) {
  return async (input: {
    readonly account: string
    readonly repositoryId: number
    readonly generation: number
    readonly fullName: string
  }): Promise<RepoBinding["visibility"] | undefined> => {
    const binding = await currentBinding(input.repositoryId, deps.store)
    if (
      !binding ||
      binding.account !== input.account ||
      binding.generation !== input.generation ||
      binding.repository.toLowerCase() !== input.fullName.toLowerCase()
    )
      return undefined
    return liveVisibility(binding, deps.app)
  }
}

/** Verify one mapped repository or the sponsor's own named binding, using metadata-only App access. */
export function createRepositoryPort(deps: Pick<CloudPortsDeps, "store" | "app"> = {}): NonNullable<Ports["repository"]> {
  return async ({ fullName, account, id }) => {
    if (!isRepositoryName(fullName) || !ACCOUNT_ID_PATTERN.test(account)) return undefined
    const name = fullName.toLowerCase()
    try {
      const bindings =
        id === undefined
          ? await import("../../cloud-agents-binding.js").then(({ bindingsForAccount }) =>
              bindingsForAccount(account, deps.store),
            )
          : [await currentBinding(id, deps.store)]
      const [binding, duplicate] = bindings.filter(
        (candidate): candidate is RepoBinding =>
          !!candidate?.installationId &&
          !candidate.suspended &&
          candidate.account === account &&
          candidate.repository.toLowerCase() === name,
      )
      if (!binding || duplicate) return undefined
      const current = await (deps.app ?? defaultApp).attachmentRepository(binding, { includeFullName: true })
      if (current.fullName?.toLowerCase() !== name) return undefined
      const visibility = current.visibility
      if (visibility !== "private" && visibility !== "internal" && visibility !== "public") return undefined
      if (current.publicRepository !== (visibility === "public")) return undefined

      const repositoryId = Number(binding.repositoryId)
      const active = await currentBinding(repositoryId, deps.store)
      if (
        !active ||
        active.account !== account ||
        active.generation !== binding.generation ||
        active.installationId !== binding.installationId ||
        active.repository.toLowerCase() !== name
      )
        return undefined
      return { id: repositoryId, fullName: current.fullName, shared: visibility !== "private" }
    } catch {
      return undefined
    }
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
      generation: binding.generation,
      laptopFirst: false,
      codiumMode: binding.workflowMode === "codium",
      workflowVersion: binding.workflowVersion,
      defaultRef: binding.defaultRef,
      repository: { id: Number(binding.repositoryId), fullName: binding.repository, shared: true },
    } satisfies GithubHandoffBinding
  }
}

export type GithubThreadProof = {
  readonly account: string
  readonly actorId: number
  readonly installation: string
  readonly generation: number
  readonly repository: JobRecord["repository"]
}

/** Authorize a local thread read against the same active App binding as the handoff. */
export function createGithubThreadAuthority(deps: Pick<CloudPortsDeps, "store" | "app"> = {}) {
  return async (proof: GithubThreadProof, stillClaimed: () => Promise<boolean>) => {
    const name = proof.repository.fullName.toLowerCase()
    const matches = (binding: RepoBinding | undefined): binding is RepoBinding =>
      !!binding?.installationId &&
      binding.repositoryId === String(proof.repository.id) &&
      binding.account === proof.account &&
      `github:${binding.installationId}` === proof.installation &&
      binding.binder.githubId === String(proof.actorId) &&
      binding.generation === proof.generation &&
      binding.repository.toLowerCase() === name &&
      binding.workflowMode === "codium"
    try {
      const binding = await currentBinding(proof.repository.id, deps.store)
      if (!matches(binding)) return false
      const live = await (deps.app ?? defaultApp).attachmentRepository(binding, { includeFullName: true })
      if (live.fullName?.toLowerCase() !== name ||
        (live.visibility !== "private" && live.visibility !== "internal" && live.visibility !== "public") ||
        live.publicRepository !== (live.visibility === "public") ||
        proof.repository.shared !== (live.visibility !== "private") ||
        !await stillClaimed()) return false
      return matches(await currentBinding(proof.repository.id, deps.store))
    } catch {
      return false
    }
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
 *   reported pull request is dropped (E6, E17): it comes from the model-driven agent phase. Instead, a run that may
 *   have opened one (`changes`, or `draft`, which kept its work as a draft) settles with its result branch (EV-25), and
 *   the cron finds the pull request on that branch itself (`createActionsPullRequest`), with no GitHub read here.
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
      const opened = end.branch !== undefined && (end.outcome === "changes" || end.outcome === "draft")
      const settled = await settleDispatched(jobs.context(), jid, {
        rid,
        outcome: ACTIONS_OUTCOME[end.outcome],
        ...(opened ? { branch: end.branch } : {}),
      })
      if (settled.ok && settled.fresh && !signal.aborted) await jobs.settled(settled.job)
    },
  } satisfies { readonly start: RunStartListener; readonly settle: RunSettleListener }
}

/**
 * The cron reads the protected record for the overdue Actions run of this sponsor. A settled record supplies the
 * outcome. An open or unknown record answers undefined. An unreadable record rejects and the grace period applies.
 * While the cloud-agents service is off the cron skips the read and fails the job at its due time.
 */
export function createActionsRunEnd(
  deps: {
    readonly enabled?: () => boolean | Promise<boolean>
    readonly store?: typeof persistentStore
  } = {},
): ActionsRunEnd {
  return async (account, rid) => {
    if (!(await (deps.enabled ?? cloudAgentsOn)())) return undefined
    const { readCloudRunOutcome } = await import("../../cloud-agents-runs.js")
    const outcome = await readCloudRunOutcome(account, rid, deps.store)
    return outcome && ACTIONS_OUTCOME[outcome]
  }
}

/**
 * EV-25: the cron's reader of the pull request a settled Actions job's run opened on its result branch: through the
 * repository's active binding, with the App's check (github-app.ts runPullRequest), which refuses a fork, another
 * branch, another base, any author but the publish job's and a body without the run's marker. A job with no run, or a
 * binding that is missing, suspended, or now another account's or repository's, answers none, with no GitHub read.
 */
export function createActionsPullRequest(
  deps: {
    readonly store?: typeof persistentStore
    readonly app?: {
      readonly runPullRequest: (
        binding: RepoBinding,
        input: { readonly repositoryId: string; readonly rid: string; readonly branch: string },
      ) => Promise<string | undefined>
    }
  } = {},
): RunPullRequest {
  return async (job, branch) => {
    if (!job.rid) return undefined
    const binding = await currentBinding(job.repository.id, deps.store)
    if (!binding?.installationId || binding.account !== job.sponsor.toLowerCase()) return undefined
    return (deps.app ?? defaultPullRequests).runPullRequest(binding, {
      repositoryId: binding.repositoryId,
      rid: job.rid,
      branch,
    })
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

/**
 * The helper also refuses an archived or disabled repository, a moved default branch, a suspended or another owner's
 * installation and a binder without write access, and each of those reads as a failed read, which counts as public.
 */
async function liveVisibility(binding: RepoBinding, app: NonNullable<CloudPortsDeps["app"]> = defaultApp) {
  if (!binding.installationId) return undefined
  const read = await app.attachmentRepository(binding).catch(() => undefined)
  if (read?.publicRepository === true) return "public"
  if (read?.publicRepository !== false) return undefined
  return read.visibility === "private" ? "private" : "internal"
}

const defaultApp: NonNullable<CloudPortsDeps["app"]> = {
  attachmentRepository: async (binding, options) => {
    const { githubApp } = await import("../../github-app.js")
    return githubApp.attachmentRepository(binding, options)
  },
}

const defaultPullRequests = {
  runPullRequest: async (
    binding: RepoBinding,
    input: { readonly repositoryId: string; readonly rid: string; readonly branch: string },
  ) => {
    const { githubApp } = await import("../../github-app.js")
    return githubApp.runPullRequest(binding, input)
  },
}

async function defaultPrepare(...input: Parameters<typeof prepareCloudRun>) {
  const { prepareCloudRun } = await import("../../cloud-agents-start.js")
  return prepareCloudRun(...input)
}

async function cloudAgentsOn() {
  const { cloudAgentsEnabled } = await import("../../model-plan-config.js")
  return cloudAgentsEnabled()
}
