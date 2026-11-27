import { ApiError, json, requireMethod, type ApiRequest, type ApiResponse } from "../http.js"
import { createActionsRunEnd } from "./adapters/cloud-agents.js"
import { readConfig, type EverywhereConfig } from "./config.js"
import { sweepClosing } from "./erase.js"
import { postPending } from "./events.js"
import { sweepDue, type ActionsRunEnd, type JobsContext } from "./jobs.js"
import type { Platforms } from "./platform.js"
import { productionContext, productionPlatforms } from "./runtime.js"
import { bearerMatches } from "./signature.js"
import { readEverywhereSwitch } from "./switch.js"

/**
 * The per-minute sweep cron (vercel.json, R-C11). Order: the method, then the exact CRON_SECRET bearer, then the off
 * answer, then the `everywhere` switch, the due jobs, the stale closings and the reply outbox. An overdue Actions run is
 * settled from @vector's run record when it ended (`runEnd`, default createActionsRunEnd, EV-30), and otherwise fails.
 * Stale closings (a closer that died part way, erase.ts `sweepClosing`) are reconciled under `stop` too, since that
 * only removes data and never calls a platform.
 */
export function createSweep(deps: {
  readonly config?: () => EverywhereConfig
  readonly context?: () => JobsContext
  readonly platforms?: () => Platforms
  readonly stopped?: () => Promise<boolean>
  readonly runEnd?: ActionsRunEnd
} = {}) {
  return async (request: ApiRequest, response: ApiResponse) => {
    try {
      requireMethod(request, "GET")
      const config = (deps.config ?? readConfig)()
      const authorization = request.headers.authorization
      if (!bearerMatches(typeof authorization === "string" ? authorization : undefined, config.cronSecret))
        throw new ApiError(401, "CRON_UNAUTHORIZED", "This endpoint is restricted.")
      // While off, the sweep skips the `stop` that readEverywhereSwitch would read and builds no store: laptops hear
      // `stop` from the jobs API, bodies expire by TTL, and live records end at the next enabled sweep (EV-04).
      if (!config.enabled) return json(response, 200, { enabled: false })
      const context = deps.context ?? productionContext
      const stop = deps.stopped ? await deps.stopped() : await readEverywhereSwitch(config) === "stop"
      const ended = await sweepDue(context(), { stop, runEnd: deps.runEnd ?? createActionsRunEnd() })
      const closing = await sweepClosing(context())
      const posted = await postPending(context, deps.platforms ?? productionPlatforms)
      return json(response, 200, { ended: ended.length, closing, posted })
    } catch (error) {
      return json(response, error instanceof ApiError ? error.statusCode : 503, {
        error: { code: error instanceof ApiError ? error.code : "EVERYWHERE_UNAVAILABLE" },
      })
    }
  }
}
