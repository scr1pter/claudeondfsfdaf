// The requests each SDK that zero data retention checks with ZdrBody sends for the calls Vector makes: a chat turn with
// tools (session/llm.ts streamText), a turn that must call a tool (ProviderTransform.toolChoice "required"), a
// structured answer (agent/agent.ts generateObject) and a title (a small call with no tools). Each SDK is pointed at a model server on 127.0.0.1 that records the request and answers an error, at the
// path its own base URL has, so nothing leaves this computer and the path is the one the SDK would use.
//
// body.test.ts checks every stored fixture against ZdrBody and captures them again to see that the SDKs still send
// them. It runs this file with `--print` in a process of its own, because other test files replace some of these SDKs
// with mocks (mock.module), which stay for every file that runs after them in the same process. After an SDK upgrade changes a request, run `bun test/zdr/fixtures/capture.ts` from packages/core to write
// the fixtures again, and review what changed before you widen any allowlist in src/zdr/body.ts.

import path from "node:path"
import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock"
import { createBedrockMantle } from "@ai-sdk/amazon-bedrock/mantle"
import { createAzure } from "@ai-sdk/azure"
import { createCerebras } from "@ai-sdk/cerebras"
import { createCohere } from "@ai-sdk/cohere"
import { createDeepInfra } from "@ai-sdk/deepinfra"
import { createGroq } from "@ai-sdk/groq"
import { createMistral } from "@ai-sdk/mistral"
import { createOpenAI } from "@ai-sdk/openai"
import { createOpenAICompatible } from "@ai-sdk/openai-compatible"
import type { LanguageModelV3, LanguageModelV3CallOptions, LanguageModelV3Prompt } from "@ai-sdk/provider"
import { createTogetherAI } from "@ai-sdk/togetherai"
import { createXai } from "@ai-sdk/xai"
import type { ZdrBody } from "@vectordevai/core/zdr/body"

export type Fixture = {
  sdk: string
  // What tells an SDK's second fixture from its first: another model, or the other API it sends.
  variant?: string
  format: ZdrBody.Format
  model: string
  requests: { call: Call; path: string; body: Record<string, unknown> }[]
}
type Call = "turn" | "required" | "object" | "title"
type SDK = {
  sdk: string
  variant?: string
  format: ZdrBody.Format
  model: string
  // The path the SDK's own base URL has, so the request's path is the one it sends there.
  base: string
  create: (baseURL: string) => LanguageModelV3
  // The provider options the engine sets for a turn (provider/transform.ts), keyed as the SDK reads them.
  options?: LanguageModelV3CallOptions["providerOptions"]
  // The engine marks cache breakpoints on messages for Claude models (transform.ts applyCaching).
  cache?: LanguageModelV3CallOptions["providerOptions"]
}

export const DIRECTORY = import.meta.dir
const KEY = "fixture-key"
// What the engine sets for a GPT-5 or later turn on OpenAI's Responses API (transform.ts options and variants).
const REASONING = {
  store: false,
  promptCacheKey: "ses_fixture",
  reasoningEffort: "medium",
  reasoningSummary: "auto",
  include: ["reasoning.encrypted_content"],
  forceReasoning: true,
}

export const SDKS: readonly SDK[] = [
  {
    sdk: "@ai-sdk/openai-compatible",
    format: "openai-compatible",
    model: "deepseek-chat",
    base: "/v1",
    // provider.ts sets includeUsage for every openai-compatible provider.
    create: (baseURL) =>
      createOpenAICompatible({ name: "deepseek", baseURL, apiKey: KEY, includeUsage: true }).chatModel("deepseek-chat"),
    options: { deepseek: { reasoningEffort: "medium" } },
  },
  {
    sdk: "@ai-sdk/cerebras",
    format: "openai-compatible",
    model: "gpt-oss-120b",
    base: "/v1",
    create: (baseURL) => createCerebras({ baseURL, apiKey: KEY })("gpt-oss-120b"),
    options: { cerebras: { reasoningEffort: "medium" } },
  },
  {
    sdk: "@ai-sdk/togetherai",
    format: "openai-compatible",
    model: "moonshotai/Kimi-K2-Instruct",
    base: "/v1",
    create: (baseURL) => createTogetherAI({ baseURL, apiKey: KEY })("moonshotai/Kimi-K2-Instruct"),
    options: { togetherai: { reasoningEffort: "medium" } },
  },
  {
    sdk: "@ai-sdk/deepinfra",
    format: "openai-compatible",
    model: "meta-llama/Llama-3.3-70B-Instruct",
    base: "/v1",
    create: (baseURL) => createDeepInfra({ baseURL, apiKey: KEY })("meta-llama/Llama-3.3-70B-Instruct"),
    options: { deepinfra: { reasoningEffort: "medium" } },
  },
  {
    sdk: "@ai-sdk/openai",
    format: "openai-responses",
    model: "gpt-5.2",
    base: "/v1",
    // provider.ts's openai loader sends every model through the Responses API; a Fast model asks for priority service.
    create: (baseURL) => createOpenAI({ baseURL, apiKey: KEY }).responses("gpt-5.2"),
    options: { openai: { ...REASONING, textVerbosity: "low", serviceTier: "priority" } },
  },
  {
    sdk: "@ai-sdk/openai",
    variant: "gpt-4.1",
    format: "openai-responses",
    model: "gpt-4.1",
    base: "/v1",
    create: (baseURL) => createOpenAI({ baseURL, apiKey: KEY }).responses("gpt-4.1"),
    // A review with private context refuses an input the model has no room for (session/llm/request.ts).
    options: { openai: { store: false, promptCacheKey: "ses_fixture", truncation: "disabled" } },
  },
  {
    sdk: "@ai-sdk/azure",
    format: "openai-responses",
    model: "gpt-5.2",
    base: "/openai",
    create: (baseURL) => createAzure({ baseURL, apiKey: KEY }).responses("gpt-5.2"),
    options: { azure: REASONING },
  },
  {
    sdk: "@ai-sdk/azure",
    variant: "chat",
    format: "openai-chat",
    model: "gpt-5.2",
    base: "/openai",
    // `useCompletionUrls` sends chat completions, without the Responses options (session/llm/request.ts).
    create: (baseURL) => createAzure({ baseURL, apiKey: KEY }).chat("gpt-5.2"),
    options: {
      openai: { store: false, promptCacheKey: "ses_fixture", reasoningEffort: "medium", forceReasoning: true },
    },
  },
  {
    sdk: "@ai-sdk/amazon-bedrock/mantle",
    format: "openai-responses",
    model: "openai.gpt-oss-120b",
    base: "/v1",
    create: (baseURL) =>
      createBedrockMantle({ region: "us-east-1", baseURL, apiKey: KEY }).responses("openai.gpt-oss-120b"),
    options: { openai: REASONING },
  },
  {
    sdk: "@ai-sdk/amazon-bedrock/mantle",
    variant: "chat",
    format: "openai-chat",
    model: "openai.gpt-oss-safeguard-20b",
    base: "/v1",
    create: (baseURL) =>
      createBedrockMantle({ region: "us-east-1", baseURL, apiKey: KEY }).chat("openai.gpt-oss-safeguard-20b"),
    options: { openai: { store: false, reasoningEffort: "medium" } },
  },
  {
    sdk: "@ai-sdk/amazon-bedrock",
    format: "bedrock-converse",
    model: "us.anthropic.claude-sonnet-4-5-20250929-v1:0",
    base: "",
    create: (baseURL) =>
      createAmazonBedrock({ region: "us-east-1", baseURL, apiKey: KEY }).languageModel(
        "us.anthropic.claude-sonnet-4-5-20250929-v1:0",
      ),
    options: { bedrock: { reasoningConfig: { type: "enabled", budgetTokens: 16000 } } },
    cache: { bedrock: { cachePoint: { type: "default" } } },
  },
  {
    sdk: "@ai-sdk/mistral",
    format: "mistral",
    model: "mistral-medium-2604",
    base: "/v1",
    create: (baseURL) => createMistral({ baseURL, apiKey: KEY })("mistral-medium-2604"),
    options: { mistral: { reasoningEffort: "high" } },
  },
  {
    sdk: "@ai-sdk/cohere",
    format: "cohere",
    model: "command-a-03-2025",
    base: "/v2",
    create: (baseURL) => createCohere({ baseURL, apiKey: KEY })("command-a-03-2025"),
  },
  {
    sdk: "@ai-sdk/groq",
    format: "groq",
    model: "openai/gpt-oss-120b",
    base: "/openai/v1",
    create: (baseURL) => createGroq({ baseURL, apiKey: KEY })("openai/gpt-oss-120b"),
    options: { groq: { reasoningEffort: "medium" } },
  },
  {
    sdk: "@ai-sdk/xai",
    format: "xai-responses",
    model: "grok-4",
    base: "/v1",
    // provider.ts's xai loader sends every model through the Responses API.
    create: (baseURL) => createXai({ baseURL, apiKey: KEY }).responses("grok-4"),
    options: { xai: { reasoningEffort: "high" } },
  },
]

const TOOLS: LanguageModelV3CallOptions["tools"] = [
  {
    type: "function",
    name: "read",
    description: "Read a file.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "edit",
    description: "Replace text in a file.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" }, old: { type: "string" }, new: { type: "string" } },
      required: ["path", "old", "new"],
      additionalProperties: false,
    },
  },
]

function turn(cache: SDK["cache"]): LanguageModelV3Prompt {
  return [
    { role: "system", content: "You are Vector, a coding agent.", providerOptions: cache },
    { role: "user", content: [{ type: "text", text: "Fix the typo in README.md." }] },
    {
      role: "assistant",
      content: [
        { type: "text", text: "I'll read it first." },
        { type: "tool-call", toolCallId: "call-1", toolName: "read", input: { path: "README.md" } },
      ],
    },
    {
      role: "tool",
      content: [
        { type: "tool-result", toolCallId: "call-1", toolName: "read", output: { type: "text", value: "# Vectr" } },
      ],
    },
    { role: "user", content: [{ type: "text", text: "Go ahead." }], providerOptions: cache },
  ]
}

const CALLS: Record<Call, (sdk: SDK) => { stream: boolean; options: LanguageModelV3CallOptions }> = {
  turn: (sdk) => ({
    stream: true,
    options: {
      prompt: turn(sdk.cache),
      tools: TOOLS,
      toolChoice: { type: "auto" },
      maxOutputTokens: 4096,
      temperature: 0.2,
      topP: 0.9,
      providerOptions: sdk.options,
    },
  }),
  required: () => ({
    stream: true,
    options: {
      prompt: [{ role: "user", content: [{ type: "text", text: "Read README.md." }] }],
      tools: TOOLS,
      toolChoice: { type: "required" },
      maxOutputTokens: 4096,
    },
  }),
  object: () => ({
    stream: false,
    options: {
      prompt: [{ role: "user", content: [{ type: "text", text: "Name three files to read." }] }],
      responseFormat: {
        type: "json",
        name: "files",
        schema: {
          type: "object",
          properties: { files: { type: "array", items: { type: "string" } } },
          required: ["files"],
          additionalProperties: false,
        },
      },
      maxOutputTokens: 1024,
    },
  }),
  title: () => ({
    stream: true,
    options: {
      prompt: [
        { role: "system", content: "Write a short title for this conversation." },
        { role: "user", content: [{ type: "text", text: "Fix the typo in README.md." }] },
      ],
      maxOutputTokens: 64,
    },
  }),
}

/** Every SDK's request for each call, recorded by a model server on 127.0.0.1. */
async function capture(): Promise<Fixture[]> {
  const seen: { path: string; body: string }[] = []
  using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url)
      // Azure's SDK names the API version in the query.
      seen.push({ path: url.pathname + url.search, body: await request.text() })
      return Response.json({ error: { message: "fixture", type: "fixture" } }, { status: 400 })
    },
  })
  const fixtures: Fixture[] = []
  for (const sdk of SDKS) {
    const model = sdk.create(`http://127.0.0.1:${server.port}${sdk.base}`)
    const requests: Fixture["requests"] = []
    for (const call of Object.keys(CALLS) as Call[]) {
      const made = CALLS[call](sdk)
      const before = seen.length
      // The server answers an error, so every call throws once its request has been recorded.
      await Promise.resolve<unknown>(made.stream ? model.doStream(made.options) : model.doGenerate(made.options)).catch(
        () => undefined,
      )
      if (seen.length !== before + 1) throw new Error(`${sdk.sdk} sent ${seen.length - before} requests for ${call}`)
      const request = seen[before]
      requests.push({ call, path: request.path, body: JSON.parse(request.body) })
    }
    fixtures.push({
      sdk: sdk.sdk,
      ...(sdk.variant ? { variant: sdk.variant } : {}),
      format: sdk.format,
      model: sdk.model,
      requests,
    })
  }
  return fixtures
}

/** The stored fixture file for an SDK, or for its other model or API. */
export function file(sdk: string, variant?: string) {
  return path.join(DIRECTORY, `${sdk.replace(/^@/, "").replace(/\//g, "-")}${variant ? `-${variant}` : ""}.json`)
}

if (import.meta.main) {
  const fixtures = await capture()
  if (process.argv.includes("--print")) await Bun.write(Bun.stdout, JSON.stringify(fixtures))
  if (!process.argv.includes("--print"))
    for (const fixture of fixtures)
      await Bun.write(file(fixture.sdk, fixture.variant), JSON.stringify(fixture, null, 2) + "\n")
}
