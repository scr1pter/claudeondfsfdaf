export * as ZdrLog from "./log"

import { Effect } from "effect"
import { FreeModels } from "@vectordevai/core/free-models"
import { EgressAttribution } from "@vectordevai/core/local-mode/attribution"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalSources } from "@vectordevai/core/local-mode/sources"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import type { ModelV2 } from "@vectordevai/core/model"
import type { ProviderV2 } from "@vectordevai/core/provider"
import type { RouteRefusal } from "@vectordevai/core/review/privacy"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import type { LocalMode } from "@vectordevai/schema/local-mode"
import type { Provider } from "@/provider/provider"
import type { ReviewRoutes } from "@/review/route"

// What zero data retention adds to the network log ("What Vector sent", core local-mode/egress.ts), which lists every
// request while it is on. A model call it let go says which agreement covers it (`allowed`). A request it refused
// before anything was sent never reaches Egress, so each place that refuses one logs it here (`refused*`), as going
// where it would have gone. Nothing here decides anything, and nothing is logged while zero data retention is off.

type Refusal = {
  readonly providerID: string
  readonly refusal: RouteRefusal
  /** What the refusal is worded with. */
  readonly context?: ZdrCopy.Context
  /** Where it would have gone, when Vector knows (Provider.zdrOrigin). */
  readonly url?: string | URL
  readonly bytes?: number
  /** Why, where the refusal's own words (ZdrCopy.why) are not it. */
  readonly reason?: string
  readonly session?: EgressAttribution.Info
}

const REMOTE_MCP = "Remote MCP servers are off because agents can't use the web."
const WEB = "Agents can't use the web."

/** What the line of a model call the route rules let go says: it stays on this computer, or whose agreement covers it. */
export function allowed(held: Extract<ReviewRoutes.Held, { readonly kind: unknown }>): LocalMode.EventZdr {
  if (held.kind === "loopback") return { decision: "allow", rule: "this-computer", reason: Egress.ZDR_THIS_COMPUTER }
  const agreements = [...new Map((held.attestations ?? []).map((item) => [item.operator, item])).values()]
  if (agreements.length === 0)
    return { decision: "allow", rule: "agreement", reason: "An agreement you recorded covers this." }
  const named = agreements.map((item) => item.operator).join(" and ")
  const added = agreements.length === 1 && agreements[0]!.attestedAt ? `, added ${agreements[0]!.attestedAt},` : ""
  return {
    decision: "allow",
    rule: "agreement",
    reason: `Your agreement with ${named}${added} covers this.`,
    agreement: named,
  }
}

/** Logs a model call refused before anything was sent. */
export function refusedCall(input: Refusal) {
  const place = destination(input)
  within(input.session, () =>
    Egress.refused(
      {
        source: place.source,
        url: place.url,
        method: "POST",
        provider: input.context?.provider ?? input.providerID,
        bytes: input.bytes,
      },
      { reason: sentence(input.reason ?? ZdrCopy.why(input.refusal, input.context)), refusal: input.refusal },
    ),
  )
}

/**
 * Logs a model kept off before a request to it was built, as `provider` words its refusal and knows its address.
 * Without `refusal` it is the provider's own, if it has one.
 */
export const refusedModel = Effect.fnUntraced(function* (
  provider: Pick<Provider.Interface, "zdrRefusal" | "zdrContext" | "zdrOrigin">,
  model: { readonly providerID: ProviderV2.ID; readonly modelID: ModelV2.ID },
  input: { readonly refusal?: RouteRefusal; readonly session?: EgressAttribution.Info } = {},
) {
  if (!Egress.zdr().enabled) return
  const refusal =
    input.refusal ?? (provider.zdrRefusal ? yield* provider.zdrRefusal(model.providerID, model.modelID) : undefined)
  if (!refusal) return
  refusedCall({
    providerID: model.providerID,
    refusal,
    context: provider.zdrContext ? yield* provider.zdrContext(model.providerID, model.modelID) : undefined,
    url: provider.zdrOrigin ? yield* provider.zdrOrigin(model.providerID, model.modelID) : undefined,
    session: input.session,
  })
})

/** Logs a model that was asked for and not offered because of zero data retention: for `Effect.tapError` on getModel. */
export function notOffered(provider: Provider.Interface, session?: EgressAttribution.Info) {
  return (error: Provider.ModelNotFoundError) =>
    error.unavailable?.reason === "not-zdr" ? refusedModel(provider, error, { session }) : Effect.void
}

/** Logs a web request an agent asked for while the owner does not let agents use the web. */
export function refusedWeb(input: {
  readonly source: "webfetch" | "agent-browser" | "vector-cloud"
  readonly tool: string
  readonly url?: string
  readonly sessionID: string
}) {
  within({ sessionID: input.sessionID }, () =>
    Egress.refused({ source: input.source, tool: input.tool, url: input.url }, { reason: WEB }),
  )
}

/** Logs a remote MCP server that was not started, signed in to or called. */
export function refusedMcp(url: string | URL) {
  Egress.refused({ source: "mcp-remote", url, method: "POST" }, { reason: REMOTE_MCP })
}

// The registry source a refused call is listed as, and where it would have gone when Vector knows.
function destination(input: Refusal) {
  if (input.providerID === ModelPlanStatus.PROVIDER_ID) return { source: "vector-codium", url: ModelPlanStatus.API_URL }
  if (input.refusal === "free-model")
    return {
      source: "vector-free-models",
      url: input.providerID === "vector" ? FreeModels.SHARED_CHAT_URL : FreeModels.OPENROUTER_CHAT_URL,
    }
  return { source: input.url === undefined ? "cloud-inference" : LocalSources.inference(input.url), url: input.url }
}

// The refusal is the session's it names, keeping the root and the agent of the scope it is made in when there is one.
function within(session: EgressAttribution.Info | undefined, run: () => void) {
  if (!session) return run()
  EgressAttribution.run(session, run)
}

function sentence(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}
