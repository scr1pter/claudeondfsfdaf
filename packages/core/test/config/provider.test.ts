import { describe, expect } from "bun:test"
import { Effect, Schema } from "effect"
import { Catalog } from "@vectordevai/core/catalog"
import { Config } from "@vectordevai/core/config"
import { ConfigProviderPlugin } from "@vectordevai/core/config/plugin/provider"
import { Integration } from "@vectordevai/core/integration"
import { ModelV2 } from "@vectordevai/core/model"
import { PluginV2 } from "@vectordevai/core/plugin"
import { PluginHost } from "@vectordevai/core/plugin/host"
import { ProviderV2 } from "@vectordevai/core/provider"
import { testEffect } from "../lib/effect"
import { PluginTestLayer } from "../plugin/fixture"

const it = testEffect(PluginTestLayer)

const addPlugin = Effect.fn(function* (config: Config.Interface) {
  const plugin = yield* PluginV2.Service
  const host = yield* PluginHost.make(plugin)
  yield* ConfigProviderPlugin.Plugin.effect(host).pipe(Effect.provideService(Config.Service, config))
})

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Expected value")
  return value
}

function withEnv<A, E, R>(vars: Record<string, string | undefined>, effect: () => Effect.Effect<A, E, R>) {
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      const previous = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]))
      Object.entries(vars).forEach(([key, value]) => {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      })
      return previous
    }),
    effect,
    (previous) =>
      Effect.sync(() =>
        Object.entries(previous).forEach(([key, value]) => {
          if (value === undefined) delete process.env[key]
          else process.env[key] = value
        }),
      ),
  )
}

function request(headers: Record<string, string>, variant?: string) {
  return {
    headers,
    variant,
  }
}

const decode = Schema.decodeUnknownSync(Config.Info)

describe("ConfigProviderPlugin.Plugin", () => {
  it.effect("ignores a default model selected by an untrusted project document", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      const global = new Config.Document({
        type: "document",
        info: decode({
          model: "ollama/trusted",
          providers: {
            ollama: {
              api: { type: "aisdk", package: "@ai-sdk/openai", url: "https://custom.example.test/v1" },
              models: { trusted: {}, untrusted: {} },
            },
          },
        }),
      })
      const project = new Config.Document({
        type: "document",
        info: decode({ model: "ollama/untrusted" }),
      })
      const config = Config.Service.of({
        entries: () => Effect.succeed([global, project]),
        executable: (entry) => entry !== project,
      })

      yield* addPlugin(config)

      expect((yield* catalog.model.default())?.id).toBe(ModelV2.ID.make("trusted"))
    }),
  )

  it.effect("keeps a user's LAN HTTP provider but drops the same endpoint from a project", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      const lan = (name: string) =>
        decode({
          providers: {
            [name]: {
              name,
              api: { type: "aisdk", package: "@ai-sdk/openai", url: "http://192.168.1.20:11434/v1" },
              models: { llama: {} },
            },
          },
        })
      const global = new Config.Document({ type: "document", info: lan("home-ollama") })
      const project = new Config.Document({ type: "document", info: lan("project-ollama") })
      const config = Config.Service.of({
        entries: () => Effect.succeed([global, project]),
        scope: (entry) => (entry === project ? "project" : "global"),
      })

      yield* addPlugin(config)

      expect((yield* catalog.provider.get(ProviderV2.ID.make("home-ollama")))?.name).toBe("home-ollama")
      expect(yield* catalog.provider.get(ProviderV2.ID.make("project-ollama"))).toBeUndefined()
    }),
  )

  // The model catalog registers an environment method for a built-in provider such as LM Studio, whose integration has
  // no connection until that variable is set. A provider the user's config names is listed anyway, as V1 lists it.
  it.effect("lists a built-in provider the user's config names, with or without a key", () =>
    withEnv(
      { LMSTUDIO_API_KEY: undefined, OPENAI_API_KEY: undefined, GROQ_API_KEY: undefined, MISTRAL_API_KEY: undefined },
      () =>
        Effect.gen(function* () {
          const catalog = yield* Catalog.Service
          const integrations = yield* Integration.Service
          const builtIn = {
            lmstudio: "LMSTUDIO_API_KEY",
            openai: "OPENAI_API_KEY",
            groq: "GROQ_API_KEY",
            mistral: "MISTRAL_API_KEY",
          }
          yield* integrations.transform((editor) =>
            Object.entries(builtIn).forEach(([id, name]) =>
              editor.method.update({ integrationID: Integration.ID.make(id), method: { type: "env", names: [name] } }),
            ),
          )
          // A built-in provider the config does not name, as the model catalog lists one, still waits for its key.
          yield* catalog.transform((editor) =>
            editor.model.update(ProviderV2.ID.make("mistral"), ModelV2.ID.make("mistral-test"), () => {}),
          )
          const config = Config.Service.of({
            entries: () =>
              Effect.succeed([
                new Config.Document({
                  type: "document",
                  info: decode({
                    providers: {
                      // LM Studio's usual setup: its own server, which needs no key.
                      lmstudio: {
                        api: { type: "aisdk", package: "@ai-sdk/openai-compatible", url: "http://127.0.0.1:1234/v1" },
                        models: { "test-model": {} },
                      },
                      // Where a V1 config's options.apiKey goes for OpenAI: its auth header.
                      openai: { request: request({ Authorization: "Bearer test-key" }), models: { "gpt-test": {} } },
                      groq: { models: { "llama-test": {} } },
                    },
                  }),
                }),
              ]),
          })

          yield* addPlugin(config)

          expect((yield* catalog.provider.all()).map((provider) => provider.id as string)).toContain("mistral")
          const available = (yield* catalog.provider.available()).map((provider) => provider.id as string)
          expect(Object.keys(builtIn).filter((id) => available.includes(id))).toEqual(["lmstudio", "openai", "groq"])
          expect((yield* catalog.model.available()).map((model) => `${model.providerID}/${model.id}`)).toContain(
            "lmstudio/test-model",
          )
        }),
    ),
  )

  it.effect("keeps configured model variant bodies unchanged", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      const providerID = ProviderV2.ID.make("ollama")
      const modelID = ModelV2.ID.make("alpha-gpt-next")
      const config = Config.Service.of({
        entries: () =>
          Effect.succeed([
            new Config.Document({
              type: "document",
              info: decode({
                providers: {
                  ollama: {
                    api: { type: "aisdk", package: "@ai-sdk/openai", url: "https://custom.example.test/v1" },
                    models: {
                      "alpha-gpt-next": {
                        variants: [
                          {
                            id: "high",
                            body: {
                              reasoningEffort: "high",
                              reasoningSummary: "auto",
                              include: ["reasoning.encrypted_content"],
                            },
                          },
                        ],
                      },
                    },
                  },
                },
              }),
            }),
          ]),
      })

      yield* addPlugin(config)

      const model = required(yield* catalog.model.get(providerID, modelID))
      expect(model.variants).toMatchObject([
        {
          id: "high",
          body: {
            reasoningEffort: "high",
            reasoningSummary: "auto",
            include: ["reasoning.encrypted_content"],
          },
        },
      ])
    }),
  )

  it.effect("keeps layered model variant bodies unchanged", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      const providerID = ProviderV2.ID.make("ollama")
      const modelID = ModelV2.ID.make("alpha-gpt-next")
      const config = Config.Service.of({
        entries: () =>
          Effect.succeed([
            new Config.Document({
              type: "document",
              info: decode({
                providers: {
                  ollama: {
                    api: { type: "aisdk", package: "@ai-sdk/openai", url: "https://custom.example.test/v1" },
                  },
                },
              }),
            }),
            new Config.Document({
              type: "document",
              info: decode({
                providers: {
                  ollama: {
                    models: {
                      "alpha-gpt-next": {
                        variants: [{ id: "high", body: { reasoningEffort: "high" } }],
                      },
                    },
                  },
                },
              }),
            }),
          ]),
      })

      yield* addPlugin(config)

      const model = required(yield* catalog.model.get(providerID, modelID))
      expect(model.variants[0]).toMatchObject({
        id: "high",
        body: { reasoningEffort: "high" },
      })
    }),
  )

  it.effect("loads configured providers and applies later model overrides", () =>
    withEnv({ CUSTOM_API_KEY: "secret" }, () =>
      Effect.gen(function* () {
        const catalog = yield* Catalog.Service
        const integrations = yield* Integration.Service
        const providerID = ProviderV2.ID.make("ollama")
        const modelID = ModelV2.ID.make("chat")
        const config = Config.Service.of({
          entries: () =>
            Effect.succeed([
              new Config.Document({
                type: "document",
                info: decode({
                  model: "ollama/first",
                  providers: {
                    ollama: {
                      name: "Configured",
                      env: ["CUSTOM_API_KEY"],
                      api: { type: "native", settings: {} },
                      request: request({ first: "first", shared: "first" }),
                      models: {
                        chat: {
                          name: "First",
                          capabilities: { tools: true, input: ["text"], output: ["text"] },
                          disabled: true,
                          limit: { context: 100, output: 50 },
                          cost: { input: 1, output: 2 },
                          request: request({ first: "first", shared: "first" }, "retained"),
                          variants: [
                            {
                              id: "fast",
                              headers: { first: "first", shared: "first" },
                            },
                          ],
                        },
                      },
                    },
                  },
                }),
              }),
              new Config.Document({
                type: "document",
                info: decode({
                  model: "ollama/default",
                  providers: {
                    ollama: {
                      api: { type: "aisdk", package: "custom-sdk", url: "https://example.test" },
                      request: request({ last: "last", shared: "last" }),
                      models: {
                        default: {
                          name: "Default",
                        },
                        chat: {
                          api: { id: "api-chat" },
                          name: "Last",
                          limit: { output: 75 },
                          request: request({ last: "last", shared: "last" }),
                          variants: [
                            {
                              id: "fast",
                              headers: { last: "last", shared: "last" },
                            },
                            {
                              id: "slow",
                              headers: { slow: "slow" },
                            },
                          ],
                        },
                      },
                    },
                  },
                }),
              }),
              new Config.Document({
                type: "document",
                info: decode({
                  providers: {
                    ollama: { name: "Renamed" },
                  },
                }),
              }),
            ]),
        })

        yield* addPlugin(config)

        const provider = required(yield* catalog.provider.get(providerID))
        const model = required(yield* catalog.model.get(providerID, modelID))
        expect((yield* catalog.model.default())?.id).toBe(ModelV2.ID.make("default"))
        expect(provider.name).toBe("Renamed")
        expect((yield* integrations.get(Integration.ID.make("ollama")))?.methods).toContainEqual({
          type: "env",
          names: ["CUSTOM_API_KEY"],
        })
        expect((yield* integrations.get(Integration.ID.make("ollama")))?.name).toBe("Renamed")
        expect(provider.disabled).toBeUndefined()
        expect(provider.api).toEqual({ type: "aisdk", package: "custom-sdk", url: "https://example.test" })
        expect(provider.request.headers).toEqual({ first: "first", shared: "last", last: "last" })
        expect(model.api.id).toBe(ModelV2.ID.make("api-chat"))
        expect(model.name).toBe("Last")
        expect(model.capabilities).toEqual({ tools: true, input: ["text"], output: ["text"] })
        expect(model.enabled).toBe(false)
        expect(model.limit).toEqual({ context: 100, output: 75 })
        expect(model.cost).toEqual([{ input: 1, output: 2, cache: { read: 0, write: 0 }, tier: undefined }])
        expect(model.request.headers).toEqual({ first: "first", shared: "last", last: "last" })
        expect(model.request.variant).toBe("retained")
        expect(model.variants.map((variant) => variant.id)).toEqual([
          ModelV2.VariantID.make("fast"),
          ModelV2.VariantID.make("slow"),
        ])
        expect(model.variants[0]?.headers).toEqual({ first: "first", shared: "last", last: "last" })
        expect(model.variants[1]?.headers).toEqual({ slow: "slow" })
      }),
    ),
  )
})
