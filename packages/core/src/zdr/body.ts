export * as ZdrBody from "./body"

import type { RouteRefusal } from "../review/privacy"

// Zero data retention's request checks for the SDKs review/privacy.ts has no format of its own for: what a request may
// look like before the transport sends it to a provider the owner has an agreement with. Pure and browser-safe.
//
// Each format is an allowlist taken from the requests the pinned SDKs send for the calls Vector makes (the fixtures in
// test/zdr/fixtures, captured from each SDK by a model server on 127.0.0.1): the endpoint at the end of the path, and
// every top-level key. Anything else, an SDK upgrade's new field included, is "unchecked-request", so a request no one
// has looked at is refused rather than sent. Then every tool must be a function Vector runs itself ("server-tool"
// otherwise), and nothing may point at a file the provider stores or fetches ("server-tool"). xAI keeps Responses
// unless told not to, so check() sends them with `store: false`; privacy.ts's directOpenAiRetention does so for OpenAI's.
//
// OpenAI's own SDK, Azure's and Amazon Bedrock's OpenAI-style (Mantle) one send Responses or Chat Completions, so their
// format follows the path (formatOf). fieldRefusal is the same allowlist, of the endpoint and the top-level keys, for the
// Anthropic and Google requests whose tools, files and caches privacy.ts checks.
//
// accountRefusal pins a Google Vertex or Azure agreement to the project it names, on the wire; pluginRefusal refuses
// models and SDKs that search the web by design; anthropicWebRefusal refuses Anthropic's web search and web fetch
// while the owner has not let the agent use the web. privacy.ts's zdrFeatureRefusal and zdrPathRefusal call this
// module for these formats only, so the routes they already check decide as before.

export const FORMATS = [
  "openai-compatible",
  "openai-responses",
  "openai-chat",
  "bedrock-converse",
  "mistral",
  "cohere",
  "groq",
  "xai-responses",
] as const
export type Format = (typeof FORMATS)[number]

// The SDKs whose requests each format describes: Cerebras, Together and DeepInfra send OpenAI-compatible Chat
// Completions; Amazon Bedrock's own SDK sends Converse (its /anthropic SDK sends Messages requests, its /mantle one
// OpenAI's formats); xAI's is sent through its Responses API (provider.ts's xai loader).
const SDK_FORMATS: Readonly<Record<string, Format>> = {
  "@ai-sdk/openai-compatible": "openai-compatible",
  "@ai-sdk/cerebras": "openai-compatible",
  "@ai-sdk/togetherai": "openai-compatible",
  "@ai-sdk/deepinfra": "openai-compatible",
  "@ai-sdk/amazon-bedrock": "bedrock-converse",
  "@ai-sdk/mistral": "mistral",
  "@ai-sdk/cohere": "cohere",
  "@ai-sdk/groq": "groq",
  "@ai-sdk/xai": "xai-responses",
}
// The SDKs that send OpenAI's own formats: Responses, or Chat Completions where provider.ts picks it (Azure's
// `useCompletionUrls`, and Bedrock's safeguard models).
const OPENAI_SDKS = ["@ai-sdk/openai", "@ai-sdk/azure", "@ai-sdk/amazon-bedrock/mantle"]

export function isFormat(value: unknown): value is Format {
  return (FORMATS as readonly unknown[]).includes(value)
}

/**
 * The format an SDK's request to `path` (its URL or path) is checked as, or undefined for an SDK with none here. An
 * OpenAI SDK's is Chat Completions at that endpoint and Responses at any other, whose own endpoint pathRefusal needs.
 */
export function formatOf(npm: string | undefined, path?: string): Format | undefined {
  if (npm === undefined) return undefined
  if (OPENAI_SDKS.includes(npm))
    return path?.split(/[?#]/)[0].endsWith("/chat/completions") ? "openai-chat" : "openai-responses"
  return Object.hasOwn(SDK_FORMATS, npm) ? SDK_FORMATS[npm] : undefined
}

/**
 * Why a request in one of these formats may not be sent, or the body to send instead. The path comes first
 * (pathRefusal), then the body (bodyRefusal). Allowed, an xAI Responses request is sent with `store: false`
 * (`replacement`); any other is sent as it is. It never changes its input.
 */
export function check(request: {
  readonly format: Format
  readonly path: unknown
  readonly body: unknown
  readonly modelID?: string
}): { refusal?: RouteRefusal; replacement?: Record<string, unknown> } {
  const refusal =
    pathRefusal(request.format, request.path) ?? bodyRefusal(request.format, request.body, request.modelID)
  if (refusal) return { refusal }
  if (request.format !== "xai-responses") return {}
  return { replacement: { ...record(request.body), store: false } }
}

/**
 * Why a request in this format may not go to this path: "unchecked-request" unless it ends with the format's endpoint
 * after any base path, and "unreadable-body" for a path that is not text. `path` is the request's URL or path. Every
 * segment must be plain (letters, digits, `.`, `_`, `~`, `-`, `:`, the `@` before a Claude model's version on Vertex, and
 * the `%3A` Bedrock writes for a colon in a model ID), so another percent-encoding (`%2F` included), a backslash, an
 * empty, `.` or `..` segment, and a query or fragment are refused, and the endpoint is matched in its own case. The one
 * query allowed is Azure's `api-version`, on OpenAI's formats. Batch and stored-file paths are zdrPathRefusal's.
 */
export function pathRefusal(format: Format, path: unknown): RouteRefusal | undefined {
  if (typeof path !== "string") return "unreadable-body"
  const segments = segmentsOf(OPENAI_FORMATS.includes(format) ? path.replace(API_VERSION, "") : path, false)
  return segments && RULES[format].endpoint(segments) ? undefined : "unchecked-request"
}

/**
 * Why a body in this format may not be sent, or undefined when it may. In order:
 * - a body that is not an object is "unreadable-body";
 * - a Batch API body (a `requests` list or a `callback_url`) is "batch";
 * - `plugins`, `web_search_options` and xAI's `search_parameters`, which send the query to a search service, are
 *   "plugins", as is a model that searches the web by design (pluginRefusal);
 * - `previous_response_id` and `conversation`, which refer to what the provider stored, are "provider-options";
 * - any other top-level key the format's SDK does not send for Vector's calls is "unchecked-request", and so is a
 *   Bedrock `additionalModelRequestFields` key or a Responses `include` value outside the reviewed ones, or an option
 *   an SDK copies into the body in another shape than Vector's (COPIED);
 * - a `model` other than `modelID`, when the caller names the one it decided on, is "fallback-models";
 * - a tool other than a function, or a tool choice that names anything but a function, is "server-tool" (OpenAI
 *   Responses' custom tool is a function that takes text, which Vector runs itself);
 * - a reference to a file the provider stores or fetches (`file_id`, `file_url`, Bedrock's `s3Location`) or to an item
 *   it stored (`item_reference`) anywhere in the conversation is "server-tool".
 */
export function bodyRefusal(format: Format, body: unknown, modelID?: string): RouteRefusal | undefined {
  const fields = record(body)
  if (!fields) return "unreadable-body"
  if (Array.isArray(fields.requests) || Object.hasOwn(fields, "callback_url")) return "batch"
  if (PLUGIN_KEYS.some((key) => Object.hasOwn(fields, key))) return "plugins"
  if (pluginRefusal({ modelID }) ?? pluginRefusal({ modelID: fields.model })) return "plugins"
  if (STORED_KEYS.some((key) => Object.hasOwn(fields, key))) return "provider-options"
  const rules = RULES[format]
  if (Object.keys(fields).some((key) => !rules.keys.includes(key))) return "unchecked-request"
  const nested = rules.nested?.(fields)
  if (nested) return nested
  if (modelID !== undefined && Object.hasOwn(fields, "model") && fields.model !== modelID) return "fallback-models"
  const tools = rules.tools(fields)
  if (!tools) return "unreadable-body"
  if (!tools.every(rules.tool) || !rules.choice(fields)) return "server-tool"
  const found = rules.content.map((key) => stored(fields[key], rules.skip ?? [], 0))
  if (found.some((value) => value === undefined)) return "unreadable-body"
  return found.some((value) => value === true) ? "server-tool" : undefined
}

/**
 * Why an Anthropic Messages or a Google request may not be sent to a provider the owner has an agreement with:
 * "unchecked-request" for a top-level key outside the ones Vector sends or has reviewed, and for a Google path that asks
 * for anything but one answer (`:generateContent` or `:streamGenerateContent`); "unreadable-body" for a body that is not
 * an object or a path that is not text. privacy.ts's zdrFeatureRefusal, which comes first, names the features it knows
 * (the MCP connector, containers, stored caches, files) and checks an Anthropic request's path.
 */
export function fieldRefusal(format: "anthropic" | "google", path: unknown, body: unknown): RouteRefusal | undefined {
  const fields = record(body)
  if (!fields || typeof path !== "string") return "unreadable-body"
  if (format === "google" && !GOOGLE_ANSWER.test(path.split(/[?#]/)[0])) return "unchecked-request"
  return Object.keys(fields).every((key) => OWN_KEYS[format].includes(key)) ? undefined : "unchecked-request"
}

/**
 * "plugins" for an SDK or a model that searches the web by design, which no agreement covers: Perplexity's SDK and its
 * Sonar models by any route, and Groq's Compound systems (`groq/compound`, `compound-beta`, `compound-beta-mini`),
 * which run web search and code on Groq's side. Undefined otherwise, and for a model ID that is not text.
 */
export function pluginRefusal(input: { readonly npm?: string; readonly modelID?: unknown }): RouteRefusal | undefined {
  if (input.npm === "@ai-sdk/perplexity") return "plugins"
  const id = typeof input.modelID === "string" ? input.modelID.trim().toLowerCase() : ""
  return SEARCH_MODELS.some((pattern) => pattern.test(id)) ? "plugins" : undefined
}

/**
 * "web-access-off" for an Anthropic request that calls the web search or web fetch server tool (`web_search_20250305`,
 * `web_fetch_20250910` and any later version) while `web` is false, since the provider then searches or fetches the
 * web for the agent. Undefined while `web` is true, and for a request without them; "unreadable-body" for a body or
 * tool list that is not one.
 */
export function anthropicWebRefusal(body: unknown, web: boolean): RouteRefusal | undefined {
  if (web) return undefined
  const fields = record(body)
  if (!fields) return "unreadable-body"
  const tools = fields.tools ?? []
  if (!Array.isArray(tools)) return "unreadable-body"
  return tools.some((tool) => WEB_TOOL.test(String(record(tool)?.type))) ? "web-access-off" : undefined
}

/**
 * Whether a request goes to the account a Google Vertex or Azure agreement covers, which the owner names as its
 * `project`. The request is pinned when its SDK, the agreement's provider ID or its host is Vertex's or Azure's:
 * - Vertex: the path, decoded, must name `/projects/{project}/` once, and nothing may hide another (a query is
 *   allowed; a percent-encoded slash, a backslash, an empty, `.` or `..` segment is not);
 * - Azure: the host must be the project's own, the resource name followed by an Azure endpoint's domain
 *   (`{project}.openai.azure.com`, `.cognitiveservices.azure.com`, `.services.ai.azure.com` or
 *   `.{region}.models.ai.azure.com`), so neither a gateway nor another resource's host can carry the name.
 * Both compare in any case, as Google project IDs and host names are lowercase. A pinned request whose agreement names
 * no project (or that has no agreement object, as a text entry does not) is "account-unpinned"; one that goes to
 * another project is "account-mismatch"; one whose URL hides where it goes is "unchecked-request". Undefined when
 * nothing pins it, and when it goes to the project.
 */
export function accountRefusal(
  url: unknown,
  attestation: { readonly id: string; readonly project?: string } | undefined,
  npm?: string,
): RouteRefusal | undefined {
  if (typeof url !== "string") return "unreadable-body"
  const parsed = URL.canParse(url) ? new URL(url) : undefined
  const host = parsed?.hostname.toLowerCase().replace(/\.$/, "") ?? ""
  const accounts = [
    npm !== undefined && Object.hasOwn(ACCOUNT_SDKS, npm) ? ACCOUNT_SDKS[npm] : undefined,
    attestation && Object.hasOwn(ACCOUNT_PROVIDERS, attestation.id.toLowerCase())
      ? ACCOUNT_PROVIDERS[attestation.id.toLowerCase()]
      : undefined,
    VERTEX_HOST.test(host) ? "vertex" : undefined,
    host.endsWith(".azure.com") ? "azure" : undefined,
  ].flatMap((account) => account ?? [])
  if (!accounts.length) return undefined
  const project = attestation?.project?.trim().toLowerCase()
  if (!project) return "account-unpinned"
  if (!parsed || parsed.username || parsed.password) return "unchecked-request"
  if (accounts.includes("azure") && AZURE_HOST.exec(host)?.[1] !== project) return "account-mismatch"
  if (!accounts.includes("vertex")) return undefined
  const segments = segmentsOf(url, true)
  if (!segments) return "unchecked-request"
  const named = segments.flatMap((segment, index) => (segment === "projects" ? [index] : []))
  return named.length === 1 && named[0] + 2 < segments.length && segments[named[0] + 1].toLowerCase() === project
    ? undefined
    : "account-mismatch"
}

/**
 * The agreement a `zdrAttested` entry makes for a request to `url` when the entry is that request's own Azure resource
 * host (`myres.openai.azure.com`, with or without a port): the host is the resource, as an agreement's `project` names
 * it, for accountRefusal. Undefined for a request to any other host, and for any other entry, a Google Vertex host
 * included, since a Vertex host names no project.
 */
export function hostAgreement(
  url: unknown,
  entry: string,
): { readonly id: string; readonly project: string } | undefined {
  if (typeof url !== "string" || !URL.canParse(url)) return undefined
  const host = new URL(url).hostname.toLowerCase().replace(/\.$/, "")
  const resource = AZURE_HOST.exec(host)?.[1]
  return resource && entry.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "") === host
    ? { id: "azure", project: resource }
    : undefined
}

type Rules = {
  // The endpoint the path must end with, as decoded segments.
  readonly endpoint: (segments: readonly string[]) => boolean
  // Every top-level key the SDK sends for Vector's calls.
  readonly keys: readonly string[]
  // The tools a body declares, or undefined when they are not a list of objects.
  readonly tools: (fields: Record<string, unknown>) => Record<string, unknown>[] | undefined
  readonly tool: (tool: Record<string, unknown>) => boolean
  readonly choice: (fields: Record<string, unknown>) => boolean
  // The keys that hold the conversation, searched for stored references, and keys inside it that hold the caller's own
  // data (a tool's input or a JSON tool result), which are not searched.
  readonly content: readonly string[]
  readonly skip?: readonly string[]
  // A further check of keys whose values are free-form objects or lists.
  readonly nested?: (fields: Record<string, unknown>) => RouteRefusal | undefined
}

// Options Vector sets (transform.ts) that an SDK does not know and copies into the body under the option's own name, with
// the one shape Vector gives each. None asks the provider to keep anything: a cache key, an effort, a length or a
// service level, as text; `store`, only to turn it off; and the `thinking` switch of MiniMax's and Z.ai's models.
const text = (value: unknown) => typeof value === "string"
const COPIED = {
  promptCacheKey: text,
  reasoningEffort: text,
  textVerbosity: text,
  serviceTier: text,
  store: (value: unknown) => value === false,
  thinking: (value: unknown) => {
    const fields = record(value)
    return (
      fields !== undefined &&
      ["enabled", "disabled", "adaptive"].includes(String(fields.type)) &&
      Object.keys(fields).every((key) => key === "type" || key === "clear_thinking") &&
      (fields.clear_thinking === undefined || typeof fields.clear_thinking === "boolean")
    )
  },
}
const COMPATIBLE_COPIED = ["promptCacheKey", "serviceTier", "store", "thinking"] as const
const BEDROCK_COPIED = ["promptCacheKey", "reasoningEffort", "textVerbosity"] as const

function copiedRefusal(fields: Record<string, unknown>, keys: readonly (keyof typeof COPIED)[]) {
  return keys.some((key) => fields[key] !== undefined && !COPIED[key](fields[key])) ? "unchecked-request" : undefined
}

// The prompt cache settings of OpenAI's own formats, which directOpenAiRetention (privacy.ts) decides on.
const CACHE_KEYS = ["prompt_cache_key", "prompt_cache_retention", "prompt_cache_options"]
// OpenAI-style Chat Completions keys every SDK below shares.
const CHAT_KEYS = ["model", "messages", "max_tokens", "temperature", "top_p", "response_format", "tools", "tool_choice"]
const CHAT = {
  tools: (fields: Record<string, unknown>) => list(fields.tools),
  tool: (tool: Record<string, unknown>) =>
    tool.type === "function" &&
    Object.keys(tool).every((key) => key === "type" || key === "function") &&
    record(tool.function) !== undefined,
  choice: (fields: Record<string, unknown>) => plainChoice(fields.tool_choice),
  content: ["messages"],
}

// A Responses request's tools, conversation and `include`, which OpenAI and xAI share.
const RESPONSES = {
  endpoint: endsWith("responses"),
  tools: (fields: Record<string, unknown>) => list(fields.tools),
  tool: (tool: Record<string, unknown>) =>
    tool.type === "function" && Object.keys(tool).every((key) => RESPONSES_FUNCTION_KEYS.includes(key)),
  choice: (fields: Record<string, unknown>) => plainChoice(fields.tool_choice),
  content: ["input"],
  nested: (fields: Record<string, unknown>): RouteRefusal | undefined => {
    if (fields.include === undefined) return undefined
    if (!Array.isArray(fields.include)) return "unreadable-body"
    return fields.include.every((item) => RESPONSES_INCLUDE.includes(item)) ? undefined : "unchecked-request"
  },
}

const RULES: Readonly<Record<Format, Rules>> = {
  // @ai-sdk/openai-compatible 2.0.41's chat model, which Cerebras, Together and DeepInfra share, and which sends
  // `stream_options` when provider.ts sets includeUsage. Its endpoint follows any base path (`/v1`, `/v1/openai`). It
  // copies an option it does not know into the body (COPIED).
  "openai-compatible": {
    ...CHAT,
    endpoint: endsWith("chat", "completions"),
    keys: [
      ...CHAT_KEYS,
      "user",
      "frequency_penalty",
      "presence_penalty",
      "stop",
      "seed",
      "reasoning_effort",
      "verbosity",
      "stream",
      "stream_options",
      ...COMPATIBLE_COPIED,
    ],
    nested: (fields) => copiedRefusal(fields, COMPATIBLE_COPIED),
  },
  // @ai-sdk/openai 3.0.53's Responses model, which @ai-sdk/azure and @ai-sdk/amazon-bedrock/mantle share. `store` and
  // the prompt cache keys are allowed because privacy.ts's directOpenAiRetention, which sees every allowed request
  // next, sends it unstored and with the shortest cache the model has. `truncation` is a private review's ("disabled").
  "openai-responses": {
    ...RESPONSES,
    keys: [
      "model",
      "input",
      "temperature",
      "top_p",
      "max_output_tokens",
      "text",
      "reasoning",
      "include",
      "truncation",
      "user",
      "service_tier",
      "parallel_tool_calls",
      ...CACHE_KEYS,
      "store",
      "tools",
      "tool_choice",
      "stream",
    ],
    // A custom tool takes text where a function takes JSON; both run here (session/llm/native-patch.ts's apply_patch).
    tool: (tool) =>
      RESPONSES.tool(tool) ||
      (tool.type === "custom" && Object.keys(tool).every((key) => RESPONSES_CUSTOM_KEYS.includes(key))),
  },
  // The same SDKs' chat model.
  "openai-chat": {
    ...CHAT,
    endpoint: endsWith("chat", "completions"),
    keys: [
      ...CHAT_KEYS,
      "max_completion_tokens",
      "user",
      "frequency_penalty",
      "presence_penalty",
      "stop",
      "seed",
      "reasoning_effort",
      "verbosity",
      "service_tier",
      "parallel_tool_calls",
      ...CACHE_KEYS,
      "store",
      "stream",
      "stream_options",
    ],
  },
  "bedrock-converse": {
    // `/model/{model ID}/converse` and `/converse-stream`, the model ID encoded as one segment.
    endpoint: (segments) =>
      segments.length >= 3 &&
      segments.at(-3) === "model" &&
      BEDROCK_MODEL.test(segments.at(-2) ?? "") &&
      ["converse", "converse-stream"].includes(segments.at(-1) ?? ""),
    keys: [
      "system",
      "messages",
      "inferenceConfig",
      "toolConfig",
      "additionalModelRequestFields",
      "additionalModelResponseFieldPaths",
      ...BEDROCK_COPIED,
    ],
    tools: (fields) => {
      if (fields.toolConfig === undefined) return []
      const config = record(fields.toolConfig)
      return config ? list(config.tools) : undefined
    },
    // A tool specification Vector runs, or a cache point between them; a system tool (such as web grounding) is not.
    tool: (tool) => {
      const keys = Object.keys(tool)
      return keys.length === 1 && ["toolSpec", "cachePoint"].includes(keys[0]) && record(tool[keys[0]]) !== undefined
    },
    choice: (fields) => {
      const config = record(fields.toolConfig)
      if (!config || config.toolChoice === undefined) return true
      const choice = record(config.toolChoice)
      const keys = choice ? Object.keys(choice) : []
      return keys.length === 1 && ["auto", "any", "tool"].includes(keys[0])
    },
    content: ["system", "messages"],
    skip: ["input", "json"],
    nested: (fields) => {
      const copied = copiedRefusal(fields, BEDROCK_COPIED)
      if (copied) return copied
      const config = fields.toolConfig === undefined ? {} : record(fields.toolConfig)
      if (!config) return "unreadable-body"
      if (Object.keys(config).some((key) => key !== "tools" && key !== "toolChoice")) return "unchecked-request"
      if (fields.additionalModelRequestFields === undefined) return undefined
      const extra = record(fields.additionalModelRequestFields)
      if (!extra) return "unreadable-body"
      const reasoning = extra.reasoning === undefined ? {} : record(extra.reasoning)
      if (!reasoning || Object.keys(reasoning).some((key) => key !== "effort")) return "unchecked-request"
      return Object.keys(extra).every((key) => BEDROCK_MODEL_FIELDS.includes(key)) ? undefined : "unchecked-request"
    },
  },
  // @ai-sdk/mistral 3.0.27, at Mistral's `/v1/chat/completions`.
  mistral: {
    ...CHAT,
    endpoint: endsWith("v1", "chat", "completions"),
    keys: [
      ...CHAT_KEYS,
      "safe_prompt",
      "random_seed",
      "reasoning_effort",
      "document_image_limit",
      "document_page_limit",
      "parallel_tool_calls",
      "stream",
    ],
  },
  // @ai-sdk/cohere 3.0.27, at Cohere's v2 chat endpoint; its documents are sent inline from file parts.
  cohere: {
    ...CHAT,
    endpoint: endsWith("v2", "chat"),
    keys: [
      "model",
      "messages",
      "max_tokens",
      "temperature",
      "p",
      "k",
      "seed",
      "stop_sequences",
      "frequency_penalty",
      "presence_penalty",
      "response_format",
      "tools",
      "tool_choice",
      "documents",
      "thinking",
      "stream",
    ],
    content: ["messages", "documents"],
  },
  // @ai-sdk/groq 3.0.31, at Groq's `/openai/v1/chat/completions`; its browser search tool is not a function.
  groq: {
    ...CHAT,
    endpoint: endsWith("openai", "v1", "chat", "completions"),
    keys: [
      ...CHAT_KEYS,
      "user",
      "parallel_tool_calls",
      "frequency_penalty",
      "presence_penalty",
      "stop",
      "seed",
      "reasoning_format",
      "reasoning_effort",
      "service_tier",
      "stream",
    ],
  },
  // @ai-sdk/xai 3.0.82's Responses model, at xAI's `/v1/responses`. `store` is allowed only because check() sends
  // every allowed request with it false.
  "xai-responses": {
    ...RESPONSES,
    endpoint: endsWith("v1", "responses"),
    keys: [
      "model",
      "input",
      "logprobs",
      "top_logprobs",
      "max_output_tokens",
      "temperature",
      "top_p",
      "seed",
      "text",
      "reasoning",
      "store",
      "include",
      "tools",
      "tool_choice",
      "stream",
    ],
  },
}

// The top-level keys of the two formats privacy.ts checks the features of, from the pinned SDKs' requests for Vector's
// calls, with the sampling, service and region settings an owner may set:
// - @ai-sdk/anthropic 3.0.82's Messages. `context_management` clears old computer screenshots (computer/generic.ts),
//   `speed` is a Fast model's, and Vertex and Bedrock put the API's version, and Bedrock its betas, in the body.
//   `fallbacks`, which answers from another model, is not here.
// - @ai-sdk/google 3.0.73's generateContent, which Vertex shares. `labels` split a bill.
const OWN_KEYS: Readonly<Record<"anthropic" | "google", readonly string[]>> = {
  anthropic: [
    "model",
    "system",
    "messages",
    "max_tokens",
    "temperature",
    "top_k",
    "top_p",
    "stop_sequences",
    "thinking",
    "output_config",
    "speed",
    "inference_geo",
    "cache_control",
    "context_management",
    "tools",
    "tool_choice",
    "stream",
    "anthropic_version",
    "anthropic_beta",
  ],
  google: [
    "contents",
    "systemInstruction",
    "generationConfig",
    "safetySettings",
    "tools",
    "toolConfig",
    "labels",
    "serviceTier",
  ],
}
const GOOGLE_ANSWER = /\/[^/:]+:(?:generateContent|streamGenerateContent)$/

// Keys that send the query to a search service, and keys that refer to what the provider stored.
const PLUGIN_KEYS = ["plugins", "web_search_options", "search_parameters"]
const STORED_KEYS = ["previous_response_id", "conversation"]
// Keys and item types that refer to a file or item the provider stores, or a file it fetches itself.
const STORED_REFERENCES = ["file_id", "file_url", "s3Location"]
const STORED_ITEMS: readonly unknown[] = ["item_reference"]
// The fields Bedrock passes to the model that come from the engine's reasoning options: Claude's thinking and effort,
// an OpenAI model's reasoning effort (gpt-oss reads it flat, GPT-5 and GPT-6 in `reasoning`), and Nova's reasoning
// configuration.
const BEDROCK_MODEL_FIELDS = ["thinking", "output_config", "reasoning_effort", "reasoning", "reasoningConfig"]
// A Bedrock model ID or inference profile ID; an ARN, whose slashes the SDK encodes, is not one.
const BEDROCK_MODEL = /^[A-Za-z0-9._:-]+$/
const RESPONSES_FUNCTION_KEYS = ["type", "name", "description", "parameters", "strict"]
const RESPONSES_CUSTOM_KEYS = ["type", "name", "description", "format"]
const RESPONSES_INCLUDE: readonly unknown[] = ["reasoning.encrypted_content"]
const OPENAI_FORMATS: readonly Format[] = ["openai-responses", "openai-chat"]
const API_VERSION = /\?api-version=[A-Za-z0-9._-]+$/
// Tool choices that pick no particular tool, in each SDK's spelling (Mistral's `any`, Cohere's capitals).
const PLAIN_CHOICES: readonly unknown[] = ["auto", "none", "required", "any", "NONE", "REQUIRED"]
const WEB_TOOL = /^web_(?:search|fetch)_\d{8}$/
const SEARCH_MODELS = [/(?:^|\/)compound(?:[-_.:]|$)/, /(?:^|\/)sonar(?:[-_.:]|$)/, /(?:^|\/)perplexity\//]
const SEGMENT = /^(?:[A-Za-z0-9._~:@-]|%3A)+$/
const VERTEX_HOST = /(?:^|[.-])aiplatform\.(?:[a-z0-9-]+\.)*googleapis\.com$/
const AZURE_HOST = /^([a-z0-9-]+)\.(?:openai|cognitiveservices|services\.ai|[a-z0-9-]+\.models\.ai)\.azure\.com$/
const ACCOUNT_SDKS: Readonly<Record<string, "vertex" | "azure">> = {
  "@ai-sdk/google-vertex": "vertex",
  "@ai-sdk/google-vertex/anthropic": "vertex",
  "@ai-sdk/azure": "azure",
}
const ACCOUNT_PROVIDERS: Readonly<Record<string, "vertex" | "azure">> = {
  "google-vertex": "vertex",
  "google-vertex-anthropic": "vertex",
  azure: "azure",
  "azure-cognitive-services": "azure",
}
// No request nests its conversation deeper than this; one that does is unreadable rather than walked.
const MAX_NESTING = 32

// A path whose last segments are these, exactly.
function endsWith(...endpoint: string[]) {
  return (segments: readonly string[]) =>
    segments.length >= endpoint.length && endpoint.every((part, index) => segments.at(index - endpoint.length) === part)
}

// A tool choice that picks no particular tool, or picks a function by name.
function plainChoice(value: unknown) {
  if (value === undefined || value === null) return true
  if (typeof value === "string") return PLAIN_CHOICES.includes(value)
  return record(value)?.type === "function"
}

/**
 * The decoded segments of a URL's or path's path, or undefined when it may hide where it goes: a URL that is not http
 * or https or names a user, a backslash, white space or a control character anywhere, a segment that is empty, `.` or
 * `..`, or that holds anything but SEGMENT's characters, and a query or fragment unless `query` allows one.
 */
function segmentsOf(url: string, query: boolean): string[] | undefined {
  if (/[\\\s\u0000-\u001f\u007f]/.test(url)) return undefined
  const absolute = /^[a-z][a-z0-9+.-]*:/i.test(url)
  if (absolute) {
    if (!URL.canParse(url)) return undefined
    const parsed = new URL(url)
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) return undefined
  }
  const rest = absolute ? url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, "") : url
  const end = rest.search(/[?#]/)
  if (end !== -1 && !query) return undefined
  const path = end === -1 ? rest : rest.slice(0, end)
  if (!path.startsWith("/")) return undefined
  const segments = path.slice(1).split("/")
  if (!segments.every((segment) => SEGMENT.test(segment))) return undefined
  const decoded = segments.map((segment) => segment.replaceAll("%3A", ":"))
  return decoded.some((segment) => segment === "." || segment === "..") ? undefined : decoded
}

// Whether a conversation refers to a file or item the provider stores or fetches, or undefined when it nests deeper
// than any request does. The caller's own data under `skip` is not searched.
function stored(value: unknown, skip: readonly string[], depth: number): boolean | undefined {
  if (depth > MAX_NESTING) return undefined
  const items = Array.isArray(value)
    ? value
    : Object.entries(record(value) ?? {}).flatMap(([key, item]) => (skip.includes(key) ? [] : [item]))
  const fields = record(value)
  if (fields && (STORED_REFERENCES.some((key) => Object.hasOwn(fields, key)) || STORED_ITEMS.includes(fields.type)))
    return true
  const found = items.map((item) => (typeof item === "object" && item !== null ? stored(item, skip, depth + 1) : false))
  if (found.some((item) => item === undefined)) return undefined
  return found.some((item) => item === true)
}

// A list of objects, none when unset, or undefined when it is anything else.
function list(value: unknown): Record<string, unknown>[] | undefined {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) return undefined
  const items = value.map(record).filter((item) => item !== undefined)
  return items.length === value.length ? items : undefined
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}
