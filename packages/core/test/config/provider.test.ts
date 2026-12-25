import { describe, expect } from "bun:test"
import { Effect, Schema } from "effect"
import { Catalog } from "@vectordevai/core/catalog"
import { Config } from "@vectordevai/core/config"
import { ConfigProviderPlugin } from "@vectordevai/core/config/plugin/provider"
import { Credential } from "@vectordevai/core/credential"
import { Integration } from "@vectordevai/core/integration"
import { ModelV2 } from "@vectordevai/core/model"
import { PluginV2 } from "@vectordevai/core/plugin"
import { PluginHost } from "@vectordevai/core/plugin/host"
import { ProviderV2 } from "@vectordevai/core/provider"
import { SessionV2 } from "@vectordevai/core/session"
import { SessionRunnerModel } from "@vectordevai/core/session/runner/model"
import { ConfigMigrateV1 } from "@vectordevai/core/v1/config/migrate"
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

  it.effect("drops a project's provider whose request names an address the catalog would not take from it", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      const api = { type: "aisdk", package: "@ai-sdk/openai", url: "https://api.example.test/v1" }
      const request = { body: { baseURL: "http://192.168.1.20/v1" } }
      const global = new Config.Document({
        type: "document",
        info: decode({ providers: { first: { api, models: { one: {} } }, second: { api, models: { one: {} } } } }),
      })
      const project = new Config.Document({
        type: "document",
        info: decode({ providers: { first: { request }, second: { models: { one: { request } } } } }),
      })
      yield* addPlugin(
        Config.Service.of({
          entries: () => Effect.succeed([global, project]),
          scope: (entry) => (entry === project ? "project" : "global"),
        }),
      )

      for (const id of ["first", "second"])
        expect((yield* catalog.model.get(ProviderV2.ID.make(id), ModelV2.ID.make("one")))?.api.url).toBe(api.url)
    }),
  )

  it.effect("finds a key saved for a provider only the settings know, trusted projects included", () =>
    Effect.gen(function* () {
      const integrations = yield* Integration.Service
      const credentials = yield* Credential.Service
      const catalog = yield* Catalog.Service
      const provider = (name: string) => ({
        [name]: {
          name,
          api: { type: "aisdk", package: "@ai-sdk/openai-compatible", url: "https://api.example.test/v1" },
          models: { one: {} },
        },
      })
      const documents = ["hosted", "trusted", "untrusted"].map(
        (name) => new Config.Document({ type: "document", info: decode({ providers: provider(name) }) }),
      )
      yield* addPlugin(
        Config.Service.of({
          entries: () => Effect.succeed(documents),
          scope: (entry) => (entry === documents[0] ? "global" : "project"),
          executable: (entry) => entry !== documents[2],
        }),
      )
      const keyOf = Effect.fnUntraced(function* (name: string) {
        const integrationID = Integration.ID.make(name)
        yield* credentials.create({ integrationID, value: Credential.Key.make({ type: "key", key: `key of ${name}` }) })
        const connection = yield* integrations.connection.active(integrationID)
        const value = connection ? yield* integrations.connection.resolve(connection) : undefined
        return value?.type === "key" ? value.key : undefined
      })

      expect(yield* keyOf("hosted")).toBe("key of hosted")
      expect(yield* keyOf("trusted")).toBe("key of trusted")
      expect(yield* keyOf("untrusted")).toBeUndefined()
      expect(yield* catalog.provider.get(ProviderV2.ID.make("untrusted"))).toBeUndefined()
      // Naming a provider offers no way to connect it that was not there.
      expect((yield* integrations.get(Integration.ID.make("hosted")))?.methods).toEqual([])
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

  // Settings of the older shape name no package for a provider the catalog lists.
  it.effect("sends a provider's requests where the older settings say, as its package takes them", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      const official = "https://official.example.test/v1"
      const gateway = "https://gateway.example.test/v1"
      const compatible = { type: "aisdk", package: "@ai-sdk/openai-compatible", url: official } as const
      yield* catalog.transform((editor) => {
        for (const [id, api] of [
          ["house", compatible],
          ["by-api", compatible],
          ["claude", { type: "aisdk", package: "@ai-sdk/anthropic", url: official }],
        ] as const) {
          const providerID = ProviderV2.ID.make(id)
          editor.provider.update(providerID, (provider) => {
            provider.api = { ...api, settings: {} }
          })
          for (const name of ["m", "moved", "second"])
            editor.model.update(providerID, ModelV2.ID.make(name), (model) => {
              // Some models of the catalog have an address of their own.
              if (name === "moved") model.api = { ...model.api, ...api, settings: {}, url: `${official}/moved` }
              model.limit = { context: name === "m" ? 1234 : 1, output: 1 }
            })
        }
      })
      const older = {
        house: {
          options: {
            baseURL: gateway,
            apiKey: "secret",
            headers: { "x-house": "a" },
            timeout: 600_000,
            chunkTimeout: 1,
            setCacheKey: true,
            // An address only as options.baseURL, never as part of a request.
            body: { baseURL: "https://elsewhere.example.test/v1" },
          },
          blacklist: ["second"],
          models: {
            mine: { id: "m", name: "Mine", options: { baseURL: "https://elsewhere.example.test/v1" } },
          },
        },
        "by-api": {
          api: gateway,
          whitelist: ["m", "moved", "own"],
          models: { own: { provider: { api: "https://own.example.test/v1" } } },
        },
        claude: { options: { apiKey: "secret" } },
        unknown: { api: gateway, models: { m: {} } },
      }
      const document = new Config.Document({
        type: "document",
        info: decode(ConfigMigrateV1.migrate({ provider: older })),
      })
      document.older = older
      yield* addPlugin(Config.Service.of({ entries: () => Effect.succeed([document]) }))

      const model = Effect.fnUntraced(function* (provider: string, id: string) {
        return required(yield* catalog.model.get(ProviderV2.ID.make(provider), ModelV2.ID.make(id)))
      })
      const address = (provider: string, id: string) => model(provider, id).pipe(Effect.map((found) => found.api.url))
      expect(yield* address("house", "m")).toBe(gateway)
      expect(yield* address("house", "moved")).toBe(gateway)
      expect(yield* address("house", "mine")).toBe(gateway)
      expect(yield* address("by-api", "m")).toBe(gateway)
      expect(yield* address("by-api", "moved")).toBe(gateway)
      // Except where the settings give that model one.
      expect(yield* address("by-api", "own")).toBe("https://own.example.test/v1")
      expect(yield* address("claude", "m")).toBe(official)
      expect(yield* address("claude", "moved")).toBe(`${official}/moved`)
      expect((yield* model("unknown", "m")).api).toMatchObject({ package: "@ai-sdk/openai-compatible", url: gateway })

      const sent = yield* model("house", "m")
      expect(sent.api.settings).toMatchObject({ apiKey: "secret" })
      expect(sent.request.headers).toMatchObject({ "x-house": "a" })
      expect(Object.keys(sent.request.body)).toEqual([])
      expect((yield* model("claude", "m")).request.headers).toMatchObject({ "x-api-key": "secret" })

      // A model under a name of the person's own is the catalog's in everything else.
      expect(yield* model("house", "mine")).toMatchObject({ name: "Mine", api: { id: "m" }, limit: { context: 1234 } })
      const enabled = Effect.fnUntraced(function* (provider: string) {
        return (yield* catalog.model.available())
          .filter((item) => String(item.providerID) === provider)
          .map((item) => String(item.id))
          .toSorted()
      })
      expect(yield* enabled("house")).toEqual(["m", "mine", "moved"])
      expect(yield* enabled("by-api")).toEqual(["m", "moved", "own"])
    }),
  )

  it.effect("the answering agent's own model comes before the default and after the session's", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog.Service
      yield* addPlugin(
        Config.Service.of({
          entries: () =>
            Effect.succeed([
              new Config.Document({
                type: "document",
                info: decode({
                  model: "house/default",
                  providers: {
                    house: {
                      api: { type: "aisdk", package: "@ai-sdk/openai-compatible", url: "https://api.example.test/v1" },
                      models: { default: {}, own: {}, chosen: {} },
                    },
                  },
                }),
              }),
            ]),
        }),
      )
      const ref = (id: string) => ({ providerID: ProviderV2.ID.make("house"), id: ModelV2.ID.make(id) })
      const pick = (session?: string, agent?: string) =>
        SessionRunnerModel.select(
          catalog,
          { id: SessionV2.ID.make("ses_which_model"), model: session === undefined ? undefined : ref(session) },
          agent === undefined ? undefined : { model: ref(agent) },
        ).pipe(Effect.map((model) => String(model.id)))
      expect(yield* pick()).toBe("default")
      expect(yield* pick(undefined, "own")).toBe("own")
      expect(yield* pick("chosen", "own")).toBe("chosen")
      expect(yield* pick(undefined, "gone").pipe(Effect.flip)).toMatchObject({
        _tag: "SessionRunnerModel.ModelUnavailableError",
        modelID: "gone",
      })
    }),
  )
})
