import { describe, expect } from "bun:test"
import { Effect, Fiber, Layer, Stream } from "effect"
import { Catalog } from "@vectordevai/core/catalog"
import { Integration } from "@vectordevai/core/integration"
import { Credential } from "@vectordevai/core/credential"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { EventV2 } from "@vectordevai/core/event"
import { Location } from "@vectordevai/core/location"
import { ModelV2 } from "@vectordevai/core/model"
import { Policy } from "@vectordevai/core/policy"
import { ProviderV2 } from "@vectordevai/core/provider"
import { AbsolutePath } from "@vectordevai/core/schema"
import { location } from "./fixture/location"
import { testEffect } from "./lib/effect"

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Expected value")
  return value
}

const locationLayer = Layer.succeed(
  Location.Service,
  Location.Service.of(location({ directory: AbsolutePath.make("test") })),
)
const catalogLayer = AppNodeBuilder.build(
  LayerNode.group([Catalog.node, EventV2.node, Credential.node, Integration.node, Policy.node]),
  [[Location.node, locationLayer]],
)
const it = testEffect(catalogLayer)

describe("CatalogV2", () => {
  it.effect("publishes an updated event after catalog changes", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      const events = yield* EventV2.Service
      const updated = yield* events
        .subscribe(Catalog.Event.Updated)
        .pipe(Stream.take(1), Stream.runCollect, Effect.forkScoped)
      yield* Effect.yieldNow

      yield* catalog.transform((editor) => editor.provider.update(ProviderV2.ID.make("lmstudio"), () => {}))

      expect((yield* Fiber.join(updated)).length).toBe(1)
    }),
  )

  it.effect("derives availability from active credentials without changing provider state", () => {
    const integrationID = Integration.ID.make("lmstudio")
    const localCatalogLayer = Layer.fresh(
      AppNodeBuilder.build(LayerNode.group([Catalog.node, Credential.node]), [[Location.node, locationLayer]]),
    )

    return Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      const credentials = yield* Credential.Service
      yield* catalog.transform((editor) => editor.provider.update(ProviderV2.ID.make("lmstudio"), () => {}))
      yield* credentials.create({
        integrationID,
        label: "First",
        value: Credential.Key.make({ type: "key", key: "first", metadata: { tenant: "one" } }),
      })

      expect((yield* catalog.provider.available()).map((provider) => provider.id)).toEqual([
        ProviderV2.ID.make("lmstudio"),
      ])
      expect(required(yield* catalog.provider.get(ProviderV2.ID.make("lmstudio"))).request.body).toEqual({})
      yield* credentials.create({
        integrationID,
        label: "Second",
        value: Credential.Key.make({ type: "key", key: "second", metadata: { tenant: "two" } }),
      })
      expect((yield* catalog.provider.available()).map((provider) => provider.id)).toEqual([
        ProviderV2.ID.make("lmstudio"),
      ])
      expect(required(yield* catalog.provider.get(ProviderV2.ID.make("lmstudio"))).request.body).toEqual({})
    }).pipe(Effect.provide(localCatalogLayer))
  })

  it.effect("derives availability from a provider's integration", () => {
    const integrationID = Integration.ID.make("vercel")
    const providerID = ProviderV2.ID.make("cerebras")
    const localCatalogLayer = Layer.fresh(
      AppNodeBuilder.build(LayerNode.group([Catalog.node, Credential.node, Integration.node]), [
        [Location.node, locationLayer],
      ]),
    )

    return Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      yield* (yield* Integration.Service).transform((editor) => editor.update(integrationID, () => {}))
      yield* catalog.transform((editor) =>
        editor.provider.update(providerID, (provider) => {
          provider.integrationID = integrationID
        }),
      )
      expect(yield* catalog.provider.available()).toEqual([])

      yield* (yield* Credential.Service).create({
        integrationID,
        value: Credential.Key.make({ type: "key", key: "secret" }),
      })

      expect((yield* catalog.provider.available()).map((provider) => provider.id)).toEqual([providerID])
    }).pipe(Effect.provide(localCatalogLayer))
  })

  it.effect("projects environment connections without a catalog plugin", () =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const previous = process.env.CATALOG_TEST_API_KEY
        process.env.CATALOG_TEST_API_KEY = "secret"
        return previous
      }),
      () =>
        Effect.gen(function* () {
          const catalog = yield* Catalog.Service
          const integrations = yield* Integration.Service
          const providerID = ProviderV2.ID.make("lmstudio")
          yield* integrations.transform((editor) =>
            editor.method.update({
              integrationID: Integration.ID.make(providerID),
              method: { type: "env", names: ["CATALOG_TEST_API_KEY"] },
            }),
          )
          yield* catalog.transform((editor) => editor.provider.update(providerID, () => {}))

          expect((yield* catalog.provider.available()).map((provider) => provider.id)).toContain(providerID)
        }),
      (previous) =>
        Effect.sync(() => {
          if (previous === undefined) delete process.env.CATALOG_TEST_API_KEY
          else process.env.CATALOG_TEST_API_KEY = previous
        }),
    ),
  )

  // A plugin, not only a config, can give a provider its key in any place one is sent from.
  it.effect("counts a key the provider carries in its body, SDK settings or any auth header", () =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const previous = process.env.CATALOG_TEST_UNSET_KEY
        delete process.env.CATALOG_TEST_UNSET_KEY
        return previous
      }),
      () =>
        Effect.gen(function* () {
          const catalog = yield* Catalog.Service
          const integrations = yield* Integration.Service
          const keys: Record<string, (provider: ProviderV2.MutableInfo) => void> = {
            groq: (provider) => {
              provider.request.body.apiKey = "k"
            },
            lmstudio: (provider) => {
              provider.api = { type: "aisdk", package: "@ai-sdk/openai-compatible", settings: { apiKey: "k" } }
            },
            openai: (provider) => {
              provider.request.headers.Authorization = "Bearer k"
            },
            anthropic: (provider) => {
              provider.request.headers["x-api-key"] = "k"
            },
            google: (provider) => {
              provider.request.headers["x-goog-api-key"] = "k"
            },
            azure: (provider) => {
              provider.request.headers["api-key"] = "k"
            },
            mistral: (provider) => {
              provider.request.headers["x-title"] = "Vector"
            },
          }
          // Each waits on an integration with no connection, as a built-in provider without its environment key does.
          yield* integrations.transform((editor) =>
            Object.keys(keys).forEach((id) =>
              editor.method.update({
                integrationID: Integration.ID.make(id),
                method: { type: "env", names: ["CATALOG_TEST_UNSET_KEY"] },
              }),
            ),
          )
          yield* catalog.transform((editor) =>
            Object.entries(keys).forEach(([id, give]) => editor.provider.update(ProviderV2.ID.make(id), give)),
          )

          expect((yield* catalog.provider.all()).map((provider) => provider.id as string).toSorted()).toEqual(
            Object.keys(keys).toSorted(),
          )
          expect((yield* catalog.provider.available()).map((provider) => provider.id as string).toSorted()).toEqual(
            Object.keys(keys)
              .filter((id) => id !== "mistral")
              .toSorted(),
          )
        }),
      (previous) =>
        Effect.sync(() => {
          if (previous !== undefined) process.env.CATALOG_TEST_UNSET_KEY = previous
        }),
    ),
  )

  it.effect("normalizes provider baseURL into api url", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      const providerID = ProviderV2.ID.make("lmstudio")
      yield* catalog.transform((catalog) =>
        catalog.provider.update(providerID, (provider) => {
          provider.api = {
            type: "aisdk",
            package: "@ai-sdk/openai-compatible",
            url: "https://default.example.com",
          }
          provider.request.body.baseURL = "https://override.example.com"
        }),
      )

      expect(required(yield* catalog.provider.get(providerID)).api).toEqual({
        type: "aisdk",
        package: "@ai-sdk/openai-compatible",
        url: "https://override.example.com",
      })
    }),
  )

  it.effect("normalizes model baseURL into api url", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      const providerID = ProviderV2.ID.make("lmstudio")
      const modelID = ModelV2.ID.make("model")
      yield* catalog.transform((catalog) => {
        catalog.provider.update(providerID, (provider) => {
          provider.api = {
            type: "aisdk",
            package: "@ai-sdk/openai-compatible",
            url: "https://provider.example.com",
          }
        })
        catalog.model.update(providerID, modelID, (model) => {
          model.api = {
            id: modelID,
            type: "aisdk",
            package: "@ai-sdk/openai-compatible",
            url: "https://model.example.com",
          }
          model.request.body.baseURL = "https://override.example.com"
        })
      })

      expect(required(yield* catalog.model.get(providerID, modelID)).api).toEqual({
        id: modelID,
        type: "aisdk",
        package: "@ai-sdk/openai-compatible",
        url: "https://override.example.com",
        settings: {},
      })
    }),
  )

  it.effect("resolves default model api from provider api", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      const providerID = ProviderV2.ID.make("lmstudio")
      const modelID = ModelV2.ID.make("model")
      yield* catalog.transform((catalog) => {
        catalog.provider.update(providerID, (provider) => {
          provider.api = {
            type: "aisdk",
            package: "@ai-sdk/openai-compatible",
            url: "https://provider.example.com",
          }
        })
        catalog.model.update(providerID, modelID, () => {})
      })

      expect(required(yield* catalog.model.get(providerID, modelID)).api).toEqual({
        id: modelID,
        type: "aisdk",
        package: "@ai-sdk/openai-compatible",
        url: "https://provider.example.com",
      })
    }),
  )

  it.effect("resolves provider and model request merges", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      const providerID = ProviderV2.ID.make("lmstudio")
      const modelID = ModelV2.ID.make("model")
      yield* catalog.transform((catalog) => {
        catalog.provider.update(providerID, (provider) => {
          provider.request.headers.provider = "provider"
          provider.request.headers.shared = "provider"
          provider.request.body.provider = true
        })
        catalog.model.update(providerID, modelID, (model) => {
          model.request.headers.model = "model"
          model.request.headers.shared = "model"
          model.request.body.model = true
          model.request.body.request = true
          model.request.body.shared = "model"
        })
      })

      const model = required(yield* catalog.model.get(providerID, modelID))
      expect(model.request.headers).toEqual({ provider: "provider", shared: "model", model: "model" })
      expect(model.request.body).toEqual({ provider: true, model: true, request: true, shared: "model" })
    }),
  )

  it.effect("falls back to newest available model when no default is configured", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      const providerID = ProviderV2.ID.make("lmstudio")
      yield* catalog.transform((catalog) => {
        catalog.provider.update(providerID, () => {})
        catalog.model.update(providerID, ModelV2.ID.make("old"), (model) => {
          model.time.released = 1000
        })
        catalog.model.update(providerID, ModelV2.ID.make("new"), (model) => {
          model.time.released = 2000
        })
      })

      expect((yield* catalog.model.default())?.id).toMatch("new")
    }),
  )

  it.effect("uses a transform-provided default model until that transform is replaced", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      const providerID = ProviderV2.ID.make("lmstudio")
      const old = ModelV2.ID.make("old")
      const newest = ModelV2.ID.make("new")
      const models = (catalog: Catalog.Draft) => {
        catalog.provider.update(providerID, () => {})
        catalog.model.update(providerID, old, (model) => {
          model.time.released = 1000
        })
        catalog.model.update(providerID, newest, (model) => {
          model.time.released = 2000
        })
      }

      let configured = true
      yield* catalog.transform((catalog) => {
        models(catalog)
        if (configured) catalog.model.default.set(providerID, old)
      })
      expect((yield* catalog.model.default())?.id).toBe(old)

      configured = false
      yield* catalog.reload()
      expect((yield* catalog.model.default())?.id).toBe(newest)
    }),
  )

  it.effect("ignores a configured default on a disabled provider", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      const disabledProvider = ProviderV2.ID.make("anthropic")
      const enabledProvider = ProviderV2.ID.make("openai")
      const disabledModel = ModelV2.ID.make("configured")
      const fallbackModel = ModelV2.ID.make("fallback")
      yield* catalog.transform((catalog) => {
        catalog.provider.update(disabledProvider, (provider) => {
          provider.disabled = true
        })
        catalog.model.update(disabledProvider, disabledModel, () => {})
        catalog.provider.update(enabledProvider, () => {})
        catalog.model.update(enabledProvider, fallbackModel, () => {})
        catalog.model.default.set(disabledProvider, disabledModel)
      })

      expect(yield* catalog.model.default()).toMatchObject({
        providerID: enabledProvider,
        id: fallbackModel,
      })
    }),
  )

  it.effect("small model prefers small keyword candidates before cost scoring", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      const providerID = ProviderV2.ID.make("lmstudio")
      yield* catalog.transform((catalog) => {
        catalog.provider.update(providerID, () => {})
        catalog.model.update(providerID, ModelV2.ID.make("cheap-large"), (model) => {
          model.capabilities.input = ["text"]
          model.capabilities.output = ["text"]
          model.cost = [{ input: 1, output: 1, cache: { read: 0, write: 0 } }]
          model.time.released = Date.now()
        })
        catalog.model.update(providerID, ModelV2.ID.make("expensive-mini"), (model) => {
          model.capabilities.input = ["text"]
          model.capabilities.output = ["text"]
          model.cost = [{ input: 10, output: 10, cache: { read: 0, write: 0 } }]
          model.time.released = Date.now()
        })
      })

      expect((yield* catalog.model.small(providerID))?.id).toMatch("expensive-mini")
    }),
  )

  it.effect("removes providers denied by policy after loading", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      const policy = yield* Policy.Service
      const providerID = ProviderV2.ID.make("lmstudio")
      yield* policy.load([new Policy.Info({ effect: "deny", action: "provider.use", resource: "lmstudio" })])
      yield* catalog.transform((catalog) => {
        catalog.provider.update(providerID, () => {})
        catalog.model.update(providerID, ModelV2.ID.make("model"), () => {})
      })

      expect(yield* catalog.provider.all()).toEqual([])
      expect(yield* catalog.model.all()).toEqual([])
      expect(yield* catalog.provider.get(providerID)).toBeUndefined()
    }),
  )
})

it.effect("small model selection keeps zero-priced models", () =>
  Effect.gen(function* () {
    const catalog = yield* Catalog.Service
    const providerID = ProviderV2.ID.make("openrouter")
    yield* catalog.transform((draft) => {
      draft.provider.update(providerID, () => {})
      draft.model.update(providerID, ModelV2.ID.make("coder:free"), (model) => {
        model.capabilities.input = ["text"]
        model.capabilities.output = ["text"]
        model.cost = [{ input: 0, output: 0, cache: { read: 0, write: 0 } }]
        model.time.released = Date.now()
      })
    })
    expect((yield* catalog.model.small(providerID))?.id).toBe(ModelV2.ID.make("coder:free"))
  }),
)

it.effect("a configured Vector model stays shared beside an own copy and fails closed if it disappears", () =>
  Effect.gen(function* () {
    const catalog = yield* Catalog.Service
    const free = ModelV2.ID.make("acme/coder:free")
    const paid = ModelV2.ID.make("acme/paid")
    yield* catalog.transform((draft) => {
      draft.provider.update(ProviderV2.ID.vector, () => {})
      draft.model.update(ProviderV2.ID.vector, free, (model) => {
        model.freeModel = { source: "shared" }
      })
      draft.provider.update(ProviderV2.ID.openrouter, () => {})
      draft.model.update(ProviderV2.ID.openrouter, free, (model) => {
        model.freeModel = { source: "openrouter" }
      })
      draft.model.update(ProviderV2.ID.openrouter, paid, () => {})
      draft.model.default.set(ProviderV2.ID.vector, free)
    })
    // The user's own OpenRouter account lists the same model, but the configured choice is the shared allowance.
    expect(yield* catalog.model.default()).toMatchObject({ id: free, providerID: "vector" })
    yield* catalog.transform((draft) => {
      draft.model.update(ProviderV2.ID.vector, free, (model) => {
        model.enabled = false
      })
    })
    // Gone from the shared catalog, it fails as unavailable instead of moving to the user's own account.
    expect(yield* catalog.model.default().pipe(Effect.result)).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "Catalog.DefaultModelUnavailableError", providerID: "vector", modelID: free },
    })
    yield* catalog.transform((draft) => draft.model.default.set(ProviderV2.ID.openrouter, paid))
    expect(yield* catalog.model.default()).toMatchObject({ id: paid, providerID: "openrouter" })
  }),
)

it.effect("a connected OpenRouter account without verified free models requires an explicit model choice", () =>
  Effect.gen(function* () {
    const catalog = yield* Catalog.Service
    const paid = ModelV2.ID.make("acme/paid")
    yield* catalog.transform((draft) => {
      draft.provider.update(ProviderV2.ID.openrouter, () => {})
      draft.model.update(ProviderV2.ID.openrouter, paid, () => {})
    })
    expect(yield* catalog.model.default().pipe(Effect.result)).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "Catalog.FreeModelsUnavailableError" },
    })
    yield* catalog.transform((draft) => draft.model.default.set(ProviderV2.ID.openrouter, paid))
    expect(yield* catalog.model.default()).toMatchObject({ id: paid })
  }),
)

it.effect("OpenRouter's free router is never chosen automatically, though its context is the largest", () =>
  Effect.gen(function* () {
    const catalog = yield* Catalog.Service
    const router = ModelV2.ID.make("openrouter/free")
    const laguna = ModelV2.ID.make("poolside/laguna-s-2.1:free")
    yield* catalog.transform((draft) => {
      draft.provider.update(ProviderV2.ID.openrouter, () => {})
      draft.model.update(ProviderV2.ID.openrouter, router, (model) => {
        model.freeModel = { source: "openrouter", dataPolicy: "may-train" }
        model.limit = { context: 2_000_000, output: 8192 }
      })
      draft.model.update(ProviderV2.ID.openrouter, laguna, (model) => {
        model.freeModel = { source: "openrouter", dataPolicy: "may-train" }
        model.limit = { context: 262_144, output: 32_768 }
      })
    })
    expect(yield* catalog.model.default()).toMatchObject({ id: laguna })
  }),
)
