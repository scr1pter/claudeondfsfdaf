import { expect, test } from "bun:test"
import path from "node:path"
import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock"
import { createBedrockMantle } from "@ai-sdk/amazon-bedrock/mantle"
import { createAnthropic } from "@ai-sdk/anthropic"
import { createAzure } from "@ai-sdk/azure"
import { createCerebras } from "@ai-sdk/cerebras"
import { createCohere } from "@ai-sdk/cohere"
import { createDeepInfra } from "@ai-sdk/deepinfra"
import { createGoogleGenerativeAI } from "@ai-sdk/google"
import { createVertex } from "@ai-sdk/google-vertex"
import { createVertexAnthropic } from "@ai-sdk/google-vertex/anthropic"
import { createGroq } from "@ai-sdk/groq"
import { createMistral } from "@ai-sdk/mistral"
import { createOpenAI } from "@ai-sdk/openai"
import { createOpenAICompatible } from "@ai-sdk/openai-compatible"
import { createTogetherAI } from "@ai-sdk/togetherai"
import { createXai } from "@ai-sdk/xai"
import { createOpenRouter } from "@openrouter/ai-sdk-provider"
import { OAuth2Client } from "google-auth-library"
import { generateObject, generateText, jsonSchema, streamText, tool, type LanguageModel, type ModelMessage } from "ai"
import type { ModelCatalog } from "@vectordevai/core/model-catalog"
import type { RouteRefusal } from "@vectordevai/core/review/privacy"
import { ZdrOrigins } from "@vectordevai/core/zdr/origins"
import { Provider } from "@/provider/provider"
import { ProviderTransform } from "@/provider/transform"
import { ReviewRoutes } from "@/review/route"

// The last check of a request body (ReviewRoutes.sendBody) is an allowlist, so a field Vector itself sends that is not on
// it stops a working model. Every model of every provider an agreement can cover, in the catalog Vector ships, with every
// option Vector sets for it (its options, each reasoning choice, the settings of a small request, and each task size), is
// built here by the real SDK, and its request must pass. Nothing is sent: the SDK's fetch hands the request to the check.

const catalog: Record<string, ModelCatalog.Provider> = await Bun.file(
  path.join(import.meta.dir, "../../../web/public/models/api.json"),
).json()

const KEY = "sweep-key"
// An agreement that must name an account names the one every request here goes to.
const ACCOUNTS = ["azure", "azure-cognitive-services", "google-vertex", "google-vertex-anthropic"]
const compatible = (name: string, baseURL: string, model: string, fetch: typeof globalThis.fetch) =>
  createOpenAICompatible({ name, baseURL, apiKey: KEY, includeUsage: true, fetch }).languageModel(model)

// Vertex's SDKs ask Google for a token before each request, so they get a client that already has one.
const authClient = new OAuth2Client()
authClient.setCredentials({ access_token: KEY, expiry_date: Date.now() + 3_600_000 })
const VERTEX = { project: "acme", location: "us-central1", googleAuthOptions: { authClient } }

// The requests an SDK can send for a model: provider.ts's loaders pick one, and Azure's setting the other.
const SDKS: Record<
  string,
  (input: { provider: string; url: string; model: string; fetch: typeof globalThis.fetch }) => LanguageModel[]
> = {
  "@ai-sdk/openai": (input) => [createOpenAI({ apiKey: KEY, fetch: input.fetch }).responses(input.model)],
  "@ai-sdk/azure": (input) => {
    const sdk = createAzure({ resourceName: "acme", apiKey: KEY, fetch: input.fetch })
    return [sdk.responses(input.model), sdk.chat(input.model)]
  },
  "@ai-sdk/amazon-bedrock/mantle": (input) => {
    const sdk = createBedrockMantle({ region: "us-east-1", apiKey: KEY, fetch: input.fetch })
    return [sdk.responses(input.model), sdk.chat(input.model)]
  },
  "@ai-sdk/amazon-bedrock": (input) => [
    createAmazonBedrock({ region: "us-east-1", apiKey: KEY, fetch: input.fetch }).languageModel(input.model),
  ],
  "@ai-sdk/anthropic": (input) => [
    createAnthropic({
      apiKey: KEY,
      fetch: input.fetch,
      baseURL: input.url || "https://api.anthropic.com/v1",
    }).languageModel(input.model),
  ],
  "@ai-sdk/google": (input) => [
    createGoogleGenerativeAI({ apiKey: KEY, fetch: input.fetch }).languageModel(input.model),
  ],
  "@ai-sdk/google-vertex": (input) => [createVertex({ ...VERTEX, fetch: input.fetch }).languageModel(input.model)],
  "@ai-sdk/google-vertex/anthropic": (input) => [
    createVertexAnthropic({ ...VERTEX, fetch: input.fetch }).languageModel(input.model),
  ],
  "@ai-sdk/mistral": (input) => [createMistral({ apiKey: KEY, fetch: input.fetch }).languageModel(input.model)],
  "@ai-sdk/groq": (input) => [createGroq({ apiKey: KEY, fetch: input.fetch }).languageModel(input.model)],
  "@ai-sdk/cohere": (input) => [createCohere({ apiKey: KEY, fetch: input.fetch }).languageModel(input.model)],
  "@ai-sdk/xai": (input) => [createXai({ apiKey: KEY, fetch: input.fetch }).responses(input.model)],
  "@ai-sdk/cerebras": (input) => [createCerebras({ apiKey: KEY, fetch: input.fetch }).languageModel(input.model)],
  "@ai-sdk/togetherai": (input) => [createTogetherAI({ apiKey: KEY, fetch: input.fetch }).languageModel(input.model)],
  "@ai-sdk/deepinfra": (input) => [createDeepInfra({ apiKey: KEY, fetch: input.fetch }).languageModel(input.model)],
  "@openrouter/ai-sdk-provider": (input) => [
    createOpenRouter({ apiKey: KEY, fetch: input.fetch }).languageModel(input.model),
  ],
  "@ai-sdk/openai-compatible": (input) => [compatible(input.provider, input.url, input.model, input.fetch)],
}

const messages: ModelMessage[] = [
  { role: "system", content: "You are Vector." },
  { role: "user", content: "Fix the typo." },
  {
    role: "assistant",
    content: [
      { type: "text", text: "Reading." },
      { type: "tool-call", toolCallId: "call_12345", toolName: "read", input: { path: "a.ts" } },
    ],
  },
  {
    role: "tool",
    content: [
      { type: "tool-result", toolCallId: "call_12345", toolName: "read", output: { type: "text", value: "x" } },
    ],
  },
  { role: "user", content: "Go on." },
]
const tools = {
  read: tool({
    description: "Read a file.",
    inputSchema: jsonSchema({ type: "object", properties: { path: { type: "string" } }, required: ["path"] }),
  }),
}

/** Every distinct set of options Vector sets for a model, as session/llm/request.ts merges them. */
function settings(model: Provider.Model) {
  const base = ProviderTransform.options({ model, sessionID: "ses_sweep", providerOptions: { setCacheKey: true } })
  const merged = [
    base,
    ProviderTransform.options({ model, sessionID: "ses_sweep", providerOptions: {} }),
    ProviderTransform.smallOptions(model),
    ...Object.values(model.variants ?? {}).map((variant) => ({ ...base, ...variant })),
    ...(["off", "default", "high"] as const).map((effort) => ({
      ...base,
      ...ProviderTransform.effortOptions(model, effort),
    })),
  ].map((options) => ({ ...options, ...model.options }))
  return [...new Map(merged.map((options) => [JSON.stringify(options), options])).values()]
}

for (const [id, provider] of Object.entries(catalog).filter(([id]) => ZdrOrigins.CATALOG[id] === "direct"))
  test(`no request Vector builds for ${id} is refused by the last check`, async () => {
    const refused: string[] = []
    const checked = { count: 0 }
    for (const model of Object.values(Provider.fromModelCatalogProvider(provider).models)) {
      // A free model, a router and a model that searches the web by design are refused before any request.
      const subject = { providerID: id, modelID: model.api.id }
      if (!model.capabilities.output.text || ReviewRoutes.modelRefusal(subject, { privacy: "zdr", attested: [] }))
        continue
      const label = { current: "" }
      const fetch: typeof globalThis.fetch = Object.assign(
        async (url: RequestInfo | URL, init?: RequestInit) => {
          checked.count++
          const sent = ReviewRoutes.sendBody({
            kind,
            npm: model.api.npm,
            url: String(url),
            body: init?.body,
            request: false,
            modelID: model.api.id,
            attestations: [{ id, operator: "Operator", ...(ACCOUNTS.includes(id) ? { project: "acme" } : {}) }],
            web: false,
          })
          if ("refusal" in sent) refused.push(`${model.id} ${label.current}: ${sent.refusal satisfies RouteRefusal}`)
          return Response.json({ error: { message: "Nothing is sent." } }, { status: 400 })
        },
        { preconnect: () => {} },
      )
      const url = model.api.url.replaceAll(/\$\{[A-Z_]+\}/g, "acme")
      const kind =
        id === "openrouter" ? "openrouter-attested" : url.includes("//127.0.0.1") ? "loopback" : "attested-provider"
      for (const language of SDKS[model.api.npm]({ provider: id, url, model: model.api.id, fetch })) {
        for (const options of settings(model)) {
          label.current = JSON.stringify(options)
          await streamText({
            model: language,
            messages: ProviderTransform.message(messages, model, options),
            tools: model.capabilities.toolcall ? tools : undefined,
            temperature: model.capabilities.temperature ? ProviderTransform.temperature(model) : undefined,
            topP: ProviderTransform.topP(model),
            topK: ProviderTransform.topK(model),
            maxOutputTokens: ProviderTransform.maxOutputTokens(model),
            providerOptions: ProviderTransform.providerOptions(model, options),
            maxRetries: 0,
            onError: () => {},
          }).consumeStream({ onError: () => {} })
        }
        // An agent written for the owner asks for an object (agent/agent.ts), and a plain answer has no tools.
        label.current = "object"
        await generateObject({
          model: language,
          messages: [{ role: "user", content: "Write an agent." }],
          schema: jsonSchema({ type: "object", properties: { id: { type: "string" } }, required: ["id"] }),
          temperature: 0.3,
          maxRetries: 0,
        }).catch(() => undefined)
        label.current = "text"
        await generateText({ model: language, prompt: "Hi", maxRetries: 0 }).catch(() => undefined)
      }
    }
    expect(refused).toEqual([])
    expect(checked.count).toBeGreaterThan(0)
  }, 60_000)
