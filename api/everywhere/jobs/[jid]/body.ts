import { requireRunToken, type RunTokenDeps } from "../../../_lib/cloud-agents-run-token.js"
import { codiumAccountAuthority } from "../../../_lib/everywhere/adapters/account.js"
import { createCloudPorts } from "../../../_lib/everywhere/adapters/cloud-agents.js"
import type { AccountAuthorityPort } from "../../../_lib/everywhere/authority.js"
import { platformOn, readConfig, type Env } from "../../../_lib/everywhere/config.js"
import {
  isBusy,
  readRunBody,
  reconcileLostStart,
  type JobsContext,
  type RunBodyRequest,
} from "../../../_lib/everywhere/jobs.js"
import type { Ports } from "../../../_lib/everywhere/ports.js"
import { everywhereStore, type Store } from "../../../_lib/everywhere/store.js"
import { admits, codiumSwitches, readEverywhereSwitch, type CodiumSwitches } from "../../../_lib/everywhere/switch.js"
import {
  ApiError,
  handleApiError,
  json,
  queryValue,
  requireMethod,
  type ApiRequest,
  type ApiResponse,
} from "../../../_lib/http.js"

/*
 * Vector everywhere: an Actions run reads its job's body by reference (contract 3.6, R-A4, VE-30, E4, E11).
 *
 *   GET /api/everywhere/jobs/<jid>/body   Authorization: Bearer vrt_…   → {task, context, outside}
 *
 * Only @vector's run token works, checked by its own verifier until the run's deadline (signature, claims, the live
 * run, the binding and revocation; 401 otherwise). The body goes only to the run that `run:<rid>` links to this job,
 * which the start hook writes, and only once (410 after). Another account's job, another run's token, an unlinked
 * run, a GitHub job, a public repository's job and a job whose platform is no longer listed all get the same 404,
 * which leaves the read unspent. Before the read the repository's visibility is read again live (E11, EV-30): a
 * repository made public since the dispatch, or one whose read fails, gets that 404 too, before any store command.
 * A run whose start event was lost (EV-27) has no link yet: once, @vector's live record of the run names its ticket,
 * the start is reconciled under the same fences as the start hook, and the read is tried once more.
 * While the feature is off (the flag or the data
 * key) the route answers 404 `EVERYWHERE_OFF` before the token or the store is read, and under the `stop` switch after
 * the token. The body, its context and the requester's label are never logged; only fixed lines with a rid or a jid
 * are, by the token check and the jobs module.
 */

export const config = { api: { bodyParser: false } }

export type BodyRouteDeps = {
  readonly env?: Env
  readonly store?: Store
  /** The account-deletion authority (Codium's tombstone); the default is the production adapter. */
  readonly accountAuthority?: AccountAuthorityPort
  /** For the default store's and switches' calls. */
  readonly fetcher?: typeof fetch
  readonly now?: () => number
  /** Codium's switches (R-C6); the default reads Codium's own record. */
  readonly switches?: CodiumSwitches
  /** The run token check's store and revocation seam; the defaults are @vector's. */
  readonly runTokens?: Pick<RunTokenDeps, "store" | "revokedBefore">
  /**
   * EV-30 (E11): the repository's visibility now, by its id. Only "private" lets the read go on. The default is
   * @vector's binding and the App's live read (adapters/cloud-agents.ts createCloudPorts).
   */
  readonly visibility?: Ports["visibility"]
  /**
   * EV-27: @vector's live record of a run (cloud-agents-ledger.ts `liveRun`), for its ticket hash; loaded on first use.
   * A failed read, or a record with no ticket, is no fallback.
   */
  readonly liveRun?: (account: string, rid: string) => Promise<{ readonly ticketHash?: string } | undefined>
}

export function createJobBodyRoute(deps: BodyRouteDeps = {}) {
  return async (request: ApiRequest, response: ApiResponse) => {
    try {
      requireMethod(request, "GET")
      const everywhere = readConfig(deps.env ?? process.env)
      if (!everywhere.enabled) return json(response, 404, { error: { code: "EVERYWHERE_OFF" } })
      const now = (deps.now ?? Date.now)()
      const claims = await requireRunToken(request, { allowAfterDeadline: false }, { now, ...deps.runTokens })
      const fetcher = deps.fetcher ?? fetch
      if (!admits(await readEverywhereSwitch(everywhere, deps.switches ?? codiumSwitches(fetcher)), "running"))
        return json(response, 404, { error: { code: "EVERYWHERE_OFF" } })
      // E11 again at the read (EV-30): the job was dispatched on a private repository, which may have been made public
      // since. Anything but a live "private", a failed or throwing read included, is the same 404, before any store
      // command, so no marker is set and the read stays unspent.
      const visibility = deps.visibility ?? createCloudPorts().visibility
      const live = await Promise.resolve()
        .then(() => visibility?.(Number(claims.repo)))
        .catch(() => undefined)
      if (live !== "private") throw notFound()
      const accountAuthority = deps.accountAuthority ?? codiumAccountAuthority
      const ctx: JobsContext = {
        store: deps.store ?? everywhereStore(fetcher, accountAuthority),
        keys: everywhere.dataKeys,
        now,
        accountAuthority,
      }
      const input: RunBodyRequest = {
        jid: queryValue(request, "jid") ?? "",
        account: claims.sub,
        rid: claims.rid,
        repository: claims.repo,
        platformOn: (platform) => platformOn(everywhere, platform),
      }
      let verdict = await readRunBody(ctx, input)
      // EV-27: only a 404, and only once. A reconcile that leaves this job `running` as this run is followed by one more
      // read, which checks the link, the record and the read-once marker again.
      if (!verdict.ok && verdict.status === 404 && (await lostStart(ctx, input, deps.liveRun ?? defaultLiveRun)))
        verdict = await readRunBody(ctx, input)
      if (verdict.ok) return json(response, 200, verdict.body)
      if (verdict.status === 410)
        throw new ApiError(410, verdict.code, "This job's request was already read or is no longer kept.")
      throw notFound()
    } catch (error) {
      if (isBusy(error))
        return handleApiError(
          response,
          new ApiError(503, "EVERYWHERE_BUSY", "Vector everywhere is busy. Try again.", { retryAfterSeconds: 2 }),
        )
      // A closed account or a removed platform link: the job is no longer this run's to read.
      if (error instanceof ApiError && error.code === "EVERYWHERE_AUTHORITY_CHANGED")
        return handleApiError(response, notFound())
      handleApiError(response, error)
    }
  }
}

function notFound() {
  return new ApiError(404, "NOT_FOUND", "Not found.")
}

/**
 * EV-27: the run's ticket from @vector's live record, then the jobs module's reconcile. A failed or empty live read is
 * no fallback, so the 404 stands; a store failure in the reconcile answers as the route's other store failures do.
 */
async function lostStart(ctx: JobsContext, input: RunBodyRequest, liveRun: NonNullable<BodyRouteDeps["liveRun"]>) {
  const run = await Promise.resolve()
    .then(() => liveRun(input.account, input.rid))
    .catch(() => undefined)
  if (!run?.ticketHash) return false
  return reconcileLostStart(ctx, {
    jid: input.jid,
    account: input.account,
    rid: input.rid,
    repository: input.repository,
    ticketHash: run.ticketHash,
  })
}

async function defaultLiveRun(account: string, rid: string) {
  const { liveRun } = await import("../../../_lib/cloud-agents-ledger.js")
  return liveRun(account, rid)
}

export default createJobBodyRoute()
