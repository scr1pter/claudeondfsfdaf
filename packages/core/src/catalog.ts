import { providerEnabled } from "./provider-policy"
export * as Catalog from "./catalog"

import { makeLocationNode } from "./effect/app-node"
import { Array, Context, Effect, Layer, Option, Order, pipe, Schema } from "effect"
import { Catalog } from "@vectordevai/schema/catalog"
import { ModelV2 } from "./model"
import { ModelPlanStatus } from "./model-plan-status"
import { ProviderV2 } from "./provider"
import { EventV2 } from "./event"
import { Policy } from "./policy"
import { State } from "./state"
import { Integration } from "./integration"
import { ConfigProviderOptionsV1 } from "./v1/config/provider-options"
import { FREE_ROUTER_ID, isFreeModelRef } from "@vectordevai/schema/free-model"

export type ProviderRecord = {
  provider: ProviderV2.MutableInfo
  models: Map<ModelV2.ID, ModelV2.MutableInfo>
  /** A config names this provider, so it is listed with or without a key (Draft.provider.configure). */
  configured?: boolean
}

export type DefaultModel = { providerID: ProviderV2.ID; modelID: ModelV2.ID }

export class DefaultModelUnavailableError extends Schema.TaggedErrorClass<DefaultModelUnavailableError>()(
  "Catalog.DefaultModelUnavailableError",
  { providerID: ProviderV2.ID, modelID: ModelV2.ID },
) {
  override get message() {
    return `Free model unavailable: ${this.providerID}/${this.modelID}. Choose another free model.`
  }
}

export class FreeModelsUnavailableError extends Schema.TaggedErrorClass<FreeModelsUnavailableError>()(
  "Catalog.FreeModelsUnavailableError",
  {},
) {
  override get message() {
    return "No verified free OpenRouter models are available. Try again later or explicitly select another model."
  }
}

export const PolicyActions = Schema.Literals(["provider.use"])

// The headers a V1 config's options.apiKey becomes for OpenAI, Anthropic, Google and Azure.
const KEY_HEADERS = new Set(["authorization", "x-api-key", "x-goog-api-key", "api-key"])

/**
 * Whether a provider or model carries a key itself, such as one its config or a plugin set: in the request body, an SDK
 * setting or an auth header, the places v1/config/provider-options.ts puts a V1 config's options.apiKey.
 */
export function carriesKey(item: Pick<ProviderV2.Info, "api" | "request">) {
  if (typeof item.request.body.apiKey === "string") return true
  if (typeof item.api.settings?.apiKey === "string") return true
  return Object.keys(item.request.headers).some((name) => KEY_HEADERS.has(name.toLowerCase()))
}

// A model with a package of its own sends the key in the settings as that package does, so it leaves out the header the
// provider's package makes of it.
function providerHeaders(provider: ProviderV2.Info, model: ModelV2.Info) {
  const headers = provider.request.headers
  if (provider.api.type !== "aisdk" || model.api.type !== "aisdk" || provider.api.package === model.api.package)
    return headers
  const key = ConfigProviderOptionsV1.get(provider.api.package).provider({ apiKey: provider.api.settings?.apiKey })
  return Object.fromEntries(Object.entries(headers).filter(([name, value]) => key.headers?.[name] !== value))
}

export const Event = Catalog.Event

type Data = {
  providers: Map<ProviderV2.ID, ProviderRecord>
  defaultModel?: DefaultModel
}

export type Draft = {
  provider: {
    list: () => readonly ProviderRecord[]
    get: (providerID: ProviderV2.ID) => ProviderRecord | undefined
    update: (providerID: ProviderV2.ID, fn: (provider: ProviderV2.MutableInfo) => void) => void
    /**
     * Lists the provider whether or not it has a key, as V1 lists every provider a config names. A keyless local server,
     * such as LM Studio's, shares a built-in integration's ID and would otherwise wait for that integration's key.
     */
    configure: (providerID: ProviderV2.ID) => void
    remove: (providerID: ProviderV2.ID) => void
  }
  model: {
    get: (providerID: ProviderV2.ID, modelID: ModelV2.ID) => ModelV2.Info | undefined
    update: (providerID: ProviderV2.ID, modelID: ModelV2.ID, fn: (model: ModelV2.MutableInfo) => void) => void
    remove: (providerID: ProviderV2.ID, modelID: ModelV2.ID) => void
    default: {
      get: () => DefaultModel | undefined
      set: (providerID: ProviderV2.ID, modelID: ModelV2.ID) => void
    }
  }
}

export interface Interface extends State.Transformable<Draft> {
  readonly provider: {
    readonly get: (providerID: ProviderV2.ID) => Effect.Effect<ProviderV2.Info | undefined>
    readonly all: () => Effect.Effect<ProviderV2.Info[]>
    readonly available: () => Effect.Effect<ProviderV2.Info[]>
  }
  readonly model: {
    readonly get: (providerID: ProviderV2.ID, modelID: ModelV2.ID) => Effect.Effect<ModelV2.Info | undefined>
    readonly all: () => Effect.Effect<ModelV2.Info[]>
    readonly available: () => Effect.Effect<ModelV2.Info[]>
    readonly default: () => Effect.Effect<
      ModelV2.Info | undefined,
      DefaultModelUnavailableError | FreeModelsUnavailableError
    >
    readonly small: (providerID: ProviderV2.ID) => Effect.Effect<ModelV2.Info | undefined>
  }
}

export class Service extends Context.Service<Service, Interface>()("@vector/v2/Catalog") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const events = yield* EventV2.Service
    const policy = yield* Policy.Service
    const integrations = yield* Integration.Service

    const available = (record: ProviderRecord, integration: Integration.Info | undefined) => {
      const provider = record.provider
      if (provider.disabled) return false
      if (record.configured) return true
      if (carriesKey(provider)) return true
      if (integration?.connections.length) return true
      return provider.integrationID === undefined && !integration
    }

    const projectModel = (model: ModelV2.Info, provider: ProviderV2.Info) => {
      const api =
        model.api.type === "native" && !model.api.url && Object.keys(model.api.settings).length === 0
          ? { ...provider.api, id: model.api.id }
          : model.api.type === "aisdk" && provider.api.type === "aisdk" && !model.api.url
            ? { ...model.api, url: provider.api.url, settings: { ...provider.api.settings, ...model.api.settings } }
            : model.api.type === "aisdk" && provider.api.type === "aisdk"
              ? { ...model.api, settings: { ...provider.api.settings, ...model.api.settings } }
              : model.api
      const request = {
        headers: { ...providerHeaders(provider, model), ...model.request.headers },
        body: { ...provider.request.body, ...model.request.body },
        variant: model.request.variant,
      }
      return ModelV2.Info.make({
        ...model,
        api,
        request,
      })
    }

    const normalizeApi = (item: ProviderV2.MutableInfo | ModelV2.MutableInfo) => {
      if (typeof item.request.body.baseURL !== "string") return
      item.api.url = item.request.body.baseURL
      delete item.request.body.baseURL
    }

    const state = State.create<Data, Draft>({
      initial: () => ({ providers: new Map() }),
      draft: (draft) => {
        // State rebuilds this API before publishing, so mutable plugin records cannot change their identities.
        for (const [providerID, record] of draft.providers) {
          record.provider.id = providerID
          for (const [modelID, model] of record.models) {
            model.id = modelID
            model.providerID = providerID
          }
        }
        const result: Draft = {
          provider: {
            list: () => Array.fromIterable(draft.providers.values()) as ProviderRecord[],
            get: (providerID) => draft.providers.get(providerID),
            update: (providerID, fn) => {
              let current = draft.providers.get(providerID)
              if (!current) {
                current = {
                  provider: ProviderV2.Info.empty(providerID) as ProviderV2.MutableInfo,
                  models: new Map<ModelV2.ID, ModelV2.MutableInfo>(),
                }
                draft.providers.set(providerID, current)
              }
              fn(current.provider)
              current.provider.id = providerID
              normalizeApi(current.provider)
            },
            configure: (providerID) => {
              const current = draft.providers.get(providerID)
              if (current) current.configured = true
            },
            remove: (providerID) => {
              draft.providers.delete(providerID)
            },
          },
          model: {
            get: (providerID, modelID) => draft.providers.get(providerID)?.models.get(modelID),
            update: (providerID, modelID, fn) => {
              let record = draft.providers.get(providerID)
              if (!record) {
                record = {
                  provider: ProviderV2.Info.empty(providerID) as ProviderV2.MutableInfo,
                  models: new Map<ModelV2.ID, ModelV2.MutableInfo>(),
                }
                draft.providers.set(providerID, record)
              }
              const model =
                record.models.get(modelID) ?? (ModelV2.Info.empty(providerID, modelID) as ModelV2.MutableInfo)
              if (!record.models.has(modelID)) record.models.set(modelID, model)
              fn(model)
              model.id = modelID
              model.providerID = providerID
              normalizeApi(model)
            },
            remove: (providerID, modelID) => {
              draft.providers.get(providerID)?.models.delete(modelID)
            },
            default: {
              get: () => draft.defaultModel,
              set: (providerID, modelID) => {
                draft.defaultModel = { providerID, modelID }
              },
            },
          },
        }
        return result
      },
      finalize: Effect.fn("CatalogV2.finalize")(function* (catalog) {
        for (const record of [...catalog.provider.list()]) {
          if (!providerEnabled(record.provider.id)) catalog.provider.remove(record.provider.id)
        }
        if (policy.hasStatements()) {
          for (const record of [...catalog.provider.list()]) {
            if ((yield* policy.evaluate("provider.use", record.provider.id, "allow")) === "deny") {
              catalog.provider.remove(record.provider.id)
            }
          }
        }
        yield* events.publish(Event.Updated, {})
      }),
    })
    const result: Interface = {
      transform: state.transform,
      reload: state.reload,

      provider: {
        get: Effect.fn("CatalogV2.provider.get")(function* (providerID) {
          return state.get().providers.get(providerID)?.provider
        }),

        all: Effect.fn("CatalogV2.provider.all")(function* () {
          return Array.fromIterable(state.get().providers.values()).map((record) => record.provider)
        }),

        available: Effect.fn("CatalogV2.provider.available")(function* () {
          const active = new Map((yield* integrations.list()).map((integration) => [integration.id, integration]))
          return Array.fromIterable(state.get().providers.values())
            .filter((record) =>
              available(record, active.get(record.provider.integrationID ?? Integration.ID.make(record.provider.id))),
            )
            .map((record) => record.provider)
        }),
      },

      model: {
        get: Effect.fn("CatalogV2.model.get")(function* (providerID, modelID) {
          const record = state.get().providers.get(providerID)
          if (!record) return
          const model = record.models.get(modelID)
          return model && projectModel(model, record.provider)
        }),

        all: Effect.fn("CatalogV2.model.all")(function* () {
          return pipe(
            Array.fromIterable(state.get().providers.values()),
            Array.flatMap((record) => {
              return Array.fromIterable(record.models.values()).map((model) => projectModel(model, record.provider))
            }),
            Array.sortWith((item) => item.time.released, Order.flip(Order.Number)),
          )
        }),

        available: Effect.fn("CatalogV2.model.available")(function* () {
          const providers = new Set((yield* result.provider.available()).map((provider) => provider.id))
          return (yield* result.model.all()).filter((model) => providers.has(model.providerID) && model.enabled)
        }),

        default: Effect.fn("CatalogV2.model.default")(function* () {
          const defaultModel = state.get().defaultModel
          if (defaultModel) {
            // A configured Vector model stays on the shared allowance, even when an OpenRouter account of the user's
            // own lists the same model.
            const provider = yield* result.provider.get(defaultModel.providerID)
            if (provider && (yield* result.provider.available()).some((item) => item.id === provider.id)) {
              const model = yield* result.model.get(defaultModel.providerID, defaultModel.modelID)
              if (model?.enabled) return model
            }
            if (isFreeModelRef(defaultModel)) return yield* new DefaultModelUnavailableError(defaultModel)
          }

          const models = yield* result.model.available()
          // A model whose provider may train on prompts is never picked ahead of a no-training one.
          const mayTrain = (model: ModelV2.Info) =>
            Number(!!model.freeModel?.dataPolicy && model.freeModel.dataPolicy !== "no-training")
          // OpenRouter's free router picks a model at random, so it is never chosen for anyone.
          const free = models
            .filter((model) => model.freeModel?.source === "openrouter" && model.id !== FREE_ROUTER_ID)
            .toSorted((a, b) => mayTrain(a) - mayTrain(b) || b.limit.context - a.limit.context)[0]
          if (free) return free
          if ((yield* result.provider.available()).some((provider) => provider.id === "openrouter"))
            return yield* new FreeModelsUnavailableError()
          // Connected providers first, then Vector's shared free models. Codium spends the account's credits, so it
          // is never chosen automatically.
          const runnable = models.filter(
            (model) => model.providerID !== ModelPlanStatus.PROVIDER_ID && model.id !== FREE_ROUTER_ID,
          )
          const connected = runnable.filter((model) => model.providerID !== "vector")
          return Option.getOrUndefined(
            pipe(
              connected.length ? connected : runnable,
              Array.sortWith((item) => item.time.released, Order.flip(Order.Number)),
              Array.head,
            ),
          )
        }),

        small: Effect.fn("CatalogV2.model.small")(function* (providerID) {
          const record = state.get().providers.get(providerID)
          if (!record) return
          const provider = record.provider

          // TODO: Remove these provider-specific assumptions once model syncing reliably reports available deployments.
          if (providerID === ProviderV2.ID.azure || providerID === ProviderV2.ID.make("azure-cognitive-services")) {
            return
          }

          const candidates = pipe(
            Array.fromIterable(record.models.values()),
            Array.filter(
              (model) =>
                model.providerID === providerID &&
                model.enabled &&
                model.status === "active" &&
                model.capabilities.input.some((item) => item.startsWith("text")) &&
                model.capabilities.output.some((item) => item.startsWith("text")),
            ),
            Array.map((model) => ({
              model,
              cost: model.cost[0] ? model.cost[0].input + model.cost[0].output : 999,
              age: (Date.now() - model.time.released) / (1000 * 60 * 60 * 24 * 30),
              small: SMALL_MODEL_RE.test(`${model.id} ${model.family ?? ""} ${model.name}`.toLowerCase()),
            })),
            Array.filter((item) => item.cost >= 0 && item.age <= 18),
          )

          const pick = (items: typeof candidates) => {
            const maxCost = Math.max(...items.map((item) => item.cost), 0.01)
            const maxAge = Math.max(...items.map((item) => item.age), 0.01)
            return pipe(
              items,
              Array.sortWith((item) => (item.cost / maxCost) * 0.8 + (item.age / maxAge) * 0.2, Order.Number),
              Array.map((item) => projectModel(item.model, provider)),
              Array.head,
            )
          }

          return Option.getOrUndefined(
            pipe(
              candidates,
              Array.filter((item) => item.small),
              (items) => (items.length > 0 ? pick(items) : pick(candidates)),
            ),
          )
        }),
      },
    }

    return Service.of(result)
  }),
)

const SMALL_MODEL_RE = /\b(nano|flash|lite|mini|haiku|small|fast)\b/

export const locationLayer = layer.pipe(
  Layer.provideMerge(Integration.locationLayer),
  Layer.provideMerge(Policy.locationLayer),
)

export const node = makeLocationNode({ service: Service, layer, deps: [EventV2.node, Policy.node, Integration.node] })
