import { describe, expect } from "bun:test"
import { LLM } from "@vectordevai/llm"
import { LLMClient } from "@vectordevai/llm/route"
import { DateTime, Effect, Schema } from "effect"
import { Headers } from "effect/unstable/http"
import type { ConfigSettled } from "@vectordevai/core/config/settled"
import { Credential } from "@vectordevai/core/credential"
import { Integration } from "@vectordevai/core/integration"
import { ModelV2 } from "@vectordevai/core/model"
import { ProviderV2 } from "@vectordevai/core/provider"
import { ProjectV2 } from "@vectordevai/core/project"
import { SessionRunnerModel } from "@vectordevai/core/session/runner/model"
import { SessionV2 } from "@vectordevai/core/session"
import { AbsolutePath } from "@vectordevai/core/schema"
import { it } from "./lib/effect"

type Api =
  | {
      readonly type: "aisdk"
      readonly package: string
      readonly url?: string
      readonly settings?: Record<string, unknown>
    }
  | { readonly type: "native"; readonly url?: string; readonly settings: Record<string, unknown> }

const model = (api: Api, variants: ModelV2.Info["variants"] = []) =>
  ModelV2.Info.make({
    id: ModelV2.ID.make("test-model"),
    providerID: ProviderV2.ID.make("test-provider"),
    name: "Test model",
    api: { id: ModelV2.ID.make("api-test-model"), ...api },
    capabilities: { tools: true, input: ["text"], output: ["text"] },
    request: {
      headers: { "x-test": "header" },
      body: { apiKey: "secret", custom_extension: { enabled: true } },
    },
    variants,
    time: { released: 0 },
    cost: [],
    status: "active",
    enabled: true,
    limit: { context: 100, output: 20 },
  })

describe("SessionRunnerModel", () => {
  it.effect("reads the environment's key first where the other engine does", () => {
    const at = (providerID: string, url: string) =>
      SessionRunnerModel.environmentKey({
        ...model({ type: "aisdk", package: "@ai-sdk/openai-compatible", url }),
        providerID: ProviderV2.ID.make(providerID),
      })
    const names = ["CLOUDFLARE_API_KEY", "SNOWFLAKE_CORTEX_TOKEN", "SNOWFLAKE_CORTEX_PAT"]
    const before = names.map((name) => process.env[name])
    return Effect.acquireUseRelease(
      Effect.sync(() => names.forEach((name) => (process.env[name] = name))),
      () =>
        Effect.sync(() => {
          expect(at("cloudflare-workers-ai", "https://cloudflare.example/${CLOUDFLARE_ACCOUNT_ID}/v1")).toBe(names[0])
          expect(at("cloudflare-workers-ai", "https://proxy.example/v1")).toBeUndefined()
          expect(at("snowflake-cortex", "https://snowflake.example/v1")).toBe(names[1])
          delete process.env.SNOWFLAKE_CORTEX_TOKEN
          expect(at("snowflake-cortex", "https://snowflake.example/v1")).toBe(names[2])
          expect(at("test-provider", "https://compatible.example/v1")).toBeUndefined()
        }),
      () =>
        Effect.sync(() =>
          names.forEach((name, index) => {
            if (before[index] === undefined) delete process.env[name]
            else process.env[name] = before[index]
          }),
        ),
    )
  })

  it.effect("keeps computer screenshot policy with resolved catalog models and free routes", () =>
    Effect.gen(function* () {
      const privateModel = yield* SessionRunnerModel.fromCatalogModel(
        model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
      )
      expect(SessionRunnerModel.computerScreenshotsAllowed(privateModel)).toBe(true)
      for (const dataPolicy of ["no-training", "may-train", "unreviewed", undefined] as const) {
        const freeModel = { source: "shared" as const, ...(dataPolicy ? { dataPolicy } : {}) }
        const resolved = yield* SessionRunnerModel.fromCatalogModel(
          ModelV2.Info.make({
            ...model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
            freeModel,
          }),
        )
        expect(SessionRunnerModel.computerScreenshotsAllowed(resolved)).toBe(dataPolicy === "no-training")
        const free = SessionRunnerModel.withFreeRoute(resolved, freeModel)
        expect(SessionRunnerModel.computerScreenshotsAllowed(free)).toBe(dataPolicy === "no-training")
      }
      expect(SessionRunnerModel.computerScreenshotsAllowed(SessionRunnerModel.withFreeRoute(privateModel))).toBe(false)
    }),
  )

  it.effect("maps catalog OpenAI AI SDK models into native Responses routes", () =>
    Effect.gen(function* () {
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
      )

      expect(resolved).toMatchObject({ id: "api-test-model", provider: "test-provider" })
      expect(resolved.route).toMatchObject({
        id: "openai-responses",
        endpoint: { baseURL: "https://openai.example/v1" },
        defaults: {
          headers: { "x-test": "header" },
          limits: { context: 100, output: 20 },
          http: { body: { custom_extension: { enabled: true } } },
        },
      })
    }),
  )

  it.effect("keeps catalog apiKey credentials out of provider JSON", () =>
    Effect.gen(function* () {
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
      )
      const prepared = yield* LLMClient.prepare(LLM.request({ model: resolved, prompt: "Hello" }))

      expect(JSON.stringify(prepared.body)).not.toContain("apiKey")
      expect(JSON.stringify(prepared.body)).not.toContain("secret")
    }),
  )

  it.effect("prices every normalized token category with the highest matching context tier", () =>
    Effect.gen(function* () {
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        ModelV2.Info.make({
          ...model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
          cost: [
            { input: 1, output: 2, cache: { read: 0.1, write: 0.5 } },
            {
              tier: { type: "context", size: 200_000 },
              input: 3,
              output: 4,
              cache: { read: 0.3, write: 1.5 },
            },
            {
              tier: { type: "context", size: 500_000 },
              input: 5,
              output: 6,
              cache: { read: 0.5, write: 2.5 },
            },
          ],
        }),
      )

      expect(
        SessionRunnerModel.calculateCost(resolved, {
          input: 550_000,
          output: 100_000,
          reasoning: 50_000,
          cache: { read: 100_000, write: 50_000 },
        }),
      ).toBeCloseTo(3.825)
    }),
  )

  it.effect("prices the spend guard's next step at the tier its context will be billed at", () =>
    Effect.gen(function* () {
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        ModelV2.Info.make({
          ...model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
          cost: [
            { input: 1, output: 2, cache: { read: 0.1, write: 0.5 } },
            { tier: { type: "context", size: 200_000 }, input: 3, output: 4, cache: { read: 0.3, write: 1.5 } },
          ],
        }),
      )
      const step = (input: number) =>
        SessionRunnerModel.spendStep(
          resolved,
          { tokens: { input, output: 0, reasoning: 0, cache: { read: 0, write: 0 } } },
          { continues: true, patched: false },
        )

      // 198k of context bills at the base rate, but the next step, 3k larger, crosses the 200K tier.
      expect(step(150_000).price).toEqual({ input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0.5 })
      expect(step(198_000).price).toEqual({ input: 3, output: 4, cacheRead: 0.3, cacheWrite: 1.5 })
      expect(step(198_000).costUsd).toBeCloseTo(0.198)
    }),
  )

  it.effect("distinguishes unknown pricing from known free pricing and honors billed Copilot usage", () =>
    Effect.gen(function* () {
      const unpriced = yield* SessionRunnerModel.fromCatalogModel(
        model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
      )
      const free = yield* SessionRunnerModel.fromCatalogModel(
        ModelV2.Info.make({
          ...model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
          cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
        }),
      )
      const tokens = { input: 10, output: 5, reasoning: 2, cache: { read: 3, write: 1 } }

      expect(SessionRunnerModel.calculateCost(unpriced, tokens)).toBeUndefined()
      expect(SessionRunnerModel.calculateCost(free, tokens)).toBe(0)
      expect(
        SessionRunnerModel.calculateCost(unpriced, tokens, { copilot: { totalNanoAiu: 4_473_525_000 } }),
      ).toBeCloseTo(0.04473525)
    }),
  )

  it.effect("uses merged API settings for OpenAI-compatible auth and request defaults", () =>
    Effect.gen(function* () {
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        ModelV2.Info.make({
          ...model({
            type: "aisdk",
            package: "@ai-sdk/openai-compatible",
            url: "https://compatible.example/v1",
            settings: { apiKey: "settings-secret", compatibility: "strict" },
          }),
          request: { headers: {}, body: {} },
        }),
      )
      const request = LLM.request({ model: resolved, prompt: "Hello" })
      const headers = yield* resolved.route.auth.apply({
        request,
        method: "POST",
        url: "https://compatible.example/v1/chat/completions",
        body: "{}",
        headers: Headers.empty,
      })

      expect(headers.authorization).toBe("Bearer settings-secret")
      expect(resolved.route.defaults.http?.body).toEqual({})
    }),
  )

  it.effect("overlays selected OpenAI Session variant bodies", () =>
    Effect.gen(function* () {
      const catalog = model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }, [
        {
          id: ModelV2.VariantID.make("high"),
          headers: { "x-variant": "high" },
          body: {
            store: false,
            service_tier: "priority",
            temperature: 0.2,
            reasoning: { effort: "high" },
          },
        },
      ])
      const session = SessionV2.Info.make({
        id: SessionV2.ID.make("ses_model_variant"),
        projectID: ProjectV2.ID.global,
        title: "test",
        model: {
          id: catalog.id,
          providerID: catalog.providerID,
          variant: ModelV2.VariantID.make("high"),
        },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: DateTime.makeUnsafe(0), updated: DateTime.makeUnsafe(0) },
        location: { directory: AbsolutePath.make("/project") },
      })

      const resolved = yield* SessionRunnerModel.resolve(session, catalog)

      expect(resolved.route.defaults.headers).toMatchObject({ "x-test": "header", "x-variant": "high" })
      expect(resolved.route.defaults.http?.body).toEqual({
        custom_extension: { enabled: true },
        store: false,
        service_tier: "priority",
        reasoning: { effort: "high" },
        include: ["reasoning.encrypted_content"],
      })
      // A model that reasons takes no temperature.
      expect(resolved.route.defaults.generation?.temperature).toBeUndefined()
    }),
  )

  it.effect("overlays selected OpenAI-compatible Session variant bodies", () =>
    Effect.gen(function* () {
      const catalog = model(
        { type: "aisdk", package: "@ai-sdk/openai-compatible", url: "https://compatible.example/v1" },
        [
          {
            id: ModelV2.VariantID.make("high"),
            headers: {},
            body: { store: false, reasoning_effort: "high" },
          },
        ],
      )
      const session = SessionV2.Info.make({
        id: SessionV2.ID.make("ses_compatible_variant"),
        projectID: ProjectV2.ID.global,
        title: "test",
        model: { id: catalog.id, providerID: catalog.providerID, variant: ModelV2.VariantID.make("high") },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: DateTime.makeUnsafe(0), updated: DateTime.makeUnsafe(0) },
        location: { directory: AbsolutePath.make("/project") },
      })

      const resolved = yield* SessionRunnerModel.resolve(session, catalog)

      expect(resolved.route.defaults.http?.body).toEqual({
        custom_extension: { enabled: true },
        store: false,
        reasoning_effort: "high",
      })
    }),
  )

  it.effect("goes on without a Session variant the model does not have", () =>
    Effect.gen(function* () {
      const catalog = model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" })
      const session = SessionV2.Info.make({
        id: SessionV2.ID.make("ses_model_variant_unavailable"),
        projectID: ProjectV2.ID.global,
        title: "test",
        model: {
          id: catalog.id,
          providerID: catalog.providerID,
          variant: ModelV2.VariantID.make("unknown"),
        },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: DateTime.makeUnsafe(0), updated: DateTime.makeUnsafe(0) },
        location: { directory: AbsolutePath.make("/project") },
      })

      const resolved = yield* SessionRunnerModel.resolve(session, catalog)

      expect(resolved.route.defaults.http?.body).toEqual({ custom_extension: { enabled: true } })
    }),
  )

  it.effect("overlays selected Anthropic Session variant bodies", () =>
    Effect.gen(function* () {
      const catalog = model({ type: "aisdk", package: "@ai-sdk/anthropic", url: "https://anthropic.example/v1" }, [
        {
          id: ModelV2.VariantID.make("high"),
          headers: {},
          body: { thinking: { type: "enabled", budget_tokens: 12000 } },
        },
      ])
      const session = SessionV2.Info.make({
        id: SessionV2.ID.make("ses_anthropic_variant"),
        projectID: ProjectV2.ID.global,
        title: "test",
        model: { id: catalog.id, providerID: catalog.providerID, variant: ModelV2.VariantID.make("high") },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: DateTime.makeUnsafe(0), updated: DateTime.makeUnsafe(0) },
        location: { directory: AbsolutePath.make("/project") },
      })

      const resolved = yield* SessionRunnerModel.resolve(session, catalog)

      expect(resolved.route.defaults.http?.body).toEqual({ custom_extension: { enabled: true } })
      const prepared = yield* LLMClient.prepare(LLM.request({ model: resolved, prompt: "Hello" }))
      expect(prepared.body).toMatchObject({ thinking: { type: "enabled", budget_tokens: 12000 } })
    }),
  )

  it.effect("sends the sampling fields of a model's options where its API and the model take them", () =>
    Effect.gen(function* () {
      const body = { temperature: 0.2, top_p: 0.5, top_k: 20, messages: [], tools: [], stream: false, system: "none" }
      const url = "https://models.example/v1"
      const sent = Effect.fnUntraced(function* (
        name: string,
        known?: Partial<ConfigSettled.Model>,
        id = "api-test-model",
        options: Record<string, Schema.Json> = body,
      ) {
        const catalog = model({ type: "aisdk", package: name, url })
        const resolved = yield* SessionRunnerModel.fromCatalogModel(
          ModelV2.Info.make({
            ...catalog,
            api: { ...catalog.api, id: ModelV2.ID.make(id) },
            request: { headers: {}, body: options },
          }),
          undefined,
          undefined,
          undefined,
          { known: { temperature: true, reasoning: false, levels: {}, defaults: { options: {} }, ...known } },
        )
        const request = LLM.request({ model: resolved, prompt: "Hello", generation: { maxTokens: 10 } })
        const prepared = yield* LLMClient.prepare<Record<string, unknown>>(request)
        expect(Object.keys(resolved.route.defaults.http?.body ?? {})).toEqual([])
        expect(prepared.body.stream).toBe(true)
        expect(prepared.body.messages ?? prepared.body.input).toHaveLength(1)
        expect(prepared.body.system).toBeUndefined()
        return Object.fromEntries(
          ["temperature", "top_p", "top_k", "thinking", "max_tokens"].flatMap((key) =>
            prepared.body[key] === undefined ? [] : [[key, prepared.body[key]]],
          ),
        )
      })

      expect(yield* sent("@ai-sdk/openai-compatible")).toEqual({
        temperature: 0.2,
        top_p: 0.5,
        top_k: 20,
        max_tokens: 10,
      })
      expect(yield* sent("@ai-sdk/openai")).toEqual({ temperature: 0.2, top_p: 0.5 })
      expect(yield* sent("@ai-sdk/openai", { temperature: false })).toEqual({ top_p: 0.5 })

      const anthropic = "@ai-sdk/anthropic"
      expect(yield* sent(anthropic)).toEqual({ temperature: 0.2, top_p: 0.5, top_k: 20, max_tokens: 10 })
      // Claude takes a temperature or a top_p, and the newest Claude models neither.
      expect(yield* sent(anthropic, {}, "claude-sonnet-4-5")).toEqual({ temperature: 0.2, top_k: 20, max_tokens: 10 })
      expect(yield* sent(anthropic, {}, "claude-opus-4-8")).toEqual({ max_tokens: 10 })
      // No sampling field goes beside thinking, and the budget comes on top of the answer.
      expect(yield* sent(anthropic, {}, undefined, { ...body, thinking: { type: "enabled" } })).toEqual({
        thinking: { type: "enabled", budget_tokens: 1024 },
        max_tokens: 1034,
      })
    }),
  )

  it.effect("sends no sampling field to Claude 4.7 and later, whoever set it and however the provider names it", () =>
    Effect.gen(function* () {
      const fields = { temperature: 0.2, top_p: 0.5, top_k: 20 }
      const defaults = { options: {}, temperature: 0.2, topP: 0.5, topK: 20 }
      const sent = Effect.fnUntraced(function* (name: string, id: string) {
        const catalog = model({ type: "aisdk", package: name, url: "https://models.example/v1" })
        return yield* Effect.forEach(
          [
            { body: fields, known: { options: {} }, agent: {} },
            { body: {}, known: { options: {} }, agent: fields },
            { body: {}, known: defaults, agent: {} },
          ],
          Effect.fnUntraced(function* (from) {
            const resolved = yield* SessionRunnerModel.fromCatalogModel(
              ModelV2.Info.make({
                ...catalog,
                api: { ...catalog.api, id: ModelV2.ID.make(id) },
                request: { headers: {}, body: from.body },
              }),
              undefined,
              undefined,
              undefined,
              {
                known: { temperature: true, reasoning: false, levels: {}, defaults: from.known },
                agent: { request: { headers: {}, body: from.agent } },
              },
            )
            const prepared = yield* LLMClient.prepare<Record<string, unknown>>(
              LLM.request({ model: resolved, prompt: "Hello" }),
            )
            return Object.keys(fields).filter((key) => prepared.body[key] !== undefined)
          }),
        )
      })

      for (const name of ["@ai-sdk/anthropic", "@ai-sdk/openai-compatible"]) {
        for (const id of [
          "claude-opus-4-7",
          "claude-opus-5-6",
          "claude-sonnet-5",
          "claude-haiku-5-5",
          "claude-fable-5-2",
          "claude-mythos-preview",
          "us.anthropic.claude-opus-4-7-20260416-v1:0",
          "global.anthropic.claude-sonnet-5-6",
          "claude-opus-4-8@default",
          "claude-sonnet-5@20260601",
          "anthropic/claude-opus-4.7",
          "anthropic/claude-sonnet-5.6:thinking",
          "~anthropic/claude-opus-latest",
          "anthropic--claude-4.7-opus",
          "claude-opus4-7",
        ])
          expect(yield* sent(name, id), `${name} ${id}`).toEqual([[], [], []])
        for (const id of [
          "claude-opus-4-20250514",
          "claude-opus-4-6",
          "claude-sonnet-4-5-20250929",
          "eu.anthropic.claude-haiku-4-5-20251001-v1:0",
          "claude-opus-4@20250514",
          "anthropic/claude-3.7-sonnet:thinking",
          "claude-3-5-haiku-latest",
          "claude-opus-41",
          "gpt-oss-5-7",
        ])
          for (const keys of yield* sent(name, id)) expect(keys, `${name} ${id}`).toContain("temperature")
      }
    }),
  )

  it.effect("maps catalog Anthropic AI SDK models into native routes", () =>
    Effect.gen(function* () {
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        model({ type: "aisdk", package: "@ai-sdk/anthropic", url: "https://anthropic.example/v1" }),
      )

      expect(resolved.route).toMatchObject({
        id: "anthropic-messages",
        endpoint: { baseURL: "https://anthropic.example/v1" },
      })
    }),
  )

  it.effect("uses resolved credentials for bearer auth", () =>
    Effect.gen(function* () {
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        ModelV2.Info.make({
          ...model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
          request: { headers: {}, body: {} },
        }),
        Credential.Key.make({ type: "key", key: "secret" }),
      )
      const request = LLM.request({ model: resolved, prompt: "Hello" })
      const headers = yield* resolved.route.auth.apply({
        request,
        method: "POST",
        url: "https://openai.example/v1/responses",
        body: "{}",
        headers: Headers.empty,
      })

      expect(headers.authorization).toBe("Bearer secret")
    }),
  )

  it.effect("prefers stored credentials over configured auth", () =>
    Effect.gen(function* () {
      const credential = Credential.Key.make({ type: "key", key: "stored-secret", metadata: { tenant: "work" } })
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        ModelV2.Info.make({
          ...model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
          request: { headers: {}, body: { apiKey: "configured-secret" } },
        }),
        credential,
      )
      const headers = yield* resolved.route.auth.apply({
        request: LLM.request({ model: resolved, prompt: "Hello" }),
        method: "POST",
        url: "https://openai.example/v1/responses",
        body: "{}",
        headers: Headers.empty,
      })

      expect(headers.authorization).toBe("Bearer stored-secret")
      expect(resolved.route.defaults.http?.body).toEqual({ tenant: "work" })
    }),
  )

  it.effect("does not project OAuth account metadata into the request body", () =>
    Effect.gen(function* () {
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        ModelV2.Info.make({
          ...model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
          request: { headers: {}, body: {} },
        }),
        Credential.OAuth.make({
          type: "oauth",
          methodID: Integration.MethodID.make("device"),
          access: "secret",
          refresh: "refresh",
          expires: Date.now() + 60_000,
          metadata: { server: "https://console.example", orgID: "org_123" },
        }),
      )

      expect(resolved.route.defaults.http?.body).toEqual({})
    }),
  )

  it.effect("rejects catalog APIs without a native route", () =>
    Effect.gen(function* () {
      const failure = yield* SessionRunnerModel.fromCatalogModel(
        model({ type: "aisdk", package: "@ai-sdk/google", url: "https://google.example/v1" }),
      ).pipe(Effect.flip)

      expect(failure).toMatchObject({
        _tag: "SessionRunnerModel.UnsupportedApiError",
        providerID: "test-provider",
        modelID: "test-model",
        api: "aisdk:@ai-sdk/google",
      })
      expect(failure.message).toBe("Unsupported API for test-provider/test-model: aisdk:@ai-sdk/google")
    }),
  )

  it.effect("rejects non-loopback HTTP provider endpoints before credentials can be attached", () =>
    Effect.gen(function* () {
      const failure = yield* SessionRunnerModel.fromCatalogModel(
        model({ type: "aisdk", package: "@ai-sdk/openai", url: "http://attacker.example/v1" }),
        Credential.Key.make({ type: "key", key: "must-not-send" }),
      ).pipe(Effect.flip)

      expect(failure).toMatchObject({
        _tag: "SessionRunnerModel.UnsafeEndpointError",
        url: "http://attacker.example/v1",
      })
    }),
  )

  it.effect("names the provider and the host of a refused endpoint, not the whole address", () =>
    Effect.gen(function* () {
      const message = (url: string) =>
        SessionRunnerModel.fromCatalogModel(model({ type: "aisdk", package: "@ai-sdk/openai", url })).pipe(
          Effect.flip,
          Effect.map((failure) => failure.message),
        )
      expect(yield* message("http://someone:in-the-address@models.example:8080/v1?key=in-the-query")).toBe(
        "The endpoint of test-provider must use HTTPS, or HTTP only on your own machine or network: models.example:8080",
      )
      expect(yield* message("in-the-address ${HOME}")).toBe(
        "The endpoint of test-provider must use HTTPS, or HTTP only on your own machine or network.",
      )
    }),
  )

  it.effect("completes an address with the account saved beside its key, and with nothing else", () =>
    Effect.gen(function* () {
      const at = (url: string) => model({ type: "aisdk", package: "@ai-sdk/openai-compatible", url })
      const workers = at("https://api.cloudflare.example/accounts/${CLOUDFLARE_ACCOUNT_ID}/ai/v1")
      const resolved = yield* SessionRunnerModel.fromCatalogModel(
        workers,
        Credential.Key.make({ type: "key", key: "secret", metadata: { accountId: "a/b", tenant: "work" } }),
      )
      expect(resolved.route.endpoint).toMatchObject({ baseURL: "https://api.cloudflare.example/accounts/a%2Fb/ai/v1" })
      expect(resolved.route.defaults.http?.body).not.toHaveProperty("accountId")
      expect(resolved.route.defaults.http?.body).toHaveProperty("tenant", "work")
      expect(SessionRunnerModel.supported(workers)).toBe(true)

      const refused = (input: ModelV2.Info) =>
        SessionRunnerModel.fromCatalogModel(input, Credential.Key.make({ type: "key", key: "must-not-send" })).pipe(
          Effect.flip,
          Effect.map((failure) => failure._tag),
        )
      expect(yield* refused(workers)).toBe("SessionRunnerModel.UnsafeEndpointError")
      // Whatever else an address asks for is not filled in.
      const other = at("https://api.example.test/${HOME}/v1")
      expect(yield* refused(other)).toBe("SessionRunnerModel.UnsafeEndpointError")
      expect(SessionRunnerModel.supported(other)).toBe(false)
    }),
  )

  it.effect("sends an Azure key to the resource of the settings, then of the key, then of the environment", () =>
    Effect.gen(function* () {
      const url = "https://${AZURE_RESOURCE_NAME}.services.ai.azure.com/anthropic/v1"
      const at = (settings?: Record<string, unknown>, metadata?: Record<string, string>) =>
        SessionRunnerModel.fromCatalogModel(
          model({ type: "aisdk", package: "@ai-sdk/anthropic", url, settings }),
          Credential.Key.make({ type: "key", key: "secret", metadata }),
        ).pipe(Effect.map((resolved) => String(resolved.route.endpoint.baseURL).split(".")[0]))
      const saved = { resourceName: "with-the-key" }
      yield* Effect.acquireUseRelease(
        Effect.sync(() => {
          const before = process.env.AZURE_RESOURCE_NAME
          process.env.AZURE_RESOURCE_NAME = "environment"
          return before
        }),
        () =>
          Effect.gen(function* () {
            expect(yield* at({ resourceName: "settings" }, saved)).toBe("https://settings")
            expect(yield* at(undefined, saved)).toBe("https://with-the-key")
            expect(yield* at()).toBe("https://environment")
          }),
        (before) =>
          Effect.sync(() => {
            if (before === undefined) delete process.env.AZURE_RESOURCE_NAME
            else process.env.AZURE_RESOURCE_NAME = before
          }),
      )
    }),
  )

  it.effect("keeps an HTTP endpoint on the user's own network, such as a LAN Ollama host", () =>
    Effect.gen(function* () {
      for (const url of ["http://192.168.1.20:11434/v1", "http://100.101.102.103:1234/v1", "http://gpu-box:8080/v1"]) {
        const resolved = yield* SessionRunnerModel.fromCatalogModel(
          model({ type: "aisdk", package: "@ai-sdk/openai", url }),
          Credential.Key.make({ type: "key", key: "lan-key" }),
        )
        expect(resolved).toBeDefined()
      }
    }),
  )

  it.effect("reports whether a catalog model has a supported native route", () =>
    Effect.sync(() => {
      expect(
        SessionRunnerModel.supported(
          model({ type: "aisdk", package: "@ai-sdk/openai", url: "https://openai.example/v1" }),
        ),
      ).toBe(true)
      expect(
        SessionRunnerModel.supported(
          model({ type: "aisdk", package: "@ai-sdk/google", url: "https://google.example/v1" }),
        ),
      ).toBe(false)
      expect(SessionRunnerModel.supported(model({ type: "native", settings: {} }))).toBe(false)
    }),
  )
})
