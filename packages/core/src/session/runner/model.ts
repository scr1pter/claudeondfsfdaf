export * as SessionRunnerModel from "./model"

import { Billing } from "@vectordevai/schema/billing"
import { makeLocationNode } from "../../effect/app-node"
import {
  GenerationOptions,
  HttpOptions,
  LLMRequest,
  mergeJsonRecords,
  type Model,
  type ProviderMetadata,
} from "@vectordevai/llm"
import * as AnthropicMessages from "@vectordevai/llm/protocols/anthropic-messages"
import * as OpenAICompatibleChat from "@vectordevai/llm/protocols/openai-compatible-chat"
import * as OpenAIResponses from "@vectordevai/llm/protocols/openai-responses"
import { Auth, type AnyRoute } from "@vectordevai/llm/route"
import { Context, Effect, Layer, Option, Predicate, Schema, Stream } from "effect"
import { produce } from "immer"
import { AgentV2 } from "../../agent"
import { AgentApi } from "../../agent-api"
import { Config } from "../../config"
import type { ConfigSettled } from "../../config/settled"
import { FreeModels } from "../../free-models"
import { FreeModelGuests } from "../../free-model-guests"
import { freeModelMayTrain } from "../../free-model-choice"
import {
  denyDataCollection,
  openRouterModelRouting,
  sendsToOpenRouter,
  sendsToOpenRouterFree,
} from "../../free-model-catalog"
import { ModelPlans } from "../../model-plans"
import { ConfigProviderOptionsV1 } from "../../v1/config/provider-options"
import { freeModelRoute } from "./free-model-route"
import { ModelOptions } from "./model-options"
import { modelPlanRoute } from "./model-plan-route"
import { Catalog } from "../../catalog"
import { Credential } from "../../credential"
import { Integration } from "../../integration"
import { ModelV2 } from "../../model"
import { ProviderV2 } from "../../provider"
import { SessionSchema } from "../schema"
import { WorkspaceTrust } from "../../workspace-trust/workspace-trust"
import { SpendGuard } from "../../spend-guard"
import { NEXT_STEP_SLACK } from "../../review/plan"
import { isFreeModel } from "@vectordevai/schema/free-model"
import { ModelSlots } from "../../local-mode/model-slots"
import { LocalPolicy } from "../../local-mode/policy"
import { Egress } from "../../local-mode/egress"
import { OllamaServer } from "../../local-mode/servers/ollama"
import { LocalSources } from "../../local-mode/sources"
import type { LocalMode } from "@vectordevai/schema/local-mode"
import { OFF_IN_LOCAL } from "@vectordevai/schema/provider-unavailable"
import { LocalProbe } from "../../local-mode/probe"

export class ModelNotSelectedError extends Schema.TaggedErrorClass<ModelNotSelectedError>()(
  "SessionRunnerModel.ModelNotSelectedError",
  {
    sessionID: SessionSchema.ID,
  },
) {
  override get message() {
    return "No model is available. Connect a provider or choose a model, then send the prompt again."
  }
}

export class ModelUnavailableError extends Schema.TaggedErrorClass<ModelUnavailableError>()(
  "SessionRunnerModel.ModelUnavailableError",
  {
    providerID: ProviderV2.ID,
    modelID: ModelV2.ID,
  },
) {
  override get message() {
    return `Model unavailable: ${this.providerID}/${this.modelID}`
  }
}

export class UnsupportedApiError extends Schema.TaggedErrorClass<UnsupportedApiError>()(
  "SessionRunnerModel.UnsupportedApiError",
  {
    providerID: ProviderV2.ID,
    modelID: ModelV2.ID,
    api: Schema.String,
  },
) {
  override get message() {
    return `Unsupported API for ${this.providerID}/${this.modelID}: ${this.api}`
  }
}

export class UnsafeEndpointError extends Schema.TaggedErrorClass<UnsafeEndpointError>()(
  "SessionRunnerModel.UnsafeEndpointError",
  {
    providerID: ProviderV2.ID,
    modelID: ModelV2.ID,
    url: Schema.String,
  },
) {
  override get message() {
    // The rest of the address may hold a key.
    const host = URL.canParse(this.url) ? new URL(this.url).host : ""
    return `The endpoint of ${this.providerID} must use HTTPS, or HTTP only on your own machine or network${host ? `: ${host}` : "."}`
  }
}

export class OffInLocalError extends Schema.TaggedErrorClass<OffInLocalError>()("SessionRunnerModel.OffInLocalError", {
  providerID: ProviderV2.ID,
  modelID: ModelV2.ID,
  reason: Schema.String,
}) {
  override get message() {
    return `${this.providerID}/${this.modelID}: off in Vector Local. ${this.reason}`
  }
}

/** The key a person saved now is for an address other than the one these settings send it to. */
export class SettingsChangedError extends Schema.TaggedErrorClass<SettingsChangedError>()(
  "SessionRunnerModel.SettingsChangedError",
  {
    providerID: ProviderV2.ID,
    name: Schema.String,
  },
) {
  override get message() {
    return `The settings of ${this.name} changed while this agent was working, so it stopped before using the new key. Send your message again to go on with the new settings.`
  }
}

/** The settings cannot be read as they are now. The message says where and never quotes them. */
export class SettingsInvalidError extends Schema.TaggedErrorClass<SettingsInvalidError>()(
  "SessionRunnerModel.SettingsInvalidError",
  { message: Schema.String },
) {}

export type Error =
  | SettingsChangedError
  | SettingsInvalidError
  | ModelNotSelectedError
  | ModelUnavailableError
  | UnsupportedApiError
  | UnsafeEndpointError
  | OffInLocalError
  | Integration.AuthorizationError

export interface Interface {
  /** `agent` answers the turn. Without it the session's own does, else the default one. */
  readonly resolve: (session: SessionSchema.Info, agent?: AgentV2.Info) => Effect.Effect<Model, Error>
}

export class Service extends Context.Service<Service, Interface>()("@vector/v2/SessionRunnerModel") {}

/** Test or embedding seam for supplying a model resolver directly. */
export const layerWith = (resolve: Interface["resolve"]) => Layer.succeed(Service, Service.of({ resolve }))

export type Tokens = {
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cache: { readonly read: number; readonly write: number }
}

const pricing = new WeakMap<Model, ModelV2.Info["cost"]>()

export const withPricing = (model: Model, cost: ModelV2.Info["cost"]) => {
  pricing.set(model, cost)
  return model
}

// Models sent through the free route, which refuses any request that is not priced at zero.
const freeRoutes = new WeakSet<Model>()
// Runtime-only policy travels with the resolved route, never through message or model-generated input.
const withheldScreenshots = new WeakSet<Model>()

export const computerScreenshotsAllowed = (model: Model) => !withheldScreenshots.has(model)

export const withFreeRoute = (model: Model, freeModel?: ModelV2.Info["freeModel"]) => {
  freeRoutes.add(model)
  if (freeModel?.dataPolicy !== "no-training") withheldScreenshots.add(model)
  return withPricing(model, [{ input: 0, output: 0, cache: { read: 0, write: 0 } }])
}

// The smallest long-context tier, at 200K or beyond, past which the model's listed price rises. Some catalogs price
// input in bands from 32K up; those bands do not say where to compact.
export const contextTier = (model: Model) => {
  const sizes = (pricing.get(model) ?? []).flatMap((item) =>
    item.tier?.type === "context" && item.tier.size >= 200_000 ? [item.tier.size] : [],
  )
  return sizes.length ? Math.min(...sizes) : undefined
}

// The rates the spend guard estimates the next step at: those a request carrying `contextTokens` is billed at.
export const priceOf = (model: Model, contextTokens: number) => {
  const cost = costAt(model, contextTokens)
  return cost ? SpendGuard.priceOf(cost) : undefined
}

// The rates a request carrying `contextTokens` of context is billed at: the highest long-context tier it passes, else
// the base rates.
const costAt = (model: Model, contextTokens: number) => {
  const costs = pricing.get(model) ?? []
  return (
    costs
      .filter((item) => item.tier?.type === "context" && contextTokens > item.tier.size)
      .sort((left, right) => (right.tier?.size ?? 0) - (left.tier?.size ?? 0))[0] ??
    costs.find((item) => item.tier === undefined)
  )
}

// Free models are exempt from the spend guard's dollar checks. An unpriced model is never free; a free-route one is.
export const isFree = (model: Model) =>
  freeRoutes.has(model) ||
  isFreeModel({
    providerID: model.provider,
    id: model.id,
    cost: pricing.get(model)?.find((item) => item.tier === undefined),
  })

// One settled provider step as the spend guard counts it. An unpriced step's cost stays undefined, never $0. A
// catalog entry with no input and no output rate still prices every step at $0, so a step is listed only with real
// catalog rates or a cost the provider reported (Copilot's metered cost). That is Vectorscope's rule, so both call such
// a model unknown. A Vector Codium step is counted separately from dollar-priced or unknown work.
export const spendStep = (
  model: Model,
  settlement: {
    readonly tokens: Tokens
    readonly providerMetadata?: ProviderMetadata
    readonly incomplete?: boolean
    readonly tools?: readonly SpendGuard.Sig[]
  },
  step: { readonly continues: boolean; readonly patched: boolean },
): SpendGuard.Step => {
  const costUsd = calculateCost(model, settlement.tokens, settlement.providerMetadata)
  const contextTokens = settlement.tokens.input + settlement.tokens.cache.read + settlement.tokens.cache.write
  const price = priceOf(model, contextTokens + NEXT_STEP_SLACK)
  return {
    costUsd,
    ...(settlement.incomplete ? { unpriced: true } : {}),
    costKind: SpendGuard.costKindOf({
      codium: Billing.isCodium(model.provider),
      free: isFree(model),
      // V2 does not detect OAuth plans yet.
      oauthPlan: false,
      listed:
        reportedUsd(model, settlement.providerMetadata) !== undefined || (costUsd !== undefined && price !== undefined),
      // V2 does not read the server list yet, so only a server on this computer counts, and never for a model it passes
      // on to another service.
      local: ModelSlots.local(model.route.endpoint.baseURL, { model: model.id, forwards: forwarders.has(model) }),
    }),
    price,
    contextTokens,
    cachedTokens: settlement.tokens.cache.read,
    continues: step.continues,
    tools: settlement.tools ?? [],
    patched: step.patched,
  }
}

export const calculateCost = (model: Model, tokens: Tokens, metadata?: ProviderMetadata) => {
  const reported = reportedUsd(model, metadata)
  if (reported !== undefined) return reported

  const selected = costAt(model, tokens.input + tokens.cache.read + tokens.cache.write)
  if (!selected) return undefined
  const cost =
    (tokens.input * selected.input +
      (tokens.output + tokens.reasoning) * selected.output +
      tokens.cache.read * selected.cache.read +
      tokens.cache.write * selected.cache.write) /
    1_000_000
  if (!Number.isFinite(cost)) return undefined
  return Math.max(0, cost)
}

/**
 * A request as it is sent. OpenAI counts reasoning against the output limit, so its own API gets none, as from a chat: a
 * step that thinks long would end before its answer. Compaction still keeps room for the limit the request had.
 */
export function sent(request: LLMRequest) {
  if (ProviderV2.ID.make(request.model.provider) !== ProviderV2.ID.openai) return request
  return LLMRequest.update(request, {
    generation: GenerationOptions.make({ ...request.generation, maxTokens: undefined }),
  })
}

// What the provider reported a step cost, whatever the catalog says.
function reportedUsd(model: Model, metadata?: ProviderMetadata) {
  const totalNanoAiu = metadata?.copilot?.totalNanoAiu
  if (typeof totalNanoAiu === "number" && Number.isFinite(totalNanoAiu) && totalNanoAiu >= 0)
    // Copilot bills in nano AI units: 1 AI credit is 1e9 nano-AIU and costs $0.01, so USD = nano-AIU / 1e11.
    return totalNanoAiu / 100_000_000_000
  if (sendsToOpenRouter({ providerID: model.provider, destinations: [model.route.endpoint.baseURL] })) {
    const usage = metadata?.openrouter?.usage
    const legacy = typeof usage === "object" && usage !== null && "cost" in usage ? usage.cost : undefined
    // The native compatible protocol preserves the wire usage under openai; legacy adapters use openrouter.usage.
    // Only an OpenRouter route may turn either field into a bill, including an explicitly reported zero charge.
    for (const reported of [legacy, metadata?.openai?.cost]) {
      if (typeof reported === "number" && Number.isFinite(reported) && reported >= 0) return reported
    }
  }
  // Vector Codium is not here: its gateway keeps the provider's charge on vectordev.ai, so a Codium step is unpriced.
  return undefined
}

const apiKey = (model: ModelV2.Info, credential?: Credential.Value) => {
  if (credential?.type === "key") return Auth.value(credential.key)
  if (credential?.type === "oauth") return Auth.value(credential.access)
  const value = model.request.body.apiKey ?? model.api.settings?.apiKey
  // An empty one, such as a variable that is not set leaves, says that the server asks for none.
  if (typeof value === "string" && value) return Auth.value(value)
}

/**
 * The environment's key of the providers whose loader on the other engine reads it before the saved one. Cloudflare's
 * does so only where the address asks for an account.
 */
export const environmentKey = (model: ModelV2.Info) => {
  if (model.providerID === "cloudflare-workers-ai" && model.api.url?.includes("${CLOUDFLARE_ACCOUNT_ID}"))
    return process.env.CLOUDFLARE_API_KEY
  if (model.providerID === "snowflake-cortex")
    return process.env.SNOWFLAKE_CORTEX_TOKEN ?? process.env.SNOWFLAKE_CORTEX_PAT
}

/** What a request says beside what the catalog has of its model. */
export type Asked = {
  readonly known?: ConfigSettled.Model
  /** The agent that answers. */
  readonly agent?: Pick<AgentV2.Info, "request">
}

/** The line a session's requests wait in at a model server someone hosts. */
export type Slots = {
  readonly slots: ModelSlots.Interface
  readonly priority: ModelSlots.Priority
  /** Every provider, so one that points at the same server and configures a smaller count holds these requests to it. */
  readonly providers?: readonly ProviderV2.Info[]
}

// Models whose provider passes every prompt on to other services (`forwards`, as Check models records for a LiteLLM
// proxy), so their steps are never counted as free local ones.
const forwarders = new WeakSet<Model>()

const withDefaults = (
  model: ModelV2.Info,
  route: AnyRoute,
  mayTrain: Effect.Effect<boolean>,
  slots: Slots | undefined,
  asked: Asked,
) => {
  const options = ModelOptions.lower(
    model,
    Object.fromEntries(Object.entries(model.request.body).filter(([key]) => key !== "apiKey")),
    asked.known,
    asked.agent?.request.body,
  )
  const trained = sendsToOpenRouter({ providerID: model.providerID, destinations: destinations(model) })
    ? withoutUnconsentedTraining(route, model.api.id, mayTrain)
    : route
  const routed = withSlots(trained, slots, model)
  return routed.with({
    provider: model.providerID,
    endpoint: model.api.url === undefined ? undefined : { baseURL: model.api.url },
    headers: options.betas?.length ? AnthropicMessages.withBetas(headersOf(model), options.betas) : headersOf(model),
    generation: options.generation,
    providerOptions: options.providerOptions,
    http: { body: options.body, query: queryOf(model) },
    limits: { context: model.limit.context, output: model.limit.output },
  })
}

const headersOf = (model: ModelV2.Info) =>
  Object.fromEntries(Object.entries(model.request.headers).filter(([, value]) => !/\{(?:env|file):[^}]+\}/.test(value)))

// As in a chat, the settings of a compatible server alone may add to its address.
const queryOf = (model: ModelV2.Info) => {
  const query = model.api.settings?.queryParams
  if (model.api.type !== "aisdk" || model.api.package !== "@ai-sdk/openai-compatible") return undefined
  if (typeof query !== "object" || query === null) return undefined
  return Object.fromEntries(Object.entries(query).map(([name, value]) => [name, String(value)]))
}

// Fallbacks, presets and plugins in a request to OpenRouter keep working, but some can let OpenRouter answer from another
// model's endpoints, including a free one or one whose provider may train on prompts (openRouterModelRouting). Such a
// request asks OpenRouter to deny data collection unless the user accepted the "May train on your prompts" notice in a
// session no invited guest has worked in. It is checked on the final overlay, after the model's, variant's,
// credential's and any plugin's body, as each request is sent, so a guest's later input is seen too.
const withoutUnconsentedTraining = (route: AnyRoute, modelID: string, mayTrain: Effect.Effect<boolean>) =>
  route.with({
    transport: {
      ...route.transport,
      prepare: (input: Parameters<AnyRoute["transport"]["prepare"]>[0]) =>
        Effect.gen(function* () {
          const body = input.request.http?.body
          if (!openRouterModelRouting(body, modelID).length || (yield* mayTrain))
            return yield* route.transport.prepare(input)
          return yield* route.transport.prepare({
            ...input,
            request: LLMRequest.update(input.request, {
              http: new HttpOptions({ ...input.request.http, body: denyDataCollection(body) }),
            }),
          })
        }),
    },
  })

// A request to a server on this computer or the user's network holds its place in the server's line until its reply
// ends, fails or is interrupted, so helpers on that server wait for it. It waits for a permit by the smallest
// `concurrency` its own provider or another one pointing at the same server sets, as V1 does, so requests from the two
// runners never take turns lifting the limit; with none set, ModelSlots holds the server to one. A cloud API gets a
// line only when such a provider sets `concurrency`, as in V1.
const withSlots = (route: AnyRoute, slots: Slots | undefined, model: ModelV2.Info) => {
  const at = model.api.url === undefined ? undefined : LocalPolicy.origin(model.api.url)
  const counts = [
    model.api.settings,
    ...(slots?.providers ?? []).flatMap((item) =>
      at && item.api.url !== undefined && LocalPolicy.origin(item.api.url) === at ? [item.api.settings] : [],
    ),
  ].flatMap((settings) => {
    const value = settings?.["concurrency"]
    return typeof value === "number" && value > 0 ? [value] : []
  })
  const permits = counts.length ? Math.min(...counts) : undefined
  const origin = ModelSlots.server(model.api.url) ?? (permits !== undefined ? at : undefined)
  if (!slots || !origin) return route
  return route.with({
    transport: {
      ...route.transport,
      frames: (...input: Parameters<AnyRoute["transport"]["frames"]>) =>
        Stream.unwrap(
          slots.slots.take({ origin, permits, priority: slots.priority }).pipe(
            // Only helpers are dropped for a new prompt, and a session's turn is never one.
            Effect.orDie,
            Effect.as(route.transport.frames(...input)),
          ),
        ),
    },
  })
}

// A level the model does not have never stops a turn: the request goes without one, as in a chat.
const withVariant = Effect.fnUntraced(function* (
  model: ModelV2.Info,
  variantID: ModelV2.VariantID | undefined,
  known: ConfigSettled.Model | undefined,
) {
  const id = variantID === "default" || variantID === undefined ? model.request.variant : variantID
  if (id === undefined) return model
  const variant = known ? levelOf(model, known.levels[id]) : model.variants.find((item) => item.id === id)
  if (!variant) {
    yield* Effect.logWarning("the model has no such effort level, so the request goes without one", {
      providerID: model.providerID,
      modelID: model.id,
      level: id,
    })
    return model
  }
  return produce(model, (draft) => {
    Object.assign(draft.request.headers, variant.headers)
    Object.assign(draft.request.body, mergeJsonRecords(model.request.body, variant.body))
  })
})

const levelOf = (model: ModelV2.Info, options: Readonly<Record<string, unknown>> | undefined) =>
  options && { headers: {}, body: spoken(model, options) }

// Options as the settings write them, in the words of the model's API.
const spoken = (model: ModelV2.Info, options: Readonly<Record<string, unknown>>) => {
  const name = model.api.type === "aisdk" ? model.api.package : undefined
  return ConfigProviderOptionsV1.get(name).request(ConfigProviderOptionsV1.told(options, name))
}

// An agent's sampling fields have a place of their own (ModelOptions.lower), and an agent names no key and no address.
const NOT_MERGED = ["temperature", "top_p", "option_sampling", "apiKey", "baseURL"]

// Each of these wins over the ones before it: what a chat says by default, the model's own options, the agent's.
const withOptions = (model: ModelV2.Info, asked: Asked) => {
  const own = asked.agent?.request.body ?? {}
  return produce(model, (draft) => {
    Object.assign(
      draft.request.body,
      mergeJsonRecords(
        spoken(model, asked.known?.defaults.options ?? {}),
        model.request.body,
        spoken(model, Object.fromEntries(Object.entries(own).filter(([key]) => !NOT_MERGED.includes(key)))),
        model.api.type === "aisdk" &&
          model.api.package === "@ai-sdk/openai-compatible" &&
          Predicate.isObject(own.option_sampling)
          ? own.option_sampling
          : undefined,
      ),
    )
  })
}

const accountNames = Object.values(AgentApi.ACCOUNT_VALUES)

// An account value comes from what was saved with the key and from the environment, in the order the other engine's
// provider loaders read them: Azure's comes from the settings, then the key, then the environment, Cloudflare's from
// the environment first. No other name is filled in, so an address cannot ask for anything else in the environment.
const withAccount = (
  url: string,
  settings: Readonly<Record<string, unknown>> | undefined,
  metadata: Readonly<Record<string, unknown>> | undefined,
) =>
  Object.entries(AgentApi.ACCOUNT_VALUES).reduce((result, [name, field]) => {
    const value = (
      name === "AZURE_RESOURCE_NAME"
        ? [settings?.[field], metadata?.[field], process.env[name]]
        : [process.env[name], metadata?.[field]]
    ).find((item) => typeof item === "string" && item.trim() !== "")
    return typeof value === "string" ? result.replaceAll(`\${${name}}`, encodeURIComponent(value)) : result
  }, url)

const apiName = (model: ModelV2.Info) =>
  model.api.type === "aisdk" ? `${model.api.type}:${model.api.package}` : model.api.type

export const fromCatalogModel = (
  model: ModelV2.Info,
  credential?: Credential.Value,
  /** Whether the user accepted the "May train on your prompts" notice and no invited guest has worked in the session. */
  mayTrain: Effect.Effect<boolean> = Effect.succeed(false),
  slots?: Slots,
  asked: Asked = {},
): Effect.Effect<Model, UnsupportedApiError | UnsafeEndpointError> => {
  const metadata = credential?.type === "key" ? credential.metadata : undefined
  const resolved =
    metadata === undefined && !model.api.url?.includes("${") && !accountNames.some((name) => name in model.request.body)
      ? model
      : produce(model, (draft) => {
          if (draft.api.url) draft.api.url = withAccount(draft.api.url, model.api.settings, metadata)
          Object.assign(draft.request.body, metadata)
          // These say which address is asked, and an API that does not know them refuses them in a request.
          for (const name of accountNames) delete draft.request.body[name]
        })
  const key = apiKey(resolved, credential)
  // As in a chat, a header the settings write themselves is sent instead of the key.
  const written = (name: string) => Object.keys(headersOf(resolved)).some((header) => header.toLowerCase() === name)
  const settled = (built: Model) => {
    if (resolved.api.settings?.["forwards"] === true) forwarders.add(built)
    if (resolved.freeModel && resolved.freeModel.dataPolicy !== "no-training") withheldScreenshots.add(built)
    return withPricing(built, resolved.cost)
  }
  if (resolved.api.url && (resolved.api.url.includes("${") || !WorkspaceTrust.userRemoteUrlAllowed(resolved.api.url))) {
    return Effect.fail(
      new UnsafeEndpointError({ providerID: resolved.providerID, modelID: resolved.id, url: resolved.api.url }),
    )
  }
  if (resolved.api.type === "aisdk" && resolved.api.package === "@ai-sdk/openai") {
    return Effect.succeed(
      settled(
        withDefaults(resolved, OpenAIResponses.route, mayTrain, slots, asked)
          .with({ auth: key === undefined || written("authorization") ? Auth.none : Auth.bearer(key) })
          .model({ id: resolved.api.id }),
      ),
    )
  }
  if (resolved.api.type === "aisdk" && resolved.api.package === "@ai-sdk/anthropic") {
    return Effect.succeed(
      settled(
        withDefaults(resolved, AnthropicMessages.route, mayTrain, slots, asked)
          .with({ auth: key === undefined || written("x-api-key") ? Auth.none : Auth.header("x-api-key", key) })
          .model({ id: resolved.api.id }),
      ),
    )
  }
  if (resolved.api.type === "aisdk" && resolved.api.package === "@ai-sdk/openai-compatible" && resolved.api.url) {
    return Effect.succeed(
      settled(
        withDefaults(resolved, OpenAICompatibleChat.route, mayTrain, slots, asked)
          .with({ auth: key === undefined || written("authorization") ? Auth.none : Auth.bearer(key) })
          .model({ id: resolved.api.id }),
      ),
    )
  }
  return Effect.fail(
    new UnsupportedApiError({
      providerID: resolved.providerID,
      modelID: resolved.id,
      api: apiName(resolved),
    }),
  )
}

export const resolve = (
  session: Pick<SessionSchema.Info, "model" | "parentID">,
  model: ModelV2.Info,
  credential?: Credential.Value,
  mayTrain?: Effect.Effect<boolean>,
  slots?: ModelSlots.Interface,
  /** Every provider, for the smallest count a provider pointing at the same server configures. */
  providers?: readonly ProviderV2.Info[],
  asked: Asked = {},
) =>
  withVariant(withOptions(model, asked), session.model?.variant, asked.known).pipe(
    Effect.flatMap((model) =>
      fromCatalogModel(
        model,
        credential,
        mayTrain,
        slots ? { slots, priority: session.parentID ? "subagent" : "user", providers } : undefined,
        asked,
      ),
    ),
  )

export const supported = (model: ModelV2.Info) =>
  model.providerID === ModelPlans.PROVIDER_ID ||
  requiresFreeRoute(model) ||
  (model.api.type === "aisdk" && AgentApi.callable(model.api))

// A free OpenRouter model configured under another name, or under a provider of another name pointed at openrouter.ai,
// is judged by the API ID it sends, so it takes the free route too, which refuses a model it has not reviewed.
function requiresFreeRoute(model: ModelV2.Info) {
  return (
    model.providerID === "vector" ||
    !!model.freeModel ||
    sendsToOpenRouterFree({
      providerID: model.providerID,
      id: model.id,
      apiID: model.api.id,
      destinations: destinations(model),
      price: model.cost.find((cost) => !cost.tier),
    })
  )
}

// Where the SDK packages send a model's requests when the catalog names no address.
const PACKAGE_ORIGINS: Record<string, string> = {
  "@ai-sdk/openai": "https://api.openai.com",
  "@ai-sdk/anthropic": "https://api.anthropic.com",
}

/**
 * Vector Local keeps every model call on the model servers on the list, as the V1 provider does: a turn on any other
 * model fails here, before a route is built or a stream starts, with the notice the V1 provider gives. A listed
 * server's identity is checked against its pin first (Holds.check), so a server that answers as a different one, or
 * says the model runs elsewhere, is refused here too. Nothing is logged, since no model request is made.
 */
export const allowedInLocal = (model: ModelV2.Info, holds?: LocalProbe.Holds) =>
  Effect.gen(function* () {
    const policy = Egress.policy()
    if (!policy.enabled) return
    const url = address(model)
    if (holds && url) yield* Effect.promise(() => holds.check(url, policy, [model.api.id]))
    const reason = localRefusal(model, policy, holds)
    if (reason === undefined) return
    return yield* new OffInLocalError({ providerID: model.providerID, modelID: model.id, reason })
  })

// Why Vector Local refuses a model, or undefined when its requests go to a model server on the list. Vector's own
// models (free models and Vector Codium) and an Ollama cloud model (by its name, or by what its server said when it
// was checked) are never allowed, nor is one whose address is unknown.
function localRefusal(model: ModelV2.Info, policy: LocalMode.Policy, holds?: LocalProbe.Holds) {
  if (model.providerID === ModelPlans.PROVIDER_ID || requiresFreeRoute(model)) return OFF_IN_LOCAL.vector
  const url = address(model)
  if (!url) return OFF_IN_LOCAL.unknown
  if (
    holds
      ? holds.passesOn(url, [model.api.id], policy)
      : ModelSlots.server(url, policy) && OllamaServer.cloud({ name: model.api.id })
  )
    return OFF_IN_LOCAL.ollama
  const held = holds?.held(url)
  if (held) return held
  const verdict = LocalPolicy.decide(policy, { purpose: "inference", url, source: LocalSources.inference(url) })
  if (verdict.decision === "allow") return undefined
  return verdict.rule === "not-allowable" ? OFF_IN_LOCAL.cloud(LocalPolicy.origin(url) ?? url) : OFF_IN_LOCAL.listed
}

// Where a model's requests go: its catalog address, or the SDK package's own.
function address(model: ModelV2.Info) {
  return model.api.url ?? (model.api.type === "aisdk" ? PACKAGE_ORIGINS[model.api.package] : undefined)
}

// Whatever decides where a model's requests go.
function destinations(model: ModelV2.Info) {
  return [model.api.url, model.request.body.baseURL, model.api.type === "aisdk" ? model.api.package : undefined]
}

/** Resolves models from the catalog belonging to the current Location runtime. */
export const locationLayer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const catalog = yield* Catalog.Service
    const integrations = yield* Integration.Service
    const freeModels = yield* FreeModels.Service
    const modelPlans = yield* ModelPlans.Service
    const freeCredentials = yield* FreeModels.CredentialsService
    const guests = yield* FreeModelGuests.Service
    // Optional so a resolver built without the process's lines, as in tests, sends requests as they come.
    const slots = Option.getOrUndefined(yield* Effect.serviceOption(ModelSlots.Service))
    // Optional for the same reason; the HTTP client model calls go through checks the pin again either way.
    const holds = Option.getOrUndefined(yield* Effect.serviceOption(LocalProbe.HoldsService))
    const agents = Option.getOrUndefined(yield* Effect.serviceOption(AgentV2.Service))
    const config = Option.getOrUndefined(yield* Effect.serviceOption(Config.Service))
    return Service.of({
      resolve: Effect.fn("SessionRunnerModel.resolve")(function* (session, agent) {
        if (config?.problem) return yield* new SettingsInvalidError({ message: config.problem })
        const answers = agent ?? (yield* agents?.select(session.agent) ?? Effect.succeed(undefined))?.info
        const selected = yield* select(catalog, session, answers)
        yield* allowedInLocal(selected, holds)
        const known =
          config?.model && selected.api.type === "aisdk"
            ? yield* config.model({
                providerID: selected.providerID,
                id: selected.id,
                api: selected.api,
                output: selected.limit.output,
              })
            : undefined
        // Vector's own models take the sampling fields and no other option, as in a chat.
        const sampling = ModelOptions.lower(selected, {}, known, answers?.request.body).generation
        if (selected.providerID === ModelPlans.PROVIDER_ID)
          return withPricing(modelPlanRoute(selected, modelPlans, freeCredentials, sampling), selected.cost)
        // Configuration can overwrite API metadata or add a free ID after catalog validation.
        // Free intent always crosses the final eligibility and zero-price request guard.
        if (requiresFreeRoute(selected))
          return withFreeRoute(
            freeModelRoute(selected, freeModels, freeCredentials, guests.marked(session.id), sampling),
            selected.freeModel,
          )
        const provider = yield* catalog.provider.get(selected.providerID)
        const integrationID = provider?.integrationID ?? Integration.ID.make(selected.providerID)
        const connection = yield* integrations.connection.active(integrationID)
        // A key in the settings, an empty one too, wins over the one saved in the app and the environment's, as on the
        // other engine. A sign-in header the settings write goes beside the key.
        const carried = typeof (selected.request.body.apiKey ?? selected.api.settings?.apiKey) === "string"
        const credential =
          connection && !((connection.type === "env" || Credential.isAppKey(connection.id)) && carried)
            ? yield* integrations.connection.resolve(connection)
            : undefined
        const first = carried ? undefined : environmentKey(selected)
        if (config?.current && connection?.type === "credential" && credential?.type === "key") {
          const current = yield* config
            .current({ providerID: selected.providerID, integrationID, key: credential.key })
            .pipe(Effect.mapError((error) => new SettingsInvalidError({ message: error.message })))
          if (!current)
            return yield* new SettingsChangedError({
              providerID: selected.providerID,
              name: provider?.name || selected.providerID,
            })
        }
        const own = answers?.model
        // The answering agent's own level is for its own model. A session stored without a level reads "default".
        const level =
          (session.model?.variant ?? "default") === "default" &&
          own?.id === selected.id &&
          own.providerID === selected.providerID
            ? own.variant
            : session.model?.variant
        return yield* resolve(
          { ...session, model: { id: selected.id, providerID: selected.providerID, variant: level } },
          selected,
          // The account saved beside the other key still says which address is asked.
          first ? { ...(credential?.type === "key" ? credential : {}), type: "key", key: first } : credential,
          // Read as each request is sent. The owner's acceptance never covers a guest's input.
          guests
            .marked(session.id)
            .pipe(Effect.flatMap((guest) => (guest ? Effect.succeed(false) : freeModels.trainingConsent()))),
          slots,
          slots ? yield* catalog.provider.all() : undefined,
          { known, agent: answers },
        )
      }),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer: locationLayer,
  deps: [
    Catalog.node,
    Integration.node,
    FreeModels.node,
    FreeModels.credentialsNode,
    FreeModelGuests.node,
    ModelPlans.node,
    ModelSlots.node,
    LocalProbe.holdsNode,
    AgentV2.node,
    Config.node,
  ],
})

/**
 * The catalog model a session's next turn runs on: the session's own, else the answering agent's, else the default,
 * else an automatic choice. Exported so a check made before a prompt is admitted, such as the server's guest check,
 * judges the same model.
 */
export const select = Effect.fn("SessionRunnerModel.select")(function* (
  catalog: Catalog.Interface,
  session: Pick<SessionSchema.Info, "id" | "model">,
  agent?: Pick<AgentV2.Info, "model">,
) {
  const chosen = session.model ?? agent?.model
  // Location plugins populate and filter the catalog asynchronously during layer startup.
  const defaultModel = chosen
    ? undefined
    : yield* catalog.model
        .default()
        .pipe(
          Effect.mapError((error) =>
            error._tag === "Catalog.DefaultModelUnavailableError"
              ? new ModelUnavailableError({ providerID: error.providerID, modelID: error.modelID })
              : new ModelNotSelectedError({ sessionID: session.id }),
          ),
        )
  const selected = chosen
    ? // A session on Vector's shared allowance stays there, even when the user's own OpenRouter account lists the
      // same model; only a free-model resume moves it to that account, by switching the session's model.
      (yield* catalog.model.available()).find(
        (model) => model.id === chosen.id && model.providerID === chosen.providerID,
      )
    : defaultModel && supported(defaultModel)
      ? defaultModel
      : yield* catalog.model.available().pipe(Effect.map(automaticModel))
  if (!selected && chosen)
    return yield* new ModelUnavailableError({
      providerID: chosen.providerID,
      modelID: chosen.id,
    })
  if (!selected) return yield* new ModelNotSelectedError({ sessionID: session.id })
  return selected
})

// Codium spends the account's credits, so it is never chosen automatically. Nor is a free model that may train on
// prompts: its notice is accepted for a model someone chose, not for one picked for them.
// With Vector Local on, only a model on a server on the list is chosen.
const automaticModel = (models: readonly ModelV2.Info[]) => {
  const policy = Egress.policy()
  return models.find(
    (model) =>
      supported(model) &&
      model.providerID !== ModelPlans.PROVIDER_ID &&
      !freeModelMayTrain(model) &&
      (!policy.enabled || localRefusal(model, policy) === undefined),
  )
}
