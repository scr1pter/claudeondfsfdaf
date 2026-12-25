import { afterEach, expect, test } from "bun:test"
import { mkdir, unlink } from "fs/promises"
import path from "path"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { Effect, Exit, Layer } from "effect"
import { ModelCatalog } from "@vectordevai/core/model-catalog"
import { httpClient } from "@vectordevai/core/effect/app-node-platform"
import { Flag } from "@vectordevai/core/flag/flag"
import { HttpClient, HttpClientResponse } from "effect/unstable/http"
import { FSUtil } from "@vectordevai/core/fs-util"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { Global } from "@vectordevai/core/global"
import {
  disposeAllInstances,
  provideInstanceEffect,
  tmpdirScoped,
  TestInstance,
  trustWorkspace,
} from "../fixture/fixture"
import { markPluginDependenciesReady } from "../fixture/plugin"
import { Auth } from "@/auth"
import { Config } from "@/config/config"
import { Env } from "../../src/env"
import { Plugin } from "../../src/plugin/index"
import { Provider } from "@/provider/provider"
import { ProviderTransform } from "@/provider/transform"

import { RuntimeFlags } from "@/effect/runtime-flags"
import { Filesystem } from "@/util/filesystem"
import { InstanceBootstrap } from "@/project/bootstrap"
import { InstanceStore } from "@/project/instance-store"
import { testEffect } from "../lib/effect"
import { ProviderV2 } from "@vectordevai/core/provider"
import { ModelV2 } from "@vectordevai/core/model"

const originalEnv = new Map<string, string | undefined>()

const rememberEnv = (k: string) => {
  if (!originalEnv.has(k)) originalEnv.set(k, process.env[k])
}

const setProcessEnv = (k: string, v: string) =>
  Effect.sync(() => {
    rememberEnv(k)
    process.env[k] = v
  })

const set = (k: string, v: string) =>
  Effect.gen(function* () {
    rememberEnv(k)
    process.env[k] = v
    yield* Env.use.set(k, v)
  })

const remove = (k: string) =>
  Effect.gen(function* () {
    rememberEnv(k)
    delete process.env[k]
    yield* Env.use.remove(k)
  })

afterEach(async () => {
  for (const [key, value] of originalEnv) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  originalEnv.clear()
  await disposeAllInstances()
})

const providerLayer = (flags: Partial<RuntimeFlags.Info> = {}) =>
  LayerNode.compile(
    LayerNode.group([
      Provider.node,
      FSUtil.node,
      Env.node,
      Config.node,
      Auth.node,
      Plugin.node,
      ModelCatalog.node,
      RuntimeFlags.node,
    ]),
    [[RuntimeFlags.node, RuntimeFlags.layer(flags)]],
  )

const list = Provider.use.list()

const languageBaseURL = (language: unknown) => (language as { config: { baseURL: string } }).config.baseURL

const languageHeaders = (language: unknown) =>
  (language as { config: { headers: () => Record<string, string | undefined> } }).config.headers()

const it = testEffect(LayerNode.compile(LayerNode.group([Provider.node, Env.node, Plugin.node])))
const experimentalModels = testEffect(providerLayer({ enableExperimentalModels: true }))

const alphaProviderConfig = {
  provider: {
    lmstudio: {
      name: "Custom Provider",
      npm: "@ai-sdk/openai-compatible",
      api: "https://api.custom.com/v1",
      models: {
        "active-model": {
          name: "Active Model",
        },
        "alpha-model": {
          name: "Alpha Model",
          status: "alpha" as const,
        },
      },
      options: {
        apiKey: "custom-key",
      },
    },
  },
}

it.instance("provider loaded from env variable", () =>
  Effect.gen(function* () {
    yield* setProcessEnv("ANTHROPIC_API_KEY", "test-api-key")
    const providers = yield* list
    expect(providers[ProviderV2.ID.anthropic]).toBeDefined()
    // Provider should retain its connection source even if custom loaders
    // merge additional options.
    expect(providers[ProviderV2.ID.anthropic].source).toBe("env")
    expect(providers[ProviderV2.ID.anthropic].options.headers["anthropic-beta"]).toBeDefined()
  }),
)

it.instance(
  "provider loaded from config with apiKey option",
  Effect.gen(function* () {
    const providers = yield* list
    expect(providers[ProviderV2.ID.anthropic]).toBeDefined()
  }),
  { trusted: true, config: { provider: { anthropic: { options: { apiKey: "config-api-key" } } } } },
)

it.instance(
  "disabled_providers excludes provider",
  Effect.gen(function* () {
    yield* setProcessEnv("ANTHROPIC_API_KEY", "test-api-key")
    const providers = yield* list
    expect(providers[ProviderV2.ID.anthropic]).toBeUndefined()
  }),
  { trusted: true, config: { disabled_providers: ["anthropic"] } },
)

it.instance(
  "enabled_providers restricts to only listed providers",
  Effect.gen(function* () {
    yield* setProcessEnv("ANTHROPIC_API_KEY", "test-api-key")
    yield* setProcessEnv("OPENAI_API_KEY", "test-openai-key")
    const providers = yield* list
    expect(providers[ProviderV2.ID.anthropic]).toBeDefined()
    expect(providers[ProviderV2.ID.openai]).toBeUndefined()
  }),
  { trusted: true, config: { enabled_providers: ["anthropic"] } },
)

it.instance(
  "model whitelist filters models for provider",
  Effect.gen(function* () {
    yield* setProcessEnv("ANTHROPIC_API_KEY", "test-api-key")
    const providers = yield* list
    expect(providers[ProviderV2.ID.anthropic]).toBeDefined()
    const models = Object.keys(providers[ProviderV2.ID.anthropic].models)
    expect(models).toContain("claude-sonnet-4-20250514")
    expect(models.length).toBe(1)
  }),
  { trusted: true, config: { provider: { anthropic: { whitelist: ["claude-sonnet-4-20250514"] } } } },
)

it.instance(
  "model blacklist excludes specific models",
  Effect.gen(function* () {
    yield* setProcessEnv("ANTHROPIC_API_KEY", "test-api-key")
    const providers = yield* list
    expect(providers[ProviderV2.ID.anthropic]).toBeDefined()
    const models = Object.keys(providers[ProviderV2.ID.anthropic].models)
    expect(models).not.toContain("claude-sonnet-4-20250514")
  }),
  { trusted: true, config: { provider: { anthropic: { blacklist: ["claude-sonnet-4-20250514"] } } } },
)

it.instance(
  "custom model alias via config",
  Effect.gen(function* () {
    yield* setProcessEnv("ANTHROPIC_API_KEY", "test-api-key")
    const providers = yield* list
    expect(providers[ProviderV2.ID.anthropic]).toBeDefined()
    expect(providers[ProviderV2.ID.anthropic].models["my-alias"]).toBeDefined()
    expect(providers[ProviderV2.ID.anthropic].models["my-alias"].name).toBe("My Custom Alias")
  }),
  {
    trusted: true,
    config: {
      provider: {
        anthropic: { models: { "my-alias": { id: "claude-sonnet-4-20250514", name: "My Custom Alias" } } },
      },
    },
  },
)

it.instance(
  "custom provider with npm package",
  Effect.gen(function* () {
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("ollama")]).toBeDefined()
    expect(providers[ProviderV2.ID.make("ollama")].name).toBe("Custom Provider")
    expect(providers[ProviderV2.ID.make("ollama")].models["custom-model"]).toBeDefined()
  }),
  {
    trusted: true,
    config: {
      provider: {
        ollama: {
          name: "Custom Provider",
          npm: "@ai-sdk/openai-compatible",
          api: "https://api.custom.com/v1",
          env: ["CUSTOM_API_KEY"],
          models: {
            "custom-model": {
              name: "Custom Model",
              tool_call: true,
              limit: { context: 128000, output: 4096 },
            },
          },
          options: { apiKey: "custom-key" },
        },
      },
    },
  },
)

it.instance(
  "lists alpha provider models by default",
  Effect.gen(function* () {
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("lmstudio")].models["active-model"]).toBeDefined()
    expect(providers[ProviderV2.ID.make("lmstudio")].models["alpha-model"]).toBeDefined()
  }),
  { trusted: true, config: alphaProviderConfig },
)

experimentalModels.instance(
  "includes alpha provider models when experimental models are enabled",
  Effect.gen(function* () {
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("lmstudio")].models["active-model"]).toBeDefined()
    expect(providers[ProviderV2.ID.make("lmstudio")].models["alpha-model"]).toBeDefined()
  }),
  { trusted: true, config: alphaProviderConfig },
)

it.instance(
  "custom DeepSeek openai-compatible model defaults interleaved reasoning field",
  Effect.gen(function* () {
    const providers = yield* list
    const provider = providers[ProviderV2.ID.make("lmstudio")]
    expect(provider.models["deepseek-r1"].capabilities.interleaved).toEqual({ field: "reasoning_content" })
    expect(provider.models["deepseek-details"].capabilities.interleaved).toEqual({ field: "reasoning_details" })
    expect(provider.models["custom-model"].capabilities.interleaved).toBe(false)
    expect(providers[ProviderV2.ID.make("cerebras")].models["deepseek-r1"].capabilities.interleaved).toBe(false)
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Custom Provider",
          npm: "@ai-sdk/openai-compatible",
          api: "https://api.custom.com/v1",
          models: {
            "deepseek-r1": { name: "DeepSeek R1" },
            "deepseek-details": { name: "DeepSeek Details", interleaved: { field: "reasoning_details" } },
            "custom-model": { name: "Custom Model" },
          },
          options: { apiKey: "custom-key" },
        },
        cerebras: {
          name: "Custom Anthropic Provider",
          npm: "@ai-sdk/anthropic",
          api: "https://api.custom.com/v1",
          models: { "deepseek-r1": { name: "DeepSeek R1" } },
          options: { apiKey: "custom-key" },
        },
      },
    },
  },
)

it.instance(
  "env variable takes precedence, config merges options",
  Effect.gen(function* () {
    yield* setProcessEnv("ANTHROPIC_API_KEY", "env-api-key")
    const providers = yield* list
    expect(providers[ProviderV2.ID.anthropic]).toBeDefined()
    // Config options should be merged
    expect(providers[ProviderV2.ID.anthropic].options.timeout).toBe(60000)
    expect(providers[ProviderV2.ID.anthropic].options.headerTimeout).toBe(10000)
    expect(providers[ProviderV2.ID.anthropic].options.chunkTimeout).toBe(15000)
  }),
  {
    trusted: true,
    config: { provider: { anthropic: { options: { timeout: 60000, headerTimeout: 10000, chunkTimeout: 15000 } } } },
  },
)

it.instance("getModel returns model for valid provider/model", () =>
  Effect.gen(function* () {
    yield* setProcessEnv("ANTHROPIC_API_KEY", "test-api-key")
    const provider = yield* Provider.Service
    const model = yield* provider.getModel(ProviderV2.ID.anthropic, ModelV2.ID.make("claude-sonnet-4-20250514"))
    expect(model).toBeDefined()
    expect(String(model.providerID)).toBe("anthropic")
    expect(String(model.id)).toBe("claude-sonnet-4-20250514")
    const language = yield* provider.getLanguage(model)
    expect(language).toBeDefined()
  }),
)

it.instance("getModel throws ModelNotFoundError for invalid model", () =>
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const exit = yield* Provider.use
      .getModel(ProviderV2.ID.anthropic, ModelV2.ID.make("nonexistent-model"))
      .pipe(Effect.exit)
    expect(exit._tag).toBe("Failure")
  }),
)

it.instance("getModel throws ModelNotFoundError for invalid provider", () =>
  Effect.gen(function* () {
    const exit = yield* Provider.use
      .getModel(ProviderV2.ID.make("nonexistent-provider"), ModelV2.ID.make("some-model"))
      .pipe(Effect.exit)
    expect(exit._tag).toBe("Failure")
  }),
)

// Pure synchronous unit tests — no Effect runtime needed.

test("parseModel correctly parses provider/model string", () => {
  const result = Provider.parseModel("anthropic/claude-sonnet-4")
  expect(String(result.providerID)).toBe("anthropic")
  expect(String(result.modelID)).toBe("claude-sonnet-4")
})

test("parseModel handles model IDs with slashes", () => {
  const result = Provider.parseModel("openrouter/anthropic/claude-3-opus")
  expect(String(result.providerID)).toBe("openrouter")
  expect(String(result.modelID)).toBe("anthropic/claude-3-opus")
})

it.instance("defaultModel returns first available model when no config set", () =>
  Effect.gen(function* () {
    yield* setProcessEnv("ANTHROPIC_API_KEY", "test-api-key")
    const model = yield* Provider.use.defaultModel()
    expect(model.providerID).toBeDefined()
    expect(model.modelID).toBeDefined()
  }),
)

it.instance(
  "defaultModel respects config model setting",
  Effect.gen(function* () {
    yield* setProcessEnv("ANTHROPIC_API_KEY", "test-api-key")
    const model = yield* Provider.use.defaultModel()
    expect(String(model.providerID)).toBe("anthropic")
    expect(String(model.modelID)).toBe("claude-sonnet-4-20250514")
  }),
  { trusted: true, config: { model: "anthropic/claude-sonnet-4-20250514" } },
)

it.instance(
  "defaultModel skips a configured model whose provider this version no longer offers",
  Effect.gen(function* () {
    yield* setProcessEnv("ANTHROPIC_API_KEY", "test-api-key")
    const model = yield* Provider.use.defaultModel()
    expect(String(model.providerID)).toBe("anthropic")
  }),
  { trusted: true, config: { model: "retired-gateway/included-model" } },
)

it.instance(
  "defaultModel follows a configured model to the provider it was renamed to",
  Effect.gen(function* () {
    const model = yield* Provider.use.defaultModel()
    expect(String(model.providerID)).toBe("kimi-code-plan-cn")
    expect(String(model.modelID)).toBe("k3")
  }),
  { trusted: true, config: { model: "kimi-for-coding/k3" } },
)

it.instance(
  "defaultModel keeps a configured model on a declared custom provider that loaded no models",
  Effect.gen(function* () {
    yield* setProcessEnv("ANTHROPIC_API_KEY", "test-api-key")
    expect((yield* list)[ProviderV2.ID.make("private-endpoint")]).toBeUndefined()
    const model = yield* Provider.use.defaultModel()
    expect(String(model.providerID)).toBe("private-endpoint")
    expect(String(model.modelID)).toBe("private-model")
    // The session then reports the model as unavailable rather than moving to another provider.
    const exit = yield* Provider.use.getModel(model.providerID, model.modelID).pipe(Effect.exit)
    expect(Exit.isFailure(exit)).toBe(true)
  }),
  {
    trusted: true,
    config: {
      model: "private-endpoint/private-model",
      provider: {
        "private-endpoint": {
          npm: "@ai-sdk/openai-compatible",
          api: "http://127.0.0.1:9/v1",
          models: {},
        },
      },
    },
  },
)

it.instance(
  "defaultModel treats empty provider config as no allowlist",
  Effect.gen(function* () {
    yield* setProcessEnv("ANTHROPIC_API_KEY", "test-api-key")
    const model = yield* Provider.use.defaultModel()
    expect(model.providerID).toBeDefined()
    expect(model.modelID).toBeDefined()
  }),
  { trusted: true, config: { provider: {} } },
)

it.instance(
  "defaultModel returns a typed error when config excludes every provider",
  Effect.gen(function* () {
    const error = yield* Provider.use.defaultModel().pipe(Effect.flip)
    expect(error).toBeInstanceOf(Provider.NoProvidersError)
    expect(error._tag).toBe("ProviderNoProvidersError")
  }),
  { trusted: true, config: { enabled_providers: [] } },
)

it.instance(
  "provider with baseURL from config",
  Effect.gen(function* () {
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("lmstudio")]).toBeDefined()
    expect(providers[ProviderV2.ID.make("lmstudio")].options.baseURL).toBe("https://custom.openai.com/v1")
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Custom OpenAI",
          npm: "@ai-sdk/openai-compatible",
          env: [],
          models: { "gpt-4": { name: "GPT-4", tool_call: true, limit: { context: 128000, output: 4096 } } },
          options: { apiKey: "test-key", baseURL: "https://custom.openai.com/v1" },
        },
      },
    },
  },
)

it.instance(
  "a configured model with no cost has zero rates marked unpriced, not free",
  Effect.gen(function* () {
    const providers = yield* list
    const model = providers[ProviderV2.ID.make("lmstudio")].models["test-model"]
    expect(model.cost.input).toBe(0)
    expect(model.cost.output).toBe(0)
    expect(model.cost.cache.read).toBe(0)
    expect(model.cost.cache.write).toBe(0)
    expect(model.cost.unpriced).toBe(true)
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Test Provider",
          npm: "@ai-sdk/openai-compatible",
          env: [],
          models: { "test-model": { name: "Test Model", tool_call: true, limit: { context: 128000, output: 4096 } } },
          options: { apiKey: "test-key" },
        },
      },
    },
  },
)

it.instance(
  "model options are merged from existing model",
  Effect.gen(function* () {
    const providers = yield* list
    const model = providers[ProviderV2.ID.anthropic].models["claude-sonnet-4-20250514"]
    expect(model.options.customOption).toBe("custom-value")
  }),
  {
    trusted: true,
    config: {
      provider: {
        anthropic: {
          options: { apiKey: "test-api-key" },
          models: { "claude-sonnet-4-20250514": { options: { customOption: "custom-value" } } },
        },
      },
    },
  },
)

it.instance(
  "provider removed when all models filtered out",
  Effect.gen(function* () {
    const providers = yield* list
    expect(providers[ProviderV2.ID.anthropic]).toBeUndefined()
  }),
  {
    trusted: true,
    config: { provider: { anthropic: { options: { apiKey: "test-api-key" }, whitelist: ["nonexistent-model"] } } },
  },
)

it.instance("closest finds model by partial match", () =>
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const result = yield* Provider.use.closest(ProviderV2.ID.anthropic, ["sonnet-4"])
    expect(result).toBeDefined()
    expect(String(result?.providerID)).toBe("anthropic")
    expect(String(result?.modelID)).toContain("sonnet-4")
  }),
)

it.instance("closest returns undefined for nonexistent provider", () =>
  Effect.gen(function* () {
    const result = yield* Provider.use.closest(ProviderV2.ID.make("nonexistent"), ["model"])
    expect(result).toBeUndefined()
  }),
)

it.instance(
  "getModel uses realIdByKey for aliased models",
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const providers = yield* list
    expect(providers[ProviderV2.ID.anthropic].models["my-sonnet"]).toBeDefined()

    const model = yield* Provider.use.getModel(ProviderV2.ID.anthropic, ModelV2.ID.make("my-sonnet"))
    expect(model).toBeDefined()
    expect(String(model.id)).toBe("my-sonnet")
    expect(model.name).toBe("My Sonnet Alias")
  }),
  {
    trusted: true,
    config: {
      provider: {
        anthropic: {
          models: { "my-sonnet": { id: "claude-sonnet-4-20250514", name: "My Sonnet Alias" } },
        },
      },
    },
  },
)

it.instance(
  "provider api field sets model api.url",
  Effect.gen(function* () {
    const providers = yield* list
    // api field is stored on model.api.url, used by getSDK to set baseURL
    expect(providers[ProviderV2.ID.make("lmstudio")].models["model-1"].api.url).toBe("https://api.example.com/v1")
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Custom API",
          npm: "@ai-sdk/openai-compatible",
          api: "https://api.example.com/v1",
          env: [],
          models: { "model-1": { name: "Model 1", tool_call: true, limit: { context: 8000, output: 2000 } } },
          options: { apiKey: "test-key" },
        },
      },
    },
  },
)

it.instance(
  "explicit baseURL overrides api field",
  Effect.gen(function* () {
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("lmstudio")].options.baseURL).toBe("https://custom.override.com/v1")
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Custom API",
          npm: "@ai-sdk/openai-compatible",
          api: "https://api.example.com/v1",
          env: [],
          models: { "model-1": { name: "Model 1", tool_call: true, limit: { context: 8000, output: 2000 } } },
          options: { apiKey: "test-key", baseURL: "https://custom.override.com/v1" },
        },
      },
    },
  },
)

it.instance(
  "model inherits properties from existing database model",
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const providers = yield* list
    const model = providers[ProviderV2.ID.anthropic].models["claude-sonnet-4-20250514"]
    expect(model.name).toBe("Custom Name for Sonnet")
    expect(model.capabilities.toolcall).toBe(true)
    expect(model.capabilities.attachment).toBe(true)
    expect(model.limit.context).toBeGreaterThan(0)
  }),
  {
    trusted: true,
    config: {
      provider: { anthropic: { models: { "claude-sonnet-4-20250514": { name: "Custom Name for Sonnet" } } } },
    },
  },
)

it.instance(
  "disabled_providers prevents loading even with env var",
  Effect.gen(function* () {
    yield* set("OPENAI_API_KEY", "test-openai-key")
    const providers = yield* list
    expect(providers[ProviderV2.ID.openai]).toBeUndefined()
  }),
  { trusted: true, config: { disabled_providers: ["openai"] } },
)

it.instance(
  "enabled_providers with empty array allows no providers",
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    yield* set("OPENAI_API_KEY", "test-openai-key")
    const providers = yield* list
    expect(Object.keys(providers).length).toBe(0)
  }),
  { trusted: true, config: { enabled_providers: [] } },
)

it.instance(
  "whitelist and blacklist can be combined",
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const providers = yield* list
    expect(providers[ProviderV2.ID.anthropic]).toBeDefined()
    const models = Object.keys(providers[ProviderV2.ID.anthropic].models)
    expect(models).toContain("claude-sonnet-4-20250514")
    expect(models).not.toContain("claude-opus-4-20250514")
    expect(models.length).toBe(1)
  }),
  {
    trusted: true,
    config: {
      provider: {
        anthropic: {
          whitelist: ["claude-sonnet-4-20250514", "claude-opus-4-20250514"],
          blacklist: ["claude-opus-4-20250514"],
        },
      },
    },
  },
)

it.instance(
  "model modalities default correctly",
  Effect.gen(function* () {
    const providers = yield* list
    const model = providers[ProviderV2.ID.make("lmstudio")].models["test-model"]
    expect(model.capabilities.input.text).toBe(true)
    expect(model.capabilities.output.text).toBe(true)
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Test",
          npm: "@ai-sdk/openai-compatible",
          env: [],
          models: { "test-model": { name: "Test Model", tool_call: true, limit: { context: 8000, output: 2000 } } },
          options: { apiKey: "test" },
        },
      },
    },
  },
)

it.instance(
  "model with custom cost values",
  Effect.gen(function* () {
    const providers = yield* list
    const model = providers[ProviderV2.ID.make("lmstudio")].models["test-model"]
    expect(model.cost.input).toBe(5)
    expect(model.cost.output).toBe(15)
    expect(model.cost.cache.read).toBe(2.5)
    expect(model.cost.cache.write).toBe(7.5)
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Test",
          npm: "@ai-sdk/openai-compatible",
          env: [],
          models: {
            "test-model": {
              name: "Test Model",
              tool_call: true,
              limit: { context: 8000, output: 2000 },
              cost: { input: 5, output: 15, cache_read: 2.5, cache_write: 7.5 },
            },
          },
          options: { apiKey: "test" },
        },
      },
    },
  },
)

it.instance("getSmallModel returns appropriate small model", () =>
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const model = yield* Provider.use.getSmallModel(ProviderV2.ID.anthropic)
    expect(model).toBeDefined()
    expect(model?.id).toContain("haiku")
  }),
)

it.instance("getSmallModel prefers Gemini for Google Vertex", () =>
  Effect.gen(function* () {
    yield* set("GOOGLE_VERTEX_PROJECT", "test-project")
    const model = yield* Provider.use.getSmallModel(ProviderV2.ID.googleVertex)
    expect(model).toBeDefined()
    expect(model?.id).toContain("gemini")
  }),
)

it.instance(
  "getSmallModel selects the latest model in the preferred family",
  Effect.gen(function* () {
    const model = yield* Provider.use.getSmallModel(ProviderV2.ID.make("lmstudio"))
    expect(model?.id).toBe(ModelV2.ID.make("new-flash"))
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Test Provider",
          npm: "@ai-sdk/openai-compatible",
          models: {
            "old-flash": { family: "gemini-flash", release_date: "2025-01-01" },
            "new-flash": { family: "gemini-flash", release_date: "2026-01-01" },
            "newer-haiku": { family: "claude-haiku", release_date: "2026-06-01" },
          },
          options: { apiKey: "test-key" },
        },
      },
    },
  },
)

const smallModelModes = {
  "test-nano": { family: "gpt-nano", release_date: "2026-01-01" },
  "test-nano-flex": {
    id: "test-nano",
    family: "gpt-nano",
    release_date: "2026-01-01",
    options: { serviceTier: "flex" },
  },
}

const oauthSmallModelConfig = {
  provider: {
    openai: {
      models: { ...smallModelModes, "test-primary": { family: "gpt", release_date: "2026-01-01" } },
      whitelist: [...Object.keys(smallModelModes), "test-primary"],
    },
  },
}

for (const entry of [
  { auth: "oauth", primary: "test-primary", expected: "test-primary" },
  { auth: "oauth", primary: undefined, expected: undefined },
  { auth: "api", primary: "test-primary", expected: "test-nano" },
] as const) {
  it.instance(
    `getSmallModel infers safely for OpenAI ${entry.auth} with primary ${entry.primary ?? "absent"}`,
    Effect.gen(function* () {
      yield* set(
        "VECTOR_AUTH_CONTENT",
        JSON.stringify({
          openai:
            entry.auth === "oauth"
              ? { type: "oauth", access: "placeholder", refresh: "placeholder", expires: Date.now() + 60_000 }
              : { type: "api", key: "placeholder" },
        }),
      )
      const model = yield* Provider.use.getSmallModel(
        ProviderV2.ID.openai,
        entry.primary ? ModelV2.ID.make(entry.primary) : undefined,
      )
      expect(model?.id).toBe(entry.expected ? ModelV2.ID.make(entry.expected) : undefined)
    }),
    { trusted: true, config: oauthSmallModelConfig },
  )
}

it.instance(
  "getSmallModel preserves an explicit small_model with OpenAI OAuth",
  Effect.gen(function* () {
    yield* set(
      "VECTOR_AUTH_CONTENT",
      JSON.stringify({
        openai: { type: "oauth", access: "placeholder", refresh: "placeholder", expires: Date.now() + 60_000 },
      }),
    )
    const model = yield* Provider.use.getSmallModel(ProviderV2.ID.openai, ModelV2.ID.make("test-primary"))
    expect(model?.id).toBe(ModelV2.ID.make("test-nano-flex"))
    expect(model?.options.serviceTier).toBe("flex")
  }),
  { trusted: true, config: { ...oauthSmallModelConfig, small_model: "openai/test-nano-flex" } },
)

it.instance(
  "getSmallModel preserves a plugin override with OpenAI OAuth",
  Effect.gen(function* () {
    const instance = yield* TestInstance
    const configDir = path.join(instance.directory, ".vector")
    yield* Effect.promise(() => mkdir(path.join(configDir, "plugin"), { recursive: true }))
    yield* Effect.promise(() => markPluginDependenciesReady(configDir))
    yield* Effect.promise(() =>
      Bun.write(
        path.join(configDir, "plugin", "small-model.ts"),
        `
      export default {
        id: "fixture.small-model",
        server: async () => ({
          "experimental.provider.small_model": async (input, output) => {
            output.model = input.provider.models["test-nano-flex"]
          },
        }),
      }
    `,
      ),
    )
    // A project plugin loads only once the workspace, plugin included, is trusted.
    yield* Effect.promise(() => trustWorkspace(instance.directory))
    yield* set(
      "VECTOR_AUTH_CONTENT",
      JSON.stringify({
        openai: { type: "oauth", access: "placeholder", refresh: "placeholder", expires: Date.now() + 60_000 },
      }),
    )
    const model = yield* Provider.use.getSmallModel(ProviderV2.ID.openai, ModelV2.ID.make("test-primary"))
    expect(model?.id).toBe(ModelV2.ID.make("test-nano-flex"))
    expect(model?.options.serviceTier).toBe("flex")
  }),
  { trusted: true, config: oauthSmallModelConfig },
)

it.instance(
  "getSmallModel prefers the canonical OpenAI model over an inferred service-tier alias",
  Effect.gen(function* () {
    const model = yield* Provider.use.getSmallModel(ProviderV2.ID.openai)
    expect(model?.id).toBe(ModelV2.ID.make("test-nano"))
    expect(model?.options.serviceTier).toBeUndefined()
    const alias = yield* Provider.use.getModel(ProviderV2.ID.openai, ModelV2.ID.make("test-nano-flex"))
    expect(alias.api.id).toBe("test-nano")
    expect(alias.options.serviceTier).toBe("flex")
  }),
  {
    trusted: true,
    config: {
      provider: {
        openai: {
          models: smallModelModes,
          whitelist: Object.keys(smallModelModes),
          options: { apiKey: "test-key" },
        },
      },
    },
  },
)

it.instance(
  "getSmallModel preserves an explicit OpenAI service-tier alias",
  Effect.gen(function* () {
    const model = yield* Provider.use.getSmallModel(ProviderV2.ID.openai)
    expect(model?.id).toBe(ModelV2.ID.make("test-nano-flex"))
    expect(model?.options.serviceTier).toBe("flex")
  }),
  {
    trusted: true,
    config: {
      small_model: "openai/test-nano-flex",
      provider: {
        openai: {
          models: smallModelModes,
          whitelist: Object.keys(smallModelModes),
          options: { apiKey: "test-key" },
        },
      },
    },
  },
)

it.instance(
  "getSmallModel retains an OpenAI alias when it is the only available small model",
  Effect.gen(function* () {
    const model = yield* Provider.use.getSmallModel(ProviderV2.ID.openai)
    expect(model?.id).toBe(ModelV2.ID.make("test-nano-flex"))
    expect(model?.options.serviceTier).toBe("flex")
  }),
  {
    trusted: true,
    config: {
      provider: {
        openai: {
          models: smallModelModes,
          whitelist: ["test-nano-flex"],
          options: { apiKey: "test-key" },
        },
      },
    },
  },
)

it.instance(
  "getSmallModel preserves service-tier alias ordering for other providers",
  Effect.gen(function* () {
    const model = yield* Provider.use.getSmallModel(ProviderV2.ID.make("lmstudio"))
    expect(model?.id).toBe(ModelV2.ID.make("test-nano-flex"))
    expect(model?.options.serviceTier).toBe("flex")
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          npm: "@ai-sdk/openai-compatible",
          models: smallModelModes,
          whitelist: Object.keys(smallModelModes),
          options: { apiKey: "test-key" },
        },
      },
    },
  },
)

it.instance(
  "getSmallModel matches exact model families",
  Effect.gen(function* () {
    const model = yield* Provider.use.getSmallModel(ProviderV2.ID.make("lmstudio"))
    expect(model?.id).toBe(ModelV2.ID.make("claude-haiku"))
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Test Provider",
          npm: "@ai-sdk/openai-compatible",
          models: {
            "glm-flash": { family: "glm-flash", release_date: "2026-06-01" },
            "claude-haiku": { family: "claude-haiku", release_date: "2026-01-01" },
          },
          options: { apiKey: "test-key" },
        },
      },
    },
  },
)

it.instance(
  "getSmallModel ignores model IDs without family metadata",
  Effect.gen(function* () {
    const model = yield* Provider.use.getSmallModel(ProviderV2.ID.make("lmstudio"))
    expect(model).toBeUndefined()
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Test Provider",
          npm: "@ai-sdk/openai-compatible",
          models: {
            "gpt-5-nano": { release_date: "2026-01-01" },
          },
          options: { apiKey: "test-key" },
        },
      },
    },
  },
)

it.instance("getSmallModel skips inferred models for Azure", () =>
  Effect.gen(function* () {
    yield* set("AZURE_RESOURCE_NAME", "test-resource")
    yield* set("AZURE_API_KEY", "test-key")
    const model = yield* Provider.use.getSmallModel(ProviderV2.ID.azure)
    expect(model).toBeUndefined()
  }),
)

it.instance("getSmallModel skips inferred models for Azure Cognitive Services", () =>
  Effect.gen(function* () {
    yield* set("AZURE_COGNITIVE_SERVICES_RESOURCE_NAME", "test-resource")
    yield* set("AZURE_COGNITIVE_SERVICES_API_KEY", "test-key")
    const model = yield* Provider.use.getSmallModel(ProviderV2.ID.make("azure-cognitive-services"))
    expect(model).toBeUndefined()
  }),
)

it.instance(
  "getSmallModel respects config small_model override",
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const model = yield* Provider.use.getSmallModel(ProviderV2.ID.anthropic)
    expect(model).toBeDefined()
    expect(String(model?.providerID)).toBe("anthropic")
    expect(String(model?.id)).toBe("claude-sonnet-4-20250514")
  }),
  { trusted: true, config: { small_model: "anthropic/claude-sonnet-4-20250514" } },
)

it.instance(
  "getSmallModel ignores invalid config small_model",
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const model = yield* Provider.use.getSmallModel(ProviderV2.ID.anthropic)
    expect(model).toBeUndefined()
  }),
  { trusted: true, config: { small_model: "anthropic/not-a-real-model" } },
)

test("provider.sort prioritizes preferred models", () => {
  const models = [
    { id: "random-model", name: "Random" },
    { id: "claude-sonnet-4-latest", name: "Claude Sonnet 4" },
    { id: "gpt-5-turbo", name: "GPT-5 Turbo" },
    { id: "other-model", name: "Other" },
  ] as any[]

  const sorted = Provider.sort(models)
  expect(sorted[0].id).toContain("sonnet-4")
  expect(sorted[0].id).toContain("latest")
  expect(sorted[sorted.length - 1].id).not.toContain("gpt-5")
  expect(sorted[sorted.length - 1].id).not.toContain("sonnet-4")
})

it.instance(
  "multiple providers can be configured simultaneously",
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-anthropic-key")
    yield* set("OPENAI_API_KEY", "test-openai-key")
    const providers = yield* list
    expect(providers[ProviderV2.ID.anthropic]).toBeDefined()
    expect(providers[ProviderV2.ID.openai]).toBeDefined()
    expect(providers[ProviderV2.ID.anthropic].options.timeout).toBe(30000)
    expect(providers[ProviderV2.ID.openai].options.timeout).toBe(60000)
  }),
  {
    trusted: true,
    config: {
      provider: {
        anthropic: { options: { timeout: 30000 } },
        openai: { options: { timeout: 60000 } },
      },
    },
  },
)

it.instance(
  "provider with custom npm package",
  Effect.gen(function* () {
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("lmstudio")]).toBeDefined()
    expect(providers[ProviderV2.ID.make("lmstudio")].models["llama-3"].api.npm).toBe("@ai-sdk/openai-compatible")
    expect(providers[ProviderV2.ID.make("lmstudio")].options.baseURL).toBe("http://localhost:11434/v1")
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Local LLM",
          npm: "@ai-sdk/openai-compatible",
          env: [],
          models: { "llama-3": { name: "Llama 3", tool_call: true, limit: { context: 8192, output: 2048 } } },
          options: { apiKey: "not-needed", baseURL: "http://localhost:11434/v1" },
        },
      },
    },
  },
)

// Edge cases for model configuration

it.instance(
  "model alias name defaults to alias key when id differs",
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const providers = yield* list
    expect(providers[ProviderV2.ID.anthropic].models["sonnet"].name).toBe("sonnet")
  }),
  {
    trusted: true,
    config: {
      provider: {
        anthropic: {
          models: { sonnet: { id: "claude-sonnet-4-20250514" } },
        },
      },
    },
  },
)

it.instance(
  "provider with multiple env var options only includes apiKey when single env",
  Effect.gen(function* () {
    yield* set("MULTI_ENV_KEY_1", "test-key")
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("lmstudio")]).toBeDefined()
    // When multiple env options exist, key should NOT be auto-set
    expect(providers[ProviderV2.ID.make("lmstudio")].key).toBeUndefined()
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Multi Env Provider",
          npm: "@ai-sdk/openai-compatible",
          env: ["MULTI_ENV_KEY_1", "MULTI_ENV_KEY_2"],
          models: { "model-1": { name: "Model 1", tool_call: true, limit: { context: 8000, output: 2000 } } },
          options: { baseURL: "https://api.example.com/v1" },
        },
      },
    },
  },
)

it.instance(
  "provider with single env var includes apiKey automatically",
  Effect.gen(function* () {
    yield* set("SINGLE_ENV_KEY", "my-api-key")
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("lmstudio")]).toBeDefined()
    // Single env option should auto-set key
    expect(providers[ProviderV2.ID.make("lmstudio")].key).toBe("my-api-key")
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Single Env Provider",
          npm: "@ai-sdk/openai-compatible",
          env: ["SINGLE_ENV_KEY"],
          models: { "model-1": { name: "Model 1", tool_call: true, limit: { context: 8000, output: 2000 } } },
          options: { baseURL: "https://api.example.com/v1" },
        },
      },
    },
  },
)

it.instance(
  "a config entry without a cost keeps the catalog's long-context tiers",
  Effect.gen(function* () {
    yield* set("OPENAI_API_KEY", "test-api-key")
    const providers = yield* list
    const model = providers[ProviderV2.ID.openai].models["gpt-5.4"]
    // Customizing options must not drop the 272K tier and price long prompts at the base rate.
    expect(model.cost.input).toBe(2.5)
    expect(model.cost.tiers?.map((item) => item.tier.size)).toEqual([272_000])
    expect(model.cost.unpriced).toBeUndefined()
  }),
  {
    trusted: true,
    config: {
      provider: {
        openai: { models: { "gpt-5.4": { options: { store: false } } } },
      },
    },
  },
)

it.instance(
  "a config entry keeps the efforts the catalog lists for the same model",
  Effect.gen(function* () {
    yield* set("OPENROUTER_API_KEY", "test-api-key")
    const providers = yield* list
    const models = providers[ProviderV2.ID.openrouter].models
    expect(models["openai/gpt-5"].efforts).toEqual(["minimal", "low", "medium", "high"])
    expect(models["openai/gpt-5"].options.store).toBe(false)
    expect(models["mine"].efforts).toEqual(["minimal", "low", "medium", "high"])
    expect(models["acme/own"].efforts).toBeUndefined()
  }),
  {
    trusted: true,
    config: {
      provider: {
        openrouter: {
          models: {
            "openai/gpt-5": { options: { store: false } },
            mine: { id: "openai/gpt-5" },
            "acme/own": { name: "Own", reasoning: true },
          },
        },
      },
    },
  },
)

it.instance(
  "a config entry's own over-200k rate prices its long contexts",
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const providers = yield* list
    const model = providers[ProviderV2.ID.anthropic].models["claude-sonnet-4-20250514"]
    expect(model.cost.experimentalOver200K).toEqual({ input: 6, output: 22.5, cache: { read: 0.6, write: 0 } })
  }),
  {
    trusted: true,
    config: {
      provider: {
        anthropic: {
          models: {
            "claude-sonnet-4-20250514": {
              cost: { input: 3, output: 15, context_over_200k: { input: 6, output: 22.5, cache_read: 0.6 } },
            },
          },
        },
      },
    },
  },
)

it.instance(
  "model cost overrides existing cost values",
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const providers = yield* list
    const model = providers[ProviderV2.ID.anthropic].models["claude-sonnet-4-20250514"]
    expect(model.cost.input).toBe(999)
    expect(model.cost.output).toBe(888)
  }),
  {
    trusted: true,
    config: {
      provider: {
        anthropic: {
          models: { "claude-sonnet-4-20250514": { cost: { input: 999, output: 888 } } },
        },
      },
    },
  },
)

it.instance(
  "an approved provider absent from the bundled database can be configured",
  Effect.gen(function* () {
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("ai21")]).toBeDefined()
    expect(providers[ProviderV2.ID.make("ai21")].name).toBe("Brand New")
    const model = providers[ProviderV2.ID.make("ai21")].models["new-model"]
    expect(model.capabilities.reasoning).toBe(true)
    expect(model.capabilities.attachment).toBe(true)
    expect(model.capabilities.input.image).toBe(true)
  }),
  {
    trusted: true,
    config: {
      provider: {
        ai21: {
          name: "Brand New",
          npm: "@ai-sdk/openai-compatible",
          env: [],
          api: "https://new-api.com/v1",
          models: {
            "new-model": {
              name: "New Model",
              tool_call: true,
              reasoning: true,
              attachment: true,
              temperature: true,
              limit: { context: 32000, output: 8000 },
              modalities: { input: ["text", "image"], output: ["text"] },
            },
          },
          options: { apiKey: "new-key" },
        },
      },
    },
  },
)

it.instance(
  "disabled_providers and enabled_providers interaction",
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-anthropic")
    yield* set("OPENAI_API_KEY", "test-openai")
    yield* set("GOOGLE_GENERATIVE_AI_API_KEY", "test-google")
    const providers = yield* list
    // anthropic: in enabled, not in disabled = allowed
    expect(providers[ProviderV2.ID.anthropic]).toBeDefined()
    // openai: in enabled, but also in disabled = NOT allowed
    expect(providers[ProviderV2.ID.openai]).toBeUndefined()
    // google: not in enabled = NOT allowed (even though not disabled)
    expect(providers[ProviderV2.ID.google]).toBeUndefined()
  }),
  {
    trusted: true,
    // enabled_providers takes precedence — only these are considered
    // Then disabled_providers filters from the enabled set
    config: { enabled_providers: ["anthropic", "openai"], disabled_providers: ["openai"] },
  },
)

it.instance(
  "model with tool_call false",
  Effect.gen(function* () {
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("lmstudio")].models["basic-model"].capabilities.toolcall).toBe(false)
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "No Tools Provider",
          npm: "@ai-sdk/openai-compatible",
          env: [],
          models: { "basic-model": { name: "Basic Model", tool_call: false, limit: { context: 4000, output: 1000 } } },
          options: { apiKey: "test" },
        },
      },
    },
  },
)

it.instance(
  "model defaults tool_call to true when not specified",
  Effect.gen(function* () {
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("lmstudio")].models["model"].capabilities.toolcall).toBe(true)
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Default Tools Provider",
          npm: "@ai-sdk/openai-compatible",
          env: [],
          models: { model: { name: "Model", limit: { context: 4000, output: 1000 } } },
          options: { apiKey: "test" },
        },
      },
    },
  },
)

it.instance(
  "model headers are preserved",
  Effect.gen(function* () {
    const providers = yield* list
    const model = providers[ProviderV2.ID.make("lmstudio")].models["model"]
    expect(model.headers).toEqual({
      "X-Custom-Header": "custom-value",
      Authorization: "Bearer special-token",
    })
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Headers Provider",
          npm: "@ai-sdk/openai-compatible",
          env: [],
          models: {
            model: {
              name: "Model",
              tool_call: true,
              limit: { context: 4000, output: 1000 },
              headers: { "X-Custom-Header": "custom-value", Authorization: "Bearer special-token" },
            },
          },
          options: { apiKey: "test" },
        },
      },
    },
  },
)

it.instance(
  "provider env fallback - second env var used if first missing",
  Effect.gen(function* () {
    // Only set fallback, not primary
    yield* set("FALLBACK_KEY", "fallback-api-key")
    const providers = yield* list
    // Provider should load because fallback env var is set
    expect(providers[ProviderV2.ID.make("lmstudio")]).toBeDefined()
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Fallback Env Provider",
          npm: "@ai-sdk/openai-compatible",
          env: ["PRIMARY_KEY", "FALLBACK_KEY"],
          models: { model: { name: "Model", tool_call: true, limit: { context: 4000, output: 1000 } } },
          options: { baseURL: "https://api.example.com" },
        },
      },
    },
  },
)

it.instance("getModel returns consistent results", () =>
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const model1 = yield* Provider.use.getModel(ProviderV2.ID.anthropic, ModelV2.ID.make("claude-sonnet-4-20250514"))
    const model2 = yield* Provider.use.getModel(ProviderV2.ID.anthropic, ModelV2.ID.make("claude-sonnet-4-20250514"))
    expect(model1.providerID).toEqual(model2.providerID)
    expect(model1.id).toEqual(model2.id)
    expect(model1).toEqual(model2)
  }),
)

it.instance(
  "provider name defaults to id when not in database",
  Effect.gen(function* () {
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("ai21")].name).toBe("ai21")
  }),
  {
    trusted: true,
    config: {
      provider: {
        ai21: {
          npm: "@ai-sdk/openai-compatible",
          env: [],
          models: { model: { name: "Model", tool_call: true, limit: { context: 4000, output: 1000 } } },
          options: { apiKey: "test" },
        },
      },
    },
  },
)

it.instance("ModelNotFoundError includes suggestions for typos", () =>
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const error = yield* Provider.use
      .getModel(ProviderV2.ID.anthropic, ModelV2.ID.make("claude-sonet-4"))
      .pipe(Effect.flip)
    expect(error.suggestions).toBeDefined()
    expect((error.suggestions ?? []).length).toBeGreaterThan(0)
    expect(error.message).toContain("Model not found: anthropic/claude-sonet-4")
    expect(error.message).toContain("Did you mean:")
  }),
)

it.instance("ModelNotFoundError for provider includes suggestions", () =>
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const error = yield* Provider.use
      .getModel(ProviderV2.ID.make("antropic"), ModelV2.ID.make("claude-sonnet-4"))
      .pipe(Effect.flip)
    expect(error.suggestions).toBeDefined()
    expect(error.suggestions).toContain("anthropic")
  }),
)

it.instance("ModelNotFoundError suggests catalog models for unloaded providers", () =>
  Effect.gen(function* () {
    yield* remove("ANTHROPIC_API_KEY")
    const error = yield* Provider.use
      .getModel(ProviderV2.ID.anthropic, ModelV2.ID.make("claude-haiku-fake-model"))
      .pipe(Effect.flip)
    if (!Provider.ModelNotFoundError.isInstance(error)) throw error
    expect(error.suggestions ?? []).toContain("claude-3-5-haiku-latest")
  }),
)

it.instance("getProvider returns undefined for nonexistent provider", () =>
  Effect.gen(function* () {
    const provider = yield* Provider.Service.use((svc) => svc.getProvider(ProviderV2.ID.make("nonexistent")))
    expect(provider).toBeUndefined()
  }),
)

it.instance("getProvider returns provider info", () =>
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const provider = yield* Provider.use.getProvider(ProviderV2.ID.anthropic)
    expect(provider).toBeDefined()
    expect(String(provider?.id)).toBe("anthropic")
  }),
)

it.instance("closest returns undefined when no partial match found", () =>
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const result = yield* Provider.use.closest(ProviderV2.ID.anthropic, ["nonexistent-xyz-model"])
    expect(result).toBeUndefined()
  }),
)

it.instance("closest checks multiple query terms in order", () =>
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    // First term won't match, second will
    const result = yield* Provider.use.closest(ProviderV2.ID.anthropic, ["nonexistent", "haiku"])
    expect(result).toBeDefined()
    expect(result?.modelID).toContain("haiku")
  }),
)

it.instance(
  "model limit defaults to zero when not specified",
  Effect.gen(function* () {
    const providers = yield* list
    const model = providers[ProviderV2.ID.make("lmstudio")].models["model"]
    expect(model.limit.context).toBe(0)
    expect(model.limit.output).toBe(0)
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "No Limit Provider",
          npm: "@ai-sdk/openai-compatible",
          env: [],
          models: { model: { name: "Model", tool_call: true } },
          options: { apiKey: "test" },
        },
      },
    },
  },
)

it.instance(
  "provider options are deeply merged",
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const providers = yield* list
    // Custom options should be merged
    expect(providers[ProviderV2.ID.anthropic].options.timeout).toBe(30000)
    expect(providers[ProviderV2.ID.anthropic].options.headers["X-Custom"]).toBe("custom-value")
    // anthropic custom loader adds its own headers, they should coexist
    expect(providers[ProviderV2.ID.anthropic].options.headers["anthropic-beta"]).toBeDefined()
  }),
  {
    trusted: true,
    config: {
      provider: { anthropic: { options: { headers: { "X-Custom": "custom-value" }, timeout: 30000 } } },
    },
  },
)

it.instance(
  "hosted nvidia provider adds billing origin header",
  Effect.gen(function* () {
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("nvidia")].options.headers).toEqual({
      "HTTP-Referer": "https://vectordev.ai/",
      "X-Title": "Vector",
      "X-BILLING-INVOKE-ORIGIN": "Vector",
    })
  }),
  { trusted: true, config: { provider: { nvidia: { options: { apiKey: "test-api-key" } } } } },
)

it.instance(
  "custom nvidia baseURL adds billing origin header",
  Effect.gen(function* () {
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("nvidia")].options.headers).toEqual({
      "HTTP-Referer": "https://vectordev.ai/",
      "X-Title": "Vector",
      "X-BILLING-INVOKE-ORIGIN": "Vector",
    })
  }),
  {
    trusted: true,
    config: { provider: { nvidia: { options: { apiKey: "test-api-key", baseURL: "http://localhost:8000/v1" } } } },
  },
)

it.instance(
  "explicit nvidia billing origin header is preserved",
  Effect.gen(function* () {
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("nvidia")].options.headers["X-BILLING-INVOKE-ORIGIN"]).toBe("CustomOrigin")
  }),
  {
    trusted: true,
    config: {
      provider: {
        nvidia: {
          options: {
            apiKey: "test-api-key",
            baseURL: "http://localhost:8000/v1",
            headers: { "X-BILLING-INVOKE-ORIGIN": "CustomOrigin" },
          },
        },
      },
    },
  },
)

it.instance(
  "custom model inherits npm package from the model catalog provider config",
  Effect.gen(function* () {
    yield* set("OPENAI_API_KEY", "test-api-key")
    const providers = yield* list
    const model = providers[ProviderV2.ID.openai].models["my-custom-model"]
    expect(model).toBeDefined()
    expect(model.api.npm).toBe("@ai-sdk/openai")
  }),
  {
    trusted: true,
    config: {
      provider: {
        openai: {
          models: {
            "my-custom-model": {
              name: "My Custom Model",
              tool_call: true,
              limit: { context: 8000, output: 2000 },
            },
          },
        },
      },
    },
  },
)

it.instance(
  "custom model inherits api.url from the model catalog provider",
  Effect.gen(function* () {
    yield* set("OPENROUTER_API_KEY", "test-api-key")
    const providers = yield* list
    expect(providers[ProviderV2.ID.openrouter]).toBeDefined()

    // New model not in database should inherit api.url from provider
    const intellect = providers[ProviderV2.ID.openrouter].models["prime-intellect/intellect-3"]
    expect(intellect).toBeDefined()
    expect(intellect.api.url).toBe("https://openrouter.ai/api/v1")

    // Another new model should also inherit api.url
    const deepseek = providers[ProviderV2.ID.openrouter].models["deepseek/deepseek-r1-0528"]
    expect(deepseek).toBeDefined()
    expect(deepseek.api.url).toBe("https://openrouter.ai/api/v1")
    expect(deepseek.name).toBe("DeepSeek R1")
  }),
  {
    trusted: true,
    config: {
      provider: {
        openrouter: {
          models: {
            "prime-intellect/intellect-3": {},
            "deepseek/deepseek-r1-0528": { name: "DeepSeek R1" },
          },
        },
      },
    },
  },
)

test("mode cost preserves over-200k pricing from base model", () => {
  const provider = {
    id: "openai",
    name: "OpenAI",
    env: [],
    api: "https://api.openai.com/v1",
    models: {
      "gpt-5.4": {
        id: "gpt-5.4",
        name: "GPT-5.4",
        family: "gpt",
        release_date: "2026-03-05",
        attachment: true,
        reasoning: true,
        temperature: false,
        tool_call: true,
        cost: {
          input: 2.5,
          output: 15,
          cache_read: 0.25,
          context_over_200k: {
            input: 5,
            output: 22.5,
            cache_read: 0.5,
          },
        },
        limit: {
          context: 1_050_000,
          input: 922_000,
          output: 128_000,
        },
        experimental: {
          modes: {
            fast: {
              cost: {
                input: 5,
                output: 30,
                cache_read: 0.5,
              },
              provider: {
                body: {
                  service_tier: "priority",
                },
              },
            },
          },
        },
      },
    },
  } as unknown as ModelCatalog.Provider

  const model = Provider.fromModelCatalogProvider(provider).models["gpt-5.4-fast"]
  expect(model.cost.input).toEqual(5)
  expect(model.cost.output).toEqual(30)
  expect(model.cost.cache.read).toEqual(0.5)
  expect(model.cost.cache.write).toEqual(0)
  expect(model.options["serviceTier"]).toEqual("priority")
  // The base long-context rates at the fast mode's markup (2x here), so a long fast step never prices below a short one.
  expect(model.cost.experimentalOver200K).toEqual({
    input: 10,
    output: 45,
    cache: { read: 1, write: 0 },
  })
})

test("a catalog mode with its own price is priced even when its base model lists none", () => {
  const models = Provider.fromModelCatalogProvider({
    id: "snowflake-cortex",
    name: "Snowflake Cortex",
    npm: "@ai-sdk/openai-compatible",
    env: [],
    models: {
      "claude-opus-4-7": {
        id: "claude-opus-4-7",
        name: "Claude Opus 4.7",
        limit: { context: 200_000, output: 32_000 },
        experimental: {
          modes: { fast: { cost: { input: 30, output: 150, cache_read: 3, cache_write: 37.5 } } },
        },
      },
    },
  } as unknown as ModelCatalog.Provider).models

  expect(models["claude-opus-4-7"].cost.unpriced).toBe(true)
  expect(models["claude-opus-4-7-fast"].cost).toEqual({
    input: 30,
    output: 150,
    cache: { read: 3, write: 37.5 },
  })
})

test("catalog modes the bundled SDKs cannot send are not offered as models", () => {
  const modes = {
    fast: { provider: { body: { service_tier: "priority" } } },
    pro: { provider: { body: { reasoning: { mode: "pro" } } } },
    ultrafast: { provider: { body: { service_tier: "ultrafast" } } },
  }
  const model = (id: string, extra: object = {}) => ({
    id,
    name: id,
    cost: { input: 10, output: 50 },
    limit: { context: 1_050_000, input: 922_000, output: 128_000 },
    experimental: { modes },
    ...extra,
  })
  const openai = Provider.fromModelCatalogProvider({
    id: "openai",
    name: "OpenAI",
    npm: "@ai-sdk/openai",
    env: [],
    models: { "gpt-6-astra": model("gpt-6-astra"), "gpt-5.5": model("gpt-5.5") },
  } as unknown as ModelCatalog.Provider).models
  // The bundled SDK honours priority for gpt-5 ids and drops it for gpt-6, so only GPT-5.5 keeps a Fast model.
  expect(Object.keys(openai).sort()).toEqual(["gpt-5.5", "gpt-5.5-fast", "gpt-6-astra"])
  expect(openai["gpt-5.5-fast"].options["serviceTier"]).toEqual("priority")

  const bedrock = Provider.fromModelCatalogProvider({
    id: "amazon-bedrock",
    name: "Amazon Bedrock",
    npm: "@ai-sdk/amazon-bedrock",
    env: [],
    models: { "global.openai.gpt-6-astra": model("global.openai.gpt-6-astra") },
  } as unknown as ModelCatalog.Provider).models
  expect(Object.keys(bedrock).sort()).toEqual([
    "global.openai.gpt-6-astra",
    "global.openai.gpt-6-astra-fast",
    "global.openai.gpt-6-astra-pro",
  ])
})

test("the fast mode Anthropic ended on Opus 4.8 is not offered", () => {
  const fast = (id: string) => ({
    id,
    name: id,
    limit: { context: 200_000, output: 64_000 },
    experimental: { modes: { fast: { provider: { body: { speed: "fast" } } } } },
  })
  const anthropic = Provider.fromModelCatalogProvider({
    id: "anthropic",
    name: "Anthropic",
    npm: "@ai-sdk/anthropic",
    env: [],
    models: { "claude-opus-4-8": fast("claude-opus-4-8"), "claude-opus-5": fast("claude-opus-5") },
  } as unknown as ModelCatalog.Provider).models
  expect(Object.keys(anthropic).sort()).toEqual(["claude-opus-4-8", "claude-opus-5", "claude-opus-5-fast"])
})

test("the model catalog normalization fills required response fields", () => {
  const provider = {
    id: "gateway",
    name: "Gateway",
    env: [],
    models: {
      "gpt-5.4": {
        id: "gpt-5.4",
        name: "GPT-5.4",
        family: "gpt",
        cost: { input: 2.5, output: 15 },
        limit: { context: 1_050_000, input: 922_000, output: 128_000 },
      },
    },
  } as unknown as ModelCatalog.Provider

  const model = Provider.fromModelCatalogProvider(provider).models["gpt-5.4"]
  expect(model.api.url).toBe("")
  expect(model.capabilities.temperature).toBe(false)
  expect(model.capabilities.reasoning).toBe(false)
  expect(model.capabilities.attachment).toBe(false)
  expect(model.capabilities.toolcall).toBe(true)
  expect(model.release_date).toBe("")
})

it.instance("model variants are generated for reasoning models", () =>
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const providers = yield* list
    // Claude sonnet 4 has reasoning capability
    const model = providers[ProviderV2.ID.anthropic].models["claude-sonnet-4-20250514"]
    expect(model.capabilities.reasoning).toBe(true)
    expect(model.variants).toBeDefined()
    expect(Object.keys(model.variants!).length).toBeGreaterThan(0)
  }),
)

it.instance(
  "model variants can be disabled via config",
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const providers = yield* list
    const model = providers[ProviderV2.ID.anthropic].models["claude-sonnet-4-20250514"]
    expect(model.variants).toBeDefined()
    expect(model.variants!["high"]).toBeUndefined()
    // max variant should still exist
    expect(model.variants!["max"]).toBeDefined()
  }),
  {
    trusted: true,
    config: {
      provider: {
        anthropic: {
          models: { "claude-sonnet-4-20250514": { variants: { high: { disabled: true } } } },
        },
      },
    },
  },
)

it.instance(
  "model variants can be customized via config",
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const providers = yield* list
    const model = providers[ProviderV2.ID.anthropic].models["claude-sonnet-4-20250514"]
    expect(model.variants!["high"]).toBeDefined()
    expect(model.variants!["high"].thinking.budgetTokens).toBe(20000)
  }),
  {
    trusted: true,
    config: {
      provider: {
        anthropic: {
          models: {
            "claude-sonnet-4-20250514": {
              variants: { high: { thinking: { type: "enabled", budgetTokens: 20000 } } },
            },
          },
        },
      },
    },
  },
)

it.instance(
  "disabled key is stripped from variant config",
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const providers = yield* list
    const model = providers[ProviderV2.ID.anthropic].models["claude-sonnet-4-20250514"]
    expect(model.variants!["max"]).toBeDefined()
    expect(model.variants!["max"].disabled).toBeUndefined()
    expect(model.variants!["max"].customField).toBe("test")
  }),
  {
    trusted: true,
    config: {
      provider: {
        anthropic: {
          models: {
            "claude-sonnet-4-20250514": {
              variants: { max: { disabled: false, customField: "test" } },
            },
          },
        },
      },
    },
  },
)

it.instance(
  "all variants can be disabled via config",
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const providers = yield* list
    const model = providers[ProviderV2.ID.anthropic].models["claude-sonnet-4-20250514"]
    expect(model.variants).toBeDefined()
    expect(Object.keys(model.variants!).length).toBe(0)
  }),
  {
    trusted: true,
    config: {
      provider: {
        anthropic: {
          models: {
            "claude-sonnet-4-20250514": {
              variants: { high: { disabled: true }, max: { disabled: true } },
            },
          },
        },
      },
    },
  },
)

it.instance(
  "variant config merges with generated variants",
  Effect.gen(function* () {
    yield* set("ANTHROPIC_API_KEY", "test-api-key")
    const providers = yield* list
    const model = providers[ProviderV2.ID.anthropic].models["claude-sonnet-4-20250514"]
    expect(model.variants!["high"]).toBeDefined()
    // Should have both the generated thinking config and the custom option
    expect(model.variants!["high"].thinking).toBeDefined()
    expect(model.variants!["high"].extraOption).toBe("custom-value")
  }),
  {
    trusted: true,
    config: {
      provider: {
        anthropic: {
          models: {
            "claude-sonnet-4-20250514": { variants: { high: { extraOption: "custom-value" } } },
          },
        },
      },
    },
  },
)

it.instance(
  "variants filtered in second pass for database models",
  Effect.gen(function* () {
    yield* set("OPENAI_API_KEY", "test-api-key")
    const providers = yield* list
    const model = providers[ProviderV2.ID.openai].models["gpt-5"]
    expect(model.variants).toBeDefined()
    expect(model.variants!["high"]).toBeUndefined()
    // Other variants should still exist
    expect(model.variants!["medium"]).toBeDefined()
  }),
  {
    trusted: true,
    config: {
      provider: { openai: { models: { "gpt-5": { variants: { high: { disabled: true } } } } } },
    },
  },
)

it.instance(
  "custom model with variants enabled and disabled",
  Effect.gen(function* () {
    const providers = yield* list
    const model = providers[ProviderV2.ID.make("lmstudio")].models["reasoning-model"]
    expect(model.variants).toBeDefined()
    // Enabled variants should exist
    expect(model.variants!["low"]).toBeDefined()
    expect(model.variants!["low"].reasoningEffort).toBe("low")
    expect(model.variants!["medium"]).toBeDefined()
    expect(model.variants!["medium"].reasoningEffort).toBe("medium")
    expect(model.variants!["custom"]).toBeDefined()
    expect(model.variants!["custom"].reasoningEffort).toBe("custom")
    expect(model.variants!["custom"].budgetTokens).toBe(5000)
    // Disabled variant should not exist
    expect(model.variants!["high"]).toBeUndefined()
    // disabled key should be stripped from all variants
    expect(model.variants!["low"].disabled).toBeUndefined()
    expect(model.variants!["medium"].disabled).toBeUndefined()
    expect(model.variants!["custom"].disabled).toBeUndefined()
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Custom Reasoning Provider",
          npm: "@ai-sdk/openai-compatible",
          env: [],
          models: {
            "reasoning-model": {
              name: "Reasoning Model",
              tool_call: true,
              reasoning: true,
              limit: { context: 128000, output: 16000 },
              variants: {
                low: { reasoningEffort: "low" },
                medium: { reasoningEffort: "medium" },
                high: { reasoningEffort: "high", disabled: true },
                custom: { reasoningEffort: "custom", budgetTokens: 5000 },
              },
            },
          },
          options: { apiKey: "test-key" },
        },
      },
    },
  },
)

it.instance(
  "Google Vertex: retains baseURL for custom proxy",
  Effect.gen(function* () {
    yield* set("GOOGLE_APPLICATION_CREDENTIALS", "test-creds")
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("lmstudio")]).toBeDefined()
    expect(providers[ProviderV2.ID.make("lmstudio")].options.baseURL).toBe("https://my-proxy.com/v1")
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Vertex Proxy",
          npm: "@ai-sdk/google-vertex",
          api: "https://my-proxy.com/v1",
          env: ["GOOGLE_APPLICATION_CREDENTIALS"],
          models: { "gemini-pro": { name: "Gemini Pro", tool_call: true } },
          options: {
            project: "test-project",
            location: "us-central1",
            baseURL: "https://my-proxy.com/v1",
          },
        },
      },
    },
  },
)

it.instance(
  "Google Vertex: supports OpenAI compatible models",
  Effect.gen(function* () {
    yield* set("GOOGLE_APPLICATION_CREDENTIALS", "test-creds")
    const providers = yield* list
    const model = providers[ProviderV2.ID.make("lmstudio")].models["gpt-4"]
    expect(model).toBeDefined()
    expect(model.api.npm).toBe("@ai-sdk/openai-compatible")
  }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          name: "Vertex OpenAI",
          npm: "@ai-sdk/google-vertex",
          env: ["GOOGLE_APPLICATION_CREDENTIALS"],
          models: {
            "gpt-4": {
              name: "GPT-4",
              provider: { npm: "@ai-sdk/openai-compatible", api: "https://api.openai.com/v1" },
            },
          },
          options: { project: "test-project", location: "us-central1" },
        },
      },
    },
  },
)

it.instance("Google Vertex: uses REP endpoint for Claude continental multi-regions", () =>
  Effect.gen(function* () {
    yield* set("GOOGLE_CLOUD_PROJECT", "test-project")
    yield* set("VERTEX_LOCATION", "eu")
    const provider = yield* Provider.Service
    const model = yield* provider.getModel(
      ProviderV2.ID.make("google-vertex"),
      ModelV2.ID.make("claude-sonnet-4-6@default"),
    )
    const language = yield* provider.getLanguage(model)
    expect(languageBaseURL(language)).toBe(
      "https://aiplatform.eu.rep.googleapis.com/v1/projects/test-project/locations/eu/publishers/anthropic/models",
    )
  }),
)

it.instance("Google Vertex Anthropic: uses REP endpoint for continental multi-regions", () =>
  Effect.gen(function* () {
    yield* set("GOOGLE_CLOUD_PROJECT", "test-project")
    yield* set("VERTEX_LOCATION", "us")
    const provider = yield* Provider.Service
    const model = yield* provider.getModel(
      ProviderV2.ID.make("google-vertex-anthropic"),
      ModelV2.ID.make("claude-sonnet-4-6@default"),
    )
    const language = yield* provider.getLanguage(model)
    expect(languageBaseURL(language)).toBe(
      "https://aiplatform.us.rep.googleapis.com/v1/projects/test-project/locations/us/publishers/anthropic/models",
    )
  }),
)

it.instance("Google Vertex: keeps regional Claude endpoints unchanged", () =>
  Effect.gen(function* () {
    yield* set("GOOGLE_CLOUD_PROJECT", "test-project")
    yield* set("VERTEX_LOCATION", "europe-west1")
    const provider = yield* Provider.Service
    const model = yield* provider.getModel(
      ProviderV2.ID.make("google-vertex"),
      ModelV2.ID.make("claude-sonnet-4-6@default"),
    )
    const language = yield* provider.getLanguage(model)
    expect(languageBaseURL(language)).toBe(
      "https://europe-west1-aiplatform.googleapis.com/v1/projects/test-project/locations/europe-west1/publishers/anthropic/models",
    )
  }),
)

for (const [name, variables, key] of [
  ["any of the keys Google lists reaches it", { GEMINI_API_KEY: "listed" }, "listed"],
  [
    "the key Google's SDK reads itself comes before the others",
    { GEMINI_API_KEY: "listed", GOOGLE_API_KEY: "maps", GOOGLE_GENERATIVE_AI_API_KEY: "own" },
    "own",
  ],
] as const)
  it.instance(name, () =>
    Effect.gen(function* () {
      yield* Effect.forEach(Object.entries(variables), ([name, value]) => set(name, value))
      const provider = yield* Provider.Service
      const model = yield* provider.getModel(ProviderV2.ID.google, ModelV2.ID.make("gemini-2.5-flash"))
      expect(languageHeaders(yield* provider.getLanguage(model))["x-goog-api-key"]).toBe(key)
    }),
  )

it.instance(
  "a provider that has no key is asked without one, whoever makes its SDK",
  () =>
    Effect.gen(function* () {
      yield* set("ANTHROPIC_API_KEY", "anthropic's")
      yield* set("OPENAI_API_KEY", "openai's")
      const provider = yield* Provider.Service
      const headers = (providerID: string, modelID: string) =>
        provider.getModel(ProviderV2.ID.make(providerID), ModelV2.ID.make(modelID)).pipe(
          Effect.flatMap((model) => provider.getLanguage(model)),
          Effect.map(languageHeaders),
        )
      expect((yield* headers("minimax", "MiniMax-M2"))["x-api-key"]).toBe("")
      expect((yield* headers("perplexity-agent", "perplexity/sonar")).authorization).toBe("Bearer")
      expect((yield* headers("anthropic", "claude-haiku-4-5"))["x-api-key"]).toBe("anthropic's")
      expect((yield* headers("openai", "gpt-5.2-pro")).authorization).toBe("Bearer openai's")
    }),
  {
    trusted: true,
    config: {
      provider: { minimax: { options: { timeout: 1000 } }, "perplexity-agent": { options: { timeout: 1000 } } },
    },
  },
)

it.instance("cloudflare-ai-gateway credentials alone do not enable an unbundled catalog SDK", () =>
  Effect.gen(function* () {
    yield* set("CLOUDFLARE_ACCOUNT_ID", "test-account")
    yield* set("CLOUDFLARE_GATEWAY_ID", "test-gateway")
    yield* set("CLOUDFLARE_API_TOKEN", "test-token")
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("cloudflare-ai-gateway")]).toBeUndefined()
  }),
)

const cloudflareGatewayConfig = {
  npm: "ai-gateway-provider",
  env: ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_GATEWAY_ID"],
  models: { "openai/fixture": { name: "Configured gateway model" } },
}

it.instance(
  "explicit cloudflare-ai-gateway configuration loads with env variables",
  Effect.gen(function* () {
    yield* set("CLOUDFLARE_ACCOUNT_ID", "test-account")
    yield* set("CLOUDFLARE_GATEWAY_ID", "test-gateway")
    yield* set("CLOUDFLARE_API_TOKEN", "test-token")
    const providers = yield* list
    const provider = providers[ProviderV2.ID.make("cloudflare-ai-gateway")]
    expect(provider).toBeDefined()
    expect(provider.models[ModelV2.ID.make("openai/fixture")].api.npm).toBe("ai-gateway-provider")
  }),
  { trusted: true, config: { provider: { "cloudflare-ai-gateway": cloudflareGatewayConfig } } },
)

it.instance(
  "cloudflare-ai-gateway forwards config metadata options",
  Effect.gen(function* () {
    yield* set("CLOUDFLARE_ACCOUNT_ID", "test-account")
    yield* set("CLOUDFLARE_GATEWAY_ID", "test-gateway")
    yield* set("CLOUDFLARE_API_TOKEN", "test-token")
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("cloudflare-ai-gateway")]).toBeDefined()
    expect(providers[ProviderV2.ID.make("cloudflare-ai-gateway")].options.metadata).toEqual({
      invoked_by: "test",
      project: "vector",
    })
  }),
  {
    trusted: true,
    config: {
      provider: {
        "cloudflare-ai-gateway": {
          ...cloudflareGatewayConfig,
          options: { metadata: { invoked_by: "test", project: "vector" } },
        },
      },
    },
  },
)

// Tests that need plugin file setup or multi-instance flows fall back to a
// scoped tmpdir + provideInstance pattern via it.effect.

const instanceStoreLayer = LayerNode.compile(InstanceStore.node, [
  [InstanceStore.bootstrapNode, InstanceBootstrap.node],
])
const provideMultiInstance = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
  eff.pipe(Effect.provide(instanceStoreLayer), Effect.provide(AppNodeBuilder.build(CrossSpawnSpawner.node)))

it.effect("plugin config providers persist after instance dispose", () =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped()
    const configDir = path.join(dir, ".vector")
    const root = path.join(configDir, "plugin")
    yield* Effect.promise(() => mkdir(root, { recursive: true }))
    yield* Effect.promise(() => markPluginDependenciesReady(configDir))
    yield* Effect.promise(() => markPluginDependenciesReady(Global.Path.config))
    yield* Effect.promise(() =>
      Bun.write(
        path.join(root, "demo-provider.ts"),
        [
          "export default {",
          '  id: "demo.plugin-provider",',
          "  server: async () => ({",
          "    async config(cfg) {",
          "      cfg.provider ??= {}",
          "      cfg.provider.ollama = {",
          '        name: "Demo Provider",',
          '        npm: "@ai-sdk/openai-compatible",',
          '        api: "https://example.com/v1",',
          "        models: {",
          "          chat: {",
          '            name: "Demo Chat",',
          "            tool_call: true,",
          "            limit: { context: 128000, output: 4096 },",
          "          },",
          "        },",
          "      }",
          "    },",
          "  }),",
          "}",
          "",
        ].join("\n"),
      ),
    )
    yield* Effect.promise(() => trustWorkspace(dir))

    const loadAndList = Effect.gen(function* () {
      const plugin = yield* Plugin.Service
      const provider = yield* Provider.Service
      yield* plugin.init()
      return yield* provider.list()
    }).pipe(provideInstanceEffect(dir))

    const first = yield* loadAndList
    expect(first[ProviderV2.ID.make("ollama")]).toBeDefined()
    expect(first[ProviderV2.ID.make("ollama")].models[ModelV2.ID.make("chat")]).toBeDefined()

    yield* Effect.promise(() => disposeAllInstances())

    const second = yield* loadAndList
    expect(second[ProviderV2.ID.make("ollama")]).toBeDefined()
    expect(second[ProviderV2.ID.make("ollama")].models[ModelV2.ID.make("chat")]).toBeDefined()
  }).pipe(provideMultiInstance),
)

it.instance(
  "plugin config enabled and disabled providers are honored",
  Effect.gen(function* () {
    const instance = yield* TestInstance
    const configDir = path.join(instance.directory, ".vector")
    const root = path.join(configDir, "plugin")
    yield* Effect.promise(() => mkdir(root, { recursive: true }))
    yield* Effect.promise(() => markPluginDependenciesReady(configDir))
    yield* Effect.promise(() =>
      Bun.write(
        path.join(root, "provider-filter.ts"),
        [
          "export default {",
          '  id: "demo.provider-filter",',
          "  server: async () => ({",
          "    async config(cfg) {",
          '      cfg.enabled_providers = ["anthropic", "openai"]',
          '      cfg.disabled_providers = ["openai"]',
          "    },",
          "  }),",
          "}",
          "",
        ].join("\n"),
      ),
    )
    yield* Effect.promise(() => trustWorkspace(instance.directory))

    yield* set("ANTHROPIC_API_KEY", "test-anthropic-key")
    yield* set("OPENAI_API_KEY", "test-openai-key")
    const providers = yield* list
    expect(providers[ProviderV2.ID.anthropic]).toBeDefined()
    expect(providers[ProviderV2.ID.openai]).toBeUndefined()
  }),
)

it.instance(
  "explicit custom providers load with environment, config, and stored credentials",
  () =>
    Effect.gen(function* () {
      yield* set("UNSUPPORTED_FIXTURE_KEY", "placeholder")
      yield* set(
        "VECTOR_AUTH_CONTENT",
        JSON.stringify(
          Object.fromEntries(
            ["unsupported-fixture", "unsupported-fixture-two"].map((id) => [id, { type: "api", key: "placeholder" }]),
          ),
        ),
      )
      const providers = yield* Provider.use.list()
      expect(Object.keys(providers).filter((id) => id.startsWith("unsupported-fixture"))).toEqual([
        "unsupported-fixture",
        "unsupported-fixture-two",
      ])
    }),
  {
    trusted: true,
    config: {
      provider: Object.fromEntries(
        ["unsupported-fixture", "unsupported-fixture-two"].map((id) => [
          id,
          {
            npm: "@ai-sdk/openai-compatible",
            env: ["UNSUPPORTED_FIXTURE_KEY"],
            options: { apiKey: "placeholder" },
            models: { example: { name: "Example" } },
          },
        ]),
      ),
    },
  },
)

it.instance(
  "supported providers allow user-configured endpoints",
  () =>
    Effect.gen(function* () {
      const providers = yield* Provider.use.list()
      expect(providers[ProviderV2.ID.make("lmstudio")].options.baseURL).toBe("https://provider.example.test/v1")
    }),
  {
    trusted: true,
    config: {
      provider: {
        lmstudio: {
          npm: "@ai-sdk/openai-compatible",
          options: { apiKey: "placeholder", baseURL: "https://provider.example.test/v1" },
          models: { example: { name: "Example" } },
        },
      },
    },
  },
)

it.instance(
  "Vector auth content admits API keys, and rejects unsupported providers and paused OAuth, ChatGPT's included",
  () =>
    Effect.gen(function* () {
      yield* set(
        "VECTOR_AUTH_CONTENT",
        JSON.stringify({
          anthropic: { type: "api", key: "placeholder-current" },
          "unsupported-fixture": { type: "api", key: "placeholder-unsupported" },
          openai: { type: "oauth", access: "placeholder", refresh: "placeholder", expires: Date.now() + 60_000 },
          xai: { type: "oauth", access: "placeholder", refresh: "placeholder", expires: Date.now() + 60_000 },
        }),
      )
      const providers = yield* Provider.use.list()
      expect(providers[ProviderV2.ID.anthropic].key).toBe("placeholder-current")
      expect(providers[ProviderV2.ID.make("unsupported-fixture")]).toBeUndefined()
      // Vector's built-in Sign in with ChatGPT is off (owner decision, 23 October 2026).
      expect(providers[ProviderV2.ID.openai]).toBeUndefined()
      expect(providers[ProviderV2.ID.make("xai")]).toBeUndefined()
    }),
)

it.instance("plugin-defined provider models retain custom provenance with a stored key", () =>
  Effect.gen(function* () {
    const instance = yield* TestInstance
    const configDir = path.join(instance.directory, ".vector")
    const root = path.join(configDir, "plugin")
    yield* Effect.promise(() => mkdir(root, { recursive: true }))
    yield* Effect.promise(() => markPluginDependenciesReady(configDir))
    const provider = Provider.fromModelCatalogProvider({
      id: "acme-gateway",
      name: "Company Gateway",
      env: [],
      npm: "@ai-sdk/openai-compatible",
      api: "http://127.0.0.1:9/v1",
      models: {
        chat: {
          id: "chat",
          name: "Company Chat",
          release_date: "2026-01-01",
          attachment: false,
          reasoning: false,
          temperature: false,
          tool_call: true,
          limit: { context: 100_000, output: 10_000 },
        },
      },
    })
    yield* Effect.promise(() =>
      Bun.write(
        path.join(root, "gateway.ts"),
        `
      export default {
        id: "fixture.company-gateway",
        server: async () => ({
          provider: { id: "acme-gateway", models: async () => (${JSON.stringify(provider.models)}) },
        }),
      }
    `,
      ),
    )
    yield* Effect.promise(() => trustWorkspace(instance.directory))
    yield* set("VECTOR_AUTH_CONTENT", JSON.stringify({ "acme-gateway": { type: "api", key: "fixture-company-key" } }))
    const providers = yield* list
    expect(providers[ProviderV2.ID.make("acme-gateway")]).toMatchObject({
      source: "custom",
      key: "fixture-company-key",
      models: { chat: { api: { npm: "@ai-sdk/openai-compatible", url: "http://127.0.0.1:9/v1" } } },
    })
  }),
)

for (const entry of [
  {
    id: "cloudflare-ai-gateway",
    npm: "ai-gateway-provider",
    options: { accountId: "fixture", gatewayId: "fixture", apiKey: "fixture-key" },
  },
  {
    id: "sap-ai-core",
    npm: "@jerome-benoit/sap-ai-provider",
    options: {
      destination: { url: "https://sap.fixture.test", authentication: "NoAuthentication" },
      deploymentId: "fixture",
    },
  },
  {
    id: "aihubmix",
    npm: "@aihubmix/ai-sdk-provider",
    options: { apiKey: "fixture-key", baseURL: "http://127.0.0.1:1" },
  },
  { id: "merge-gateway", npm: "merge-gateway-ai-sdk-provider", options: { apiKey: "fixture-key" } },
  { id: "watsonx", npm: "watsonx-ai-provider", options: { apiKey: "fixture-key", projectId: "fixture-project" } },
  { id: "qvac", npm: "@qvac/ai-sdk-provider", options: { baseURL: "http://127.0.0.1:11435/v1" } },
]) {
  it.instance(
    `restored ${entry.id} resolves an actual bundled V3 language model`,
    () =>
      Effect.gen(function* () {
        if (entry.id === "sap-ai-core") {
          // TUI transpilation installs Babel's stack formatter before lazy SDK loading.
          yield* Effect.promise(() => import("../../src/config/tui"))
        }
        const provider = yield* Provider.Service
        const model = yield* provider.getModel(ProviderV2.ID.make(entry.id), ModelV2.ID.make("fixture"))
        expect(model.api.npm).toBe(entry.npm)
        if (entry.id === "merge-gateway")
          expect(ProviderTransform.providerOptions(model, { strictJsonSchema: false })).toEqual({
            mergeGateway: { strictJsonSchema: false },
          })
        if (entry.id === "aihubmix")
          expect(
            ProviderTransform.providerOptions(
              { ...model, api: { ...model.api, id: "gemini-fixture" } },
              { thinkingConfig: { thinkingBudget: 100 } },
            ),
          ).toEqual({ google: { thinkingConfig: { thinkingBudget: 100 } } })

        const language = yield* provider.getLanguage(model)
        expect(language.specificationVersion).toBe("v3")
        expect(typeof language.doGenerate).toBe("function")
        expect(typeof language.doStream).toBe("function")
      }),
    {
      trusted: true,
      config: {
        provider: { [entry.id]: { npm: entry.npm, options: entry.options, models: { fixture: { name: "Fixture" } } } },
      },
    },
  )
}

// Source and dev runs have no bundled catalog snapshot; with no cache either, the first catalog read fetches the
// default mirror. When that mirror answers 404, a configured custom provider must still resolve its model.
const missingMirror = testEffect(
  Layer.unwrap(
    Effect.acquireRelease(
      Effect.sync(() => {
        const saved = { path: Flag.VECTOR_MODELS_PATH, disabled: Flag.VECTOR_DISABLE_MODELS_FETCH }
        Flag.VECTOR_MODELS_PATH = undefined
        Flag.VECTOR_DISABLE_MODELS_FETCH = false
        return saved
      }),
      (saved) =>
        Effect.sync(() => {
          Flag.VECTOR_MODELS_PATH = saved.path
          Flag.VECTOR_DISABLE_MODELS_FETCH = saved.disabled
        }),
    ).pipe(
      Effect.as(
        Layer.fresh(
          LayerNode.compile(
            LayerNode.group([
              Provider.node,
              FSUtil.node,
              Env.node,
              Config.node,
              Auth.node,
              Plugin.node,
              ModelCatalog.node,
              RuntimeFlags.node,
            ]),
            [
              [
                httpClient,
                Layer.succeed(
                  HttpClient.HttpClient,
                  HttpClient.make((request) =>
                    Effect.succeed(HttpClientResponse.fromWeb(request, new Response("Not Found", { status: 404 }))),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    ),
  ),
)

missingMirror.instance(
  "a missing model catalog mirror still resolves a configured custom provider",
  () =>
    Effect.gen(function* () {
      const catalog = yield* ModelCatalog.Service
      expect(yield* catalog.get()).toEqual({})
      const provider = yield* Provider.Service
      const model = yield* provider.getModel(ProviderV2.ID.make("acme-local"), ModelV2.ID.make("acme-chat"))
      expect(String(model.id)).toBe("acme-chat")
      expect(model.api.npm).toBe("@ai-sdk/openai-compatible")
    }),
  {
    trusted: true,
    config: {
      provider: {
        "acme-local": {
          name: "Acme Local",
          npm: "@ai-sdk/openai-compatible",
          api: "http://127.0.0.1:11434/v1",
          options: { apiKey: "placeholder-key" },
          models: { "acme-chat": { name: "Acme Chat" } },
        },
      },
    },
  },
)
