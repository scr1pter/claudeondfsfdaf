import type { ModelMessage, ProviderMetadata, ToolResultPart } from "ai"
import { mergeDeep, unique } from "remeda"
import type { JSONSchema7 } from "@ai-sdk/provider"
import type * as Provider from "./provider"
import { ClaudeVersion } from "@vectordevai/core/claude-version"
import type { ModelCatalog } from "@vectordevai/core/model-catalog"
import { ModelSampling } from "@vectordevai/core/model-sampling"
import type { TaskSize } from "@vectordevai/core/task-size"
import { JsonSchemaCheck } from "@vectordevai/core/json-schema-check"
import { Option, Schema } from "effect"
import type { RuntimeFlags } from "@/effect/runtime-flags"
import { iife } from "@/util/iife"
import { isRecord } from "@/util/record"
import { createHash } from "node:crypto"

const decodeJson = Schema.decodeUnknownOption(Schema.UnknownFromJsonString)

// Internal request metadata only. The provider fetch removes this before any transport runs.
export const PROMPT_CACHE_PREFIX_HEADER = "x-vector-prompt-cache-prefix"

export function promptCachePrefix(text: string) {
  return `${text.length}:${createHash("sha256").update(text).digest("hex")}`
}

export function promptCacheBreakpointsEnabled(input: {
  setting: unknown
  providerID: string
  npm: string
  modelID: string
  apiKey: boolean
  url: unknown
}) {
  if (
    (input.setting !== undefined && input.setting !== true) ||
    !input.apiKey ||
    input.providerID !== "openai" ||
    input.npm !== "@ai-sdk/openai" ||
    input.modelID !== "gpt-6.1-sol"
  )
    return false
  if (input.url !== undefined && typeof input.url !== "string") return false
  const url = URL.parse(input.url ?? "https://api.openai.com/v1")
  if (!url || url.username || url.password) return false
  const official =
    url.protocol === "https:" &&
    url.hostname === "api.openai.com" &&
    !url.port &&
    ["/v1", "/v1/", "/v1/responses"].includes(url.pathname)
  const loopback = url.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(url.hostname)
  if (input.setting === true) return official || loopback
  return official && !url.search && !url.hash
}

// Compatibility with the pinned SDK, which cannot express Responses text-block breakpoints.
// An exact prefix marker from request preparation prevents inferring a boundary from arbitrary text.
export function promptCacheBreakpointBody(input: {
  enabled: boolean
  url: string
  marker: string | null
  body: unknown
}) {
  if (!input.enabled || !input.marker || typeof input.body !== "string") return undefined
  const url = URL.parse(input.url)
  if (
    !url ||
    url.username ||
    url.password ||
    !url.pathname.endsWith("/responses") ||
    !(
      (url.protocol === "https:" && url.hostname === "api.openai.com" && !url.port) ||
      (url.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(url.hostname))
    )
  )
    return undefined
  const marker = /^([1-9]\d{0,6}):([a-f0-9]{64})$/.exec(input.marker)
  const decoded = decodeJson(input.body)
  if (!marker || Option.isNone(decoded) || !isRecord(decoded.value)) return undefined
  const body = decoded.value
  if (
    body.model !== "gpt-6.1-sol" ||
    body.prompt_cache_options !== undefined ||
    body.prompt_cache_retention !== undefined ||
    !Array.isArray(body.input) ||
    body.input.some(
      (item) =>
        isRecord(item) &&
        (item.prompt_cache_breakpoint !== undefined ||
          (Array.isArray(item.content) &&
            item.content.some((part) => isRecord(part) && part.prompt_cache_breakpoint !== undefined))),
    ) ||
    !isRecord(body.input[0])
  )
    return undefined
  const first = body.input[0]
  if (first.role !== "developer" && first.role !== "system") return undefined
  const parts = typeof first.content === "string" ? [{ type: "input_text", text: first.content }] : first.content
  if (
    !Array.isArray(parts) ||
    parts.length === 0 ||
    !parts.every(
      (part): part is Record<string, unknown> & { type: "input_text"; text: string } =>
        isRecord(part) &&
        part.type === "input_text" &&
        typeof part.text === "string" &&
        part.prompt_cache_breakpoint === undefined,
    )
  )
    return undefined
  const length = Number(marker[1])
  const text = parts.map((part) => part.text).join("")
  if (length > text.length || promptCachePrefix(text.slice(0, length)) !== input.marker) return undefined
  const ends = parts.map((part, index) => parts.slice(0, index + 1).reduce((sum, item) => sum + item.text.length, 0))
  const boundary = ends.findIndex((end) => end >= length)
  const part = parts[boundary]
  if (!part) return undefined
  const offset = length - (ends[boundary - 1] ?? 0)
  const content = parts.flatMap((item, index) =>
    index !== boundary
      ? [item]
      : [
          { ...item, text: item.text.slice(0, offset), prompt_cache_breakpoint: { mode: "explicit", ttl: "30m" } },
          ...(offset < item.text.length ? [{ ...item, text: item.text.slice(offset) }] : []),
        ],
  )
  return JSON.stringify({
    ...body,
    prompt_cache_options: { mode: "implicit", ttl: "30m" },
    input: [{ ...first, content }, ...body.input.slice(1)],
  })
}

type Modality = NonNullable<ModelCatalog.Model["modalities"]>["input"][number]

function mimeToModality(mime: string): Modality | undefined {
  if (mime.startsWith("image/")) return "image"
  if (mime.startsWith("audio/")) return "audio"
  if (mime.startsWith("video/")) return "video"
  if (mime === "application/pdf") return "pdf"
  return undefined
}

export const OUTPUT_TOKEN_MAX = 32_000

// OpenAI Responses `include` value that returns the encrypted reasoning state
// needed for stateless multi-turn reasoning (store: false). Hoisted so every
// branch that requests it stays in lockstep.
const INCLUDE_ENCRYPTED_REASONING = ["reasoning.encrypted_content"] as const

// GPT-5 and every later generation (gpt-6-astra, gpt-6.1-sol) take the same reasoning defaults; matching the
// literal "gpt-5" left GPT-6 without a reasoning summary or the encrypted reasoning later turns build on. A two-digit
// run is a dotless version (Azure's gpt-35-turbo is 3.5, Venice's openai-gpt-54-pro is 5.4), so its first digit is
// the generation.
function gpt5OrNewer(id: string) {
  const digits = /gpt-(\d+)/.exec(id)?.[1]
  if (!digits) return false
  return Number(digits.length === 2 ? digits[0] : digits) >= 5
}

export function sanitizeSurrogates(content: string) {
  return content.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD")
}

// Maps npm package to the key the AI SDK expects for providerOptions
function sdkKey(npm: string): string | undefined {
  switch (npm) {
    case "@ai-sdk/github-copilot":
      return "copilot"
    case "@ai-sdk/azure":
      return "azure"
    case "@ai-sdk/openai":
      return "openai"
    case "@ai-sdk/amazon-bedrock/mantle":
      return "openai"
    case "@ai-sdk/amazon-bedrock":
      return "bedrock"
    case "@ai-sdk/anthropic":
    case "@ai-sdk/google-vertex/anthropic":
      return "anthropic"
    case "@ai-sdk/google-vertex":
      return "vertex"
    case "@ai-sdk/google":
      return "google"
    case "@ai-sdk/gateway":
      return "gateway"
    case "@openrouter/ai-sdk-provider":
      return "openrouter"
    case "merge-gateway-ai-sdk-provider":
      return "mergeGateway"
    case "ai-gateway-provider":
      // ai-gateway-provider/unified wraps createOpenAICompatible({ name: "Unified" }),
      // and @ai-sdk/openai-compatible parses compatibleOptions from one of
      // "openai-compatible" / "openaiCompatible" / "Unified" / "unified". The
      // "openai-compatible" key emits a deprecation warning at runtime, so we
      // pick the camelCase form the SDK now treats as canonical.
      return "openaiCompatible"
  }
  return undefined
}

// Where the SDKs of Anthropic's models read a thought's signature.
const SIGNED_THOUGHTS: Readonly<Record<string, string>> = {
  "@ai-sdk/anthropic": "anthropic",
  "@ai-sdk/google-vertex/anthropic": "anthropic",
  "@ai-sdk/amazon-bedrock": "bedrock",
}

/**
 * Whether the model takes a signed thought back only behind exactly what it was written behind: Opus, Sonnet and Haiku
 * from 5.5 on, Fable and Mythos from 5.1 on. Any other model that refuses one is handled when it does
 * (`ProviderError.refusesThoughts`).
 */
export function bindsThoughts(model: { api: { id: string } }) {
  const name = /(opus|sonnet|haiku|fable|mythos)-(\d{1,2})(?:[.-](\d{1,2}))?(?!\d)/i.exec(model.api.id)
  const inverted = /claude-(\d{1,2})(?:[.-](\d{1,2}))?-(opus|sonnet|haiku|fable|mythos)/i.exec(model.api.id)
  const family = name?.[1] ?? inverted?.[3]
  if (!family) return false
  const version = Number(name?.[2] ?? inverted?.[1]) * 100 + Number(name?.[3] ?? inverted?.[2] ?? 0)
  return version >= (/fable|mythos/i.test(family) ? 501 : 505)
}

// OpenRouter keeps the signed thoughts of a step on its calls too.
export function withoutThoughtDetails<T extends Record<string, unknown>>(metadata: T): T {
  const openrouter = without(metadata.openrouter, "reasoning_details")
  const copilot = without(metadata.copilot, "reasoningOpaque")
  if (openrouter === metadata.openrouter && copilot === metadata.copilot) return metadata
  return { ...metadata, ...(openrouter ? { openrouter } : {}), ...(copilot ? { copilot } : {}) }
}

function without(value: unknown, key: string) {
  if (!isRecord(value) || value[key] === undefined) return value
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== key))
}

/**
 * The messages with no signature on any thought. The SDKs of Anthropic, Bedrock and OpenRouter leave a thought without
 * one out, and the model reads the turn without it. `MessageV2.unsigned` does the same to the stored parts, and both
 * must come out alike: the next request has to begin with what this one sent.
 */
export function unsigned(msgs: ModelMessage[]): ModelMessage[] {
  return msgs.map((msg) => {
    // Copilot reads a call's result with the call's own metadata on it.
    if (msg.role === "tool")
      return {
        ...msg,
        content: msg.content.map((part) =>
          part.type === "tool-result" && part.providerOptions
            ? { ...part, providerOptions: withoutThoughtDetails(part.providerOptions) }
            : part,
        ),
      }
    if (msg.role !== "assistant" || typeof msg.content === "string") return msg
    const signed = msg.content.some((part) => part.type === "reasoning" && part.providerOptions?.anthropic?.signature)
    return {
      ...msg,
      content: msg.content.flatMap((part) => {
        // The blank text that keeps signed thoughts apart goes with them.
        if (signed && part.type === "text" && part.text === " ") return []
        if (!("providerOptions" in part) || !part.providerOptions) return [part]
        if (part.type === "reasoning") return [{ type: part.type, text: part.text }]
        return [{ ...part, providerOptions: withoutThoughtDetails(part.providerOptions) }]
      }),
    }
  })
}

// TODO: fix this stupid inefficient dogshit function
function normalizeMessages(
  msgs: ModelMessage[],
  model: Provider.Model,
  _options: Record<string, unknown>,
): ModelMessage[] {
  const sanitizeToolResultOutput = (content: ToolResultPart) => {
    if (content.output.type === "text" || content.output.type === "error-text") {
      content.output.value = sanitizeSurrogates(content.output.value)
    }
    if (content.output.type === "content") {
      content.output.value = content.output.value.map((item) => {
        if (item.type === "text") {
          item.text = sanitizeSurrogates(item.text)
        }
        return item
      })
    }
    return content
  }

  msgs = msgs.map((msg) => {
    switch (msg.role) {
      case "tool":
        if (!Array.isArray(msg.content)) return msg
        msg.content = msg.content.map((content) => {
          if (content.type === "tool-result") {
            return sanitizeToolResultOutput(content)
          }
          return content
        })
        return msg

      case "system":
        msg.content = sanitizeSurrogates(msg.content)
        return msg

      case "user":
        if (typeof msg.content === "string") {
          msg.content = sanitizeSurrogates(msg.content)
        } else {
          msg.content = msg.content.map((content) => {
            if (content.type === "text") {
              content.text = sanitizeSurrogates(content.text)
            }
            return content
          })
        }
        return msg

      case "assistant":
        if (typeof msg.content === "string") {
          msg.content = sanitizeSurrogates(msg.content)
        } else {
          msg.content = msg.content.map((content) => {
            if (content.type === "text" || content.type === "reasoning") {
              content.text = sanitizeSurrogates(content.text)
            }
            if (content.type === "tool-result") {
              return sanitizeToolResultOutput(content)
            }
            return content
          })
        }
        return msg
    }
  })

  // These APIs refuse a message with nothing in it, so empty texts and thoughts go, and with them a message left empty.
  // The SDK sends no thought back that has no signature, so a message of such thoughts alone would be empty too.
  const namespace = SIGNED_THOUGHTS[model.api.npm]
  if (namespace) {
    const signed = (part: { providerOptions?: ProviderMetadata }) =>
      part.providerOptions?.[namespace]?.signature != null || part.providerOptions?.[namespace]?.redactedData != null
    msgs = msgs
      .map((msg) => {
        if (typeof msg.content === "string") {
          if (msg.content === "") return undefined
          return msg
        }
        if (!Array.isArray(msg.content)) return msg
        const filtered = msg.content.filter((part) => {
          if (part.type === "text") {
            return part.text !== ""
          }
          if (part.type === "reasoning") {
            return part.text.trim().length > 0 || signed(part)
          }
          return true
        })
        if (filtered.every((part) => part.type === "reasoning" && !signed(part))) return undefined
        return { ...msg, content: filtered }
      })
      .filter((msg): msg is ModelMessage => msg !== undefined && msg.content !== "")
  }

  if (model.api.id.includes("claude")) {
    const scrub = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, "_")
    msgs = msgs.map((msg) => {
      if (msg.role === "assistant" && Array.isArray(msg.content)) {
        return {
          ...msg,
          content: msg.content.map((part) => {
            if (part.type === "tool-call" || part.type === "tool-result") {
              return { ...part, toolCallId: scrub(part.toolCallId) }
            }
            return part
          }),
        }
      }
      if (msg.role === "tool" && Array.isArray(msg.content)) {
        return {
          ...msg,
          content: msg.content.map((part) => {
            if (part.type === "tool-result") {
              return { ...part, toolCallId: scrub(part.toolCallId) }
            }
            return part
          }),
        }
      }
      return msg
    })
  }

  if (
    model.providerID === "mistral" ||
    model.api.id.toLowerCase().includes("mistral") ||
    model.api.id.toLowerCase().includes("devstral")
  ) {
    const scrub = (id: string) => {
      return id
        .replace(/[^a-zA-Z0-9]/g, "") // Remove non-alphanumeric characters
        .substring(0, 9) // Take first 9 characters
        .padEnd(9, "0") // Pad with zeros if less than 9 characters
    }
    const result: ModelMessage[] = []
    for (let i = 0; i < msgs.length; i++) {
      const msg = msgs[i]
      const nextMsg = msgs[i + 1]

      if (msg.role === "assistant" && Array.isArray(msg.content)) {
        msg.content = msg.content.map((part) => {
          if (part.type === "tool-call" || part.type === "tool-result") {
            return { ...part, toolCallId: scrub(part.toolCallId) }
          }
          return part
        })
      }
      if (msg.role === "tool" && Array.isArray(msg.content)) {
        msg.content = msg.content.map((part) => {
          if (part.type === "tool-result") {
            return { ...part, toolCallId: scrub(part.toolCallId) }
          }
          return part
        })
      }
      result.push(msg)

      // Fix message sequence: tool messages cannot be followed by user messages
      if (msg.role === "tool" && nextMsg?.role === "user") {
        result.push({
          role: "assistant",
          content: [
            {
              type: "text",
              text: "Done.",
            },
          ],
        })
      }
    }
    return result
  }

  // Deepseek requires all assistant messages to have reasoning on them
  if (model.api.id.toLowerCase().includes("deepseek")) {
    msgs = msgs.map((msg) => {
      if (msg.role !== "assistant") return msg
      if (Array.isArray(msg.content)) {
        if (msg.content.some((part) => part.type === "reasoning")) return msg
        return { ...msg, content: [...msg.content, { type: "reasoning", text: "" }] }
      }
      return {
        ...msg,
        content: [
          ...(msg.content ? [{ type: "text" as const, text: msg.content }] : []),
          { type: "reasoning" as const, text: "" },
        ],
      }
    })
  }

  if (
    typeof model.capabilities.interleaved === "object" &&
    model.capabilities.interleaved.field &&
    model.api.npm !== "@openrouter/ai-sdk-provider"
  ) {
    const field = model.capabilities.interleaved.field
    return msgs.map((msg) => {
      if (msg.role === "assistant" && Array.isArray(msg.content)) {
        const reasoningParts = msg.content.filter((part: any) => part.type === "reasoning")
        const reasoningText = reasoningParts.map((part: any) => part.text).join("")

        // Filter out reasoning parts from content
        const filteredContent = msg.content.filter((part: any) => part.type !== "reasoning")

        // Include reasoning_content | reasoning_details directly on the message for all assistant messages.
        // Always set the field even when empty — some providers (e.g. DeepSeek) may return empty
        // reasoning_content which still needs to be sent back in subsequent requests.
        return {
          ...msg,
          content: filteredContent,
          providerOptions: {
            ...msg.providerOptions,
            openaiCompatible: {
              ...msg.providerOptions?.openaiCompatible,
              [field]: reasoningText,
            },
          },
        }
      }

      return msg
    })
  }

  return msgs
}

// Breakpoints go on the first two system messages and the last two others. With a `boundary` (a fork's last inherited
// message) the earlier of those two goes there instead, so the provider's look-back from it finds the parent's entry.
function applyCaching(msgs: ModelMessage[], model: Provider.Model, boundary?: ModelMessage): ModelMessage[] {
  const system = msgs.filter((msg) => msg.role === "system").slice(0, 2)
  const rest = msgs.filter((msg) => msg.role !== "system")
  const final = boundary && boundary.role !== "system" ? unique([boundary, rest.at(-1)!]) : rest.slice(-2)

  const providerOptions = {
    anthropic: {
      cacheControl: { type: "ephemeral" },
    },
    openrouter: {
      cacheControl: { type: "ephemeral" },
    },
    bedrock: {
      cachePoint: { type: "default" },
    },
    openaiCompatible: {
      cache_control: { type: "ephemeral" },
    },
    copilot: {
      copilot_cache_control: { type: "ephemeral" },
    },
    alibaba: {
      cacheControl: { type: "ephemeral" },
    },
  }

  for (const msg of unique([...system, ...final])) {
    const useMessageLevelOptions =
      model.providerID === "anthropic" ||
      model.providerID.includes("bedrock") ||
      model.api.npm === "@ai-sdk/amazon-bedrock"
    const shouldUseContentOptions = !useMessageLevelOptions && Array.isArray(msg.content) && msg.content.length > 0

    if (shouldUseContentOptions) {
      const lastContent = msg.content[msg.content.length - 1]
      if (
        lastContent &&
        typeof lastContent === "object" &&
        lastContent.type !== "tool-approval-request" &&
        lastContent.type !== "tool-approval-response"
      ) {
        lastContent.providerOptions = mergeDeep(lastContent.providerOptions ?? {}, providerOptions)
        continue
      }
    }

    msg.providerOptions = mergeDeep(msg.providerOptions ?? {}, providerOptions)
  }

  return msgs
}

function unsupportedParts(msgs: ModelMessage[], model: Provider.Model): ModelMessage[] {
  return msgs.map((msg) => {
    if (msg.role !== "user" || !Array.isArray(msg.content)) return msg

    const filtered = msg.content.map((part) => {
      if (part.type !== "file" && part.type !== "image") return part

      // Check for empty base64 image data
      if (part.type === "image") {
        const imageStr = String(part.image)
        if (imageStr.startsWith("data:")) {
          const match = imageStr.match(/^data:([^;]+);base64,(.*)$/)
          if (match && (!match[2] || match[2].length === 0)) {
            return {
              type: "text" as const,
              text: "ERROR: Image file is empty or corrupted. Please provide a valid image.",
            }
          }
        }
      }

      const mime = part.type === "image" ? String(part.image).split(";")[0].replace("data:", "") : part.mediaType
      const filename = part.type === "file" ? part.filename : undefined
      const modality = mimeToModality(mime)
      if (!modality) return part
      if (model.capabilities.input[modality]) return part

      const name = filename ? `"${filename}"` : modality
      return {
        type: "text" as const,
        text: `ERROR: Cannot read ${name} (this model does not support ${modality} input). Inform the user.`,
      }
    })

    return { ...msg, content: filtered }
  })
}

function mapProviderOptions(
  msgs: ModelMessage[],
  transform: (options: Record<string, any> | undefined) => Record<string, any> | undefined,
) {
  return msgs.map((msg) => {
    if (!Array.isArray(msg.content)) return { ...msg, providerOptions: transform(msg.providerOptions) }
    return {
      ...msg,
      providerOptions: transform(msg.providerOptions),
      content: msg.content.map((part) =>
        part.type === "tool-approval-request" || part.type === "tool-approval-response"
          ? part
          : { ...part, providerOptions: transform(part.providerOptions) },
      ),
    } as typeof msg
  })
}

// Whether requests to this model carry explicit prompt-cache breakpoints (Anthropic-style cache_control). Only then is
// it worth sending the system prompt as separate blocks; providers that cache prefixes on their own get one block.
// How long a provider keeps a cached prompt prefix. Explicit cache breakpoints live 5 minutes; providers that cache
// prefixes on their own may keep one for up to an hour, so their prefix is treated as warm that long.
export function cacheLifetime(model: Provider.Model) {
  return usesCacheBreakpoints(model) ? 5 * 60_000 : 60 * 60_000
}

export function usesCacheBreakpoints(model: Provider.Model) {
  return (
    (model.providerID === "anthropic" ||
      model.providerID === "google-vertex-anthropic" ||
      model.api.id.includes("anthropic") ||
      model.api.id.includes("claude") ||
      model.id.includes("anthropic") ||
      model.id.includes("claude") ||
      model.api.npm === "@ai-sdk/anthropic" ||
      model.api.npm === "@ai-sdk/alibaba") &&
    model.api.npm !== "@ai-sdk/gateway"
  )
}

/** Whether the provider caches the prompt prefix, so a smaller tool set on the next request would write it again. */
export function caches(model: Provider.Model) {
  return usesCacheBreakpoints(model) || (model.cost?.cache?.read ?? 0) > 0
}

// Whether a request with these provider options runs an Anthropic model with thinking on, directly, on Vertex or on
// Bedrock. Anthropic refuses forced tool use while extended thinking is on.
function anthropicThinking(model: Provider.Model, options: Record<string, any>) {
  const on = (setting: unknown) => isPlainObject(setting) && (setting.type === "enabled" || setting.type === "adaptive")
  if (model.api.npm === "@ai-sdk/anthropic" || model.api.npm === "@ai-sdk/google-vertex/anthropic")
    return on(options.thinking)
  if (model.api.npm === "@ai-sdk/amazon-bedrock")
    return (
      (model.api.id.includes("anthropic") || model.api.id.includes("claude")) &&
      (on(options.reasoningConfig) ||
        (forcedNeedsThinkingOff(model) && options.additionalModelRequestFields?.thinking?.type !== "disabled"))
    )
  return false
}

/**
 * The tool choice a request can send: "required" becomes "auto" for an Anthropic model that refuses forced tool use,
 * with thinking on or always. The caller follows such a step with a closing one that turns thinking off
 * (`withoutThinking`).
 */
export function toolChoice(
  model: Provider.Model,
  options: Record<string, any>,
  requested?: "auto" | "required" | "none",
): "auto" | "required" | "none" | undefined {
  if (requested === "required" && (refusesForcedTools(model) || anthropicThinking(model, options))) return "auto"
  return requested
}

// These refuse a forced tool call whether they think or not.
function refusesForcedTools(model: Pick<Traits, "id" | "api">) {
  const claude = claudeVersion(model)
  if (!claude || claude.family === "haiku") return false
  return claude.version >= (["fable", "mythos"].includes(claude.family) ? 501 : 505)
}

// On Bedrock, Sonnet 5 takes a forced tool call only with thinking switched off by name.
function forcedNeedsThinkingOff(model: Pick<Traits, "id" | "api">) {
  const claude = claudeVersion(model)
  return model.api.npm === "@ai-sdk/amazon-bedrock" && claude?.family === "sonnet" && claude.version === 500
}

/** Provider options with Anthropic thinking turned off, for a step that must force a tool call. */
export function withoutThinking(options: Record<string, any>, model?: Provider.Model): Record<string, any> {
  const { thinking: _thinking, reasoningConfig: _reasoning, ...rest } = options
  if (!model || !forcedNeedsThinkingOff(model)) return rest
  return mergeDeep(rest, { additionalModelRequestFields: { thinking: { type: "disabled" } } })
}

// Marks the boundary message through the transforms below, which may copy, drop or insert messages. Object spread
// copies a symbol key, and request bodies never carry one.
const BOUNDARY = Symbol("vector.cache-boundary")
type Marked = ModelMessage & { [BOUNDARY]?: true }

/** `boundary` is the index in `msgs` of a fork's last inherited message, which takes the non-final cache breakpoint. */
export function message(
  msgs: ModelMessage[],
  model: Provider.Model,
  options: Record<string, unknown>,
  cache = true,
  boundary?: number,
) {
  if (boundary !== undefined && msgs[boundary])
    msgs = msgs.map((msg, index) => {
      if (index !== boundary) return msg
      const copy: Marked = { ...msg }
      copy[BOUNDARY] = true
      return copy
    })
  msgs = unsupportedParts(msgs, model)
  msgs = normalizeMessages(msgs, model, options)
  const marked =
    boundary === undefined ? undefined : msgs.find((msg): msg is Marked => (msg as Marked)[BOUNDARY] === true)
  if (marked) delete marked[BOUNDARY]
  if (cache && usesCacheBreakpoints(model)) {
    msgs = applyCaching(msgs, model, marked)
  }

  // Remap providerOptions keys from stored providerID to expected SDK key
  const key = sdkKey(model.api.npm)
  if (key && key !== model.providerID) {
    const remap = (opts: Record<string, any> | undefined) => {
      if (!opts) return opts
      if (!(model.providerID in opts)) return opts
      const result = { ...opts }
      result[key] = result[model.providerID]
      delete result[model.providerID]
      return result
    }

    msgs = mapProviderOptions(msgs, remap)
  }

  // Strip Responses item IDs before serialization, following Codex and keeping signed request bodies immutable.
  if (
    options.store !== true &&
    key &&
    ["@ai-sdk/openai", "@ai-sdk/azure", "@ai-sdk/amazon-bedrock/mantle", "@ai-sdk/github-copilot"].includes(
      model.api.npm,
    )
  ) {
    msgs = mapProviderOptions(msgs, (options) => {
      if (!options?.[key] || !("itemId" in options[key])) return options
      const metadata = { ...options[key] }
      delete metadata.itemId
      return { ...options, [key]: metadata }
    })
  }

  return msgs
}

export function temperature(model: Pick<Traits, "id">) {
  const id = model.id.toLowerCase()
  if (id.includes("north-mini-code")) return 1.0
  if (id.includes("qwen")) return 0.55
  if (id.includes("claude")) return undefined
  if (id.includes("gemini")) return 1.0
  if (id.includes("glm-4.6")) return 1.0
  if (id.includes("glm-4.7")) return 1.0
  if (id.includes("minimax-m2")) return 1.0
  if (id.includes("kimi-k2")) {
    // kimi-k2-thinking & kimi-k2.5 && kimi-k2p5 && kimi-k2-5
    if (["thinking", "k2.", "k2p", "k2-5"].some((s) => id.includes(s))) {
      return 1.0
    }
    return 0.6
  }
  return undefined
}

export function topP(model: Pick<Traits, "id">) {
  const id = model.id.toLowerCase()
  if (id.includes("qwen")) return 1
  if (["minimax-m2", "gemini", "kimi-k2.5", "kimi-k2p5", "kimi-k2-5"].some((s) => id.includes(s))) {
    return 0.95
  }
  return undefined
}

export function topK(model: Pick<Traits, "id">) {
  const id = model.id.toLowerCase()
  if (id.includes("minimax-m2")) {
    if (["m2.", "m25", "m21"].some((s) => id.includes(s))) return 40
    return 20
  }
  if (id.includes("gemini")) return 64
  return undefined
}

/** Whether a request to `model` may set a temperature, top_p or top_k. */
export function takesSampling(model: Pick<Traits, "id" | "api">) {
  return ModelSampling.taken(model.id) && ModelSampling.taken(model.api.id)
}

// The options that hold fields of the request itself, on Bedrock and SAP.
const FIELDS = ["additionalModelRequestFields", "modelParams"]
const SAMPLING = ["temperature", "topP", "top_p", "topK", "top_k"]

/** Options without the sampling fields, which some packages copy into the request as they are. */
export function withoutSampling(options: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(options)
      .filter(([key]) => !SAMPLING.includes(key))
      .map(([key, value]) => [key, FIELDS.includes(key) && isPlainObject(value) ? withoutSampling(value) : value]),
  )
}

const WIDELY_SUPPORTED_EFFORTS = ["low", "medium", "high"]
const OPENAI_EFFORTS = ["none", "minimal", ...WIDELY_SUPPORTED_EFFORTS, "xhigh"]
const OPENAI_GPT5_1_EFFORTS = ["none", ...WIDELY_SUPPORTED_EFFORTS]
const OPENAI_GPT5_2_PLUS_EFFORTS = [...OPENAI_GPT5_1_EFFORTS, "xhigh"]
const OPENAI_GPT5_PRO_EFFORTS = ["high"]
const OPENAI_GPT5_PRO_2_PLUS_EFFORTS = ["medium", "high", "xhigh"]
const OPENAI_GPT5_CHAT_EFFORTS = ["medium"]
const OPENAI_GPT5_CODEX_XHIGH_EFFORTS = [...WIDELY_SUPPORTED_EFFORTS, "xhigh"]
const OPENAI_GPT5_CODEX_3_PLUS_EFFORTS = ["none", ...OPENAI_GPT5_CODEX_XHIGH_EFFORTS]

// OpenAI rolled out the `none` reasoning_effort tier on this date (Responses API).
// Models released before it 400 on `reasoning_effort: "none"`, so we only expose
// it as a variant for models new enough to accept it.
const OPENAI_NONE_EFFORT_RELEASE_DATE = "2025-11-13"

// OpenAI rolled out the `xhigh` reasoning_effort tier on this date. Same reasoning.
const OPENAI_XHIGH_EFFORT_RELEASE_DATE = "2025-12-04"

// Matches members of the gpt-5 family across the id formats we encounter:
//   "gpt-5", "gpt-5-nano", "gpt-5.4", "openai/gpt-5.4-codex".
// Anchored to start-of-string or "/" so it doesn't false-match "gpt-50" or "gpt-5o".
const GPT5_FAMILY_RE = /(?:^|\/)gpt-5(?:[.-]|$)/
const GPT5_VERSION_RE = /(?:^|\/)gpt-5[.-](\d+)(?:[.-]|$)/
const GPT5_PRO_RE = /(?:^|\/)gpt-5[.-]?pro(?:[.-]|$)/
const GPT5_VERSIONED_PRO_RE = /(?:^|\/)gpt-5[.-]\d+[.-]pro(?:[.-]|$)/

function gpt5Version(apiId: string) {
  return Number(GPT5_VERSION_RE.exec(apiId)?.[1]) || undefined
}

function versionedGpt5ReasoningEfforts(apiId: string) {
  if (GPT5_VERSIONED_PRO_RE.test(apiId)) return OPENAI_GPT5_PRO_2_PLUS_EFFORTS
  const version = gpt5Version(apiId)
  if (version === undefined) return undefined
  if (version === 1) return OPENAI_GPT5_1_EFFORTS
  return OPENAI_GPT5_2_PLUS_EFFORTS
}

function gpt5CodexReasoningEfforts(apiId: string) {
  if (!GPT5_FAMILY_RE.test(apiId) || !apiId.includes("codex")) return undefined
  const version = gpt5Version(apiId)
  if (version !== undefined && version >= 3) return OPENAI_GPT5_CODEX_3_PLUS_EFFORTS
  if (apiId.includes("codex-max") || (version !== undefined && version >= 2)) return OPENAI_GPT5_CODEX_XHIGH_EFFORTS
  return WIDELY_SUPPORTED_EFFORTS
}

function gpt5ChatReasoningEfforts(apiId: string) {
  if (!GPT5_FAMILY_RE.test(apiId) || !apiId.includes("-chat")) return undefined
  return gpt5Version(apiId) === undefined ? [] : OPENAI_GPT5_CHAT_EFFORTS
}

function requiresGpt6Reasoning(apiId: string) {
  // These exact models require at least `low`; release dates cannot imply support for `none`. Bedrock puts "openai." in
  // front of the name and Vercel "-fast" behind it.
  // https://developers.openai.com/api/docs/models/gpt-6.1-sol
  // https://developers.openai.com/api/docs/models/gpt-6-astra
  return /(?:^|[/.])(?:gpt-6\.1-sol|gpt-6-astra)(?:-fast)?$/i.test(apiId)
}

// The efforts an OpenAI model's name tells. They come before what a catalog entry lists.
function namedReasoningEfforts(apiId: string) {
  if (requiresGpt6Reasoning(apiId)) return [...WIDELY_SUPPORTED_EFFORTS, "xhigh"]
  const chatEfforts = gpt5ChatReasoningEfforts(apiId)
  if (chatEfforts) return chatEfforts
  if (GPT5_PRO_RE.test(apiId)) return OPENAI_GPT5_PRO_EFFORTS
  // GPT-5.1 replaced GPT-5's `minimal` effort with `none`; GPT-5.2+
  // additionally accepts `xhigh`. Model pages list the supported subset.
  return gpt5CodexReasoningEfforts(apiId) ?? versionedGpt5ReasoningEfforts(apiId)
}

// Computes the reasoning_effort tiers an OpenAI (or OpenAI-compatible upstream
// routed through it, e.g. cf-ai-gateway) model exposes. Effort order: weakest
// to strongest.
function openaiReasoningEfforts(apiId: string, releaseDate: string) {
  const id = apiId.toLowerCase()
  if (id.includes("deep-research")) return ["medium"]
  const named = namedReasoningEfforts(id)
  if (named) return named
  const efforts = [...WIDELY_SUPPORTED_EFFORTS]
  if (GPT5_FAMILY_RE.test(id)) efforts.unshift("minimal")
  if (releaseDate >= OPENAI_NONE_EFFORT_RELEASE_DATE) efforts.unshift("none")
  if (releaseDate >= OPENAI_XHIGH_EFFORT_RELEASE_DATE) efforts.push("xhigh")
  return efforts
}

// The efforts the catalog lists for a model, or the usual ones where it lists none. "none" alone names no effort, only
// that reasoning can be switched off, and a list without it says that it cannot.
function listedEfforts(listed: readonly string[] | undefined, usual: readonly string[]) {
  if (listed?.some((effort) => effort !== "none")) return listed
  return listed?.length === 0 ? usual.filter((effort) => effort !== "none") : usual
}

function openaiCompatibleReasoningEfforts(id: string, listed: readonly string[] | undefined) {
  return namedReasoningEfforts(id.toLowerCase()) ?? listedEfforts(listed, OPENAI_EFFORTS)
}

// The name in the settings tells what an address without one, such as a Bedrock inference profile, stands for.
function claudeVersion(model: Pick<Traits, "id" | "api">) {
  return ClaudeVersion.read(model.api.id) ?? ClaudeVersion.read(model.id)
}

// The effort levels of a Claude that decides itself how long to think. One before 4.6 takes a budget instead.
function anthropicAdaptiveEfforts(model: Pick<Traits, "id" | "api">) {
  const claude = claudeVersion(model)
  if (!claude || claude.version < 406) return undefined
  if (claude.version < 407 || claude.preview) return ["low", "medium", "high", "max"]
  return ["low", "medium", "high", "xhigh", "max"]
}

function anthropicOmitsThinking(model: Pick<Traits, "id" | "api">) {
  return (claudeVersion(model)?.version ?? 0) >= 407
}

// These think on every request and refuse one that turns it off.
function anthropicAlwaysThinks(model: Pick<Traits, "id" | "api">) {
  const claude = claudeVersion(model)
  if (!claude || claude.family === "haiku") return false
  return ["fable", "mythos"].includes(claude.family) || claude.version >= 505
}

function googleThinkingLevelEfforts(apiId: string) {
  const id = apiId.toLowerCase()
  if (!id.includes("gemini-3")) return ["low", "high"]
  if (id.includes("flash-image")) return ["minimal", "high"]
  if (id.includes("pro-image")) return ["high"]
  // Gemini Flash takes no `minimal` from 3.7 on.
  if (/gemini-3\.(?:[7-9]|\d\d)-flash(?!-lite)/.test(id)) return WIDELY_SUPPORTED_EFFORTS
  if (id.includes("flash")) return ["minimal", "low", "medium", "high"]
  return ["low", "medium", "high"]
}

function googleThinkingBudgetMax(apiId: string) {
  const id = apiId.toLowerCase()
  if (id.includes("2.5") && id.includes("pro") && !id.includes("flash")) return 32_768
  return 24_576
}

// SAP's Zod schema drops unknown top-level keys; reasoning controls survive
// only via `modelParams` (catchall), forwarded verbatim by the SAP SDKs.
function wrapInSapModelParams(variants: Record<string, Record<string, any>>): Record<string, Record<string, any>> {
  return Object.fromEntries(Object.entries(variants).map(([k, v]) => [k, { modelParams: v }]))
}

/** The thinking budget in a request's options, by whether the package adds it to the reply limit or it counts within. */
export function thinkingBudget(options: Record<string, unknown>) {
  const read = (value: unknown, key: string) => {
    const budget = isRecord(value) ? value[key] : undefined
    return typeof budget === "number" ? budget : 0
  }
  const sap = isRecord(options.modelParams) ? options.modelParams.thinking : undefined
  return {
    beside: read(options.thinking, "budgetTokens") + read(options.reasoningConfig, "budgetTokens"),
    within:
      read(options.thinking, "budget_tokens") + read(sap, "budget_tokens") + read(options.reasoning, "max_tokens"),
  }
}

function googleThinkingVariants(model: Pick<Traits, "api">): Record<string, Record<string, any>> {
  const id = model.api.id.toLowerCase()
  if (id.includes("2.5")) {
    return {
      high: { thinkingConfig: { includeThoughts: true, thinkingBudget: 16000 } },
      max: {
        thinkingConfig: { includeThoughts: true, thinkingBudget: googleThinkingBudgetMax(id) },
      },
    }
  }
  return Object.fromEntries(
    googleThinkingLevelEfforts(id).map((effort) => [
      effort,
      { thinkingConfig: { includeThoughts: true, thinkingLevel: effort } },
    ]),
  )
}

/** What decides a model's effort levels and what a request to it says by default. */
type Traits = {
  readonly id: string
  readonly providerID: string
  readonly api: Pick<Provider.Model["api"], "id" | "npm">
  readonly capabilities: Pick<Provider.Model["capabilities"], "reasoning">
  readonly release_date: string
  readonly efforts?: Provider.Model["efforts"]
  readonly limit: Pick<Provider.Model["limit"], "output">
}

export function variants(model: Traits): Record<string, Record<string, any>> {
  if (!model.capabilities.reasoning) return {}

  const id = model.id.toLowerCase()
  const glm52 = ["glm-5.2", "glm-5-2", "glm-5p2"].some(
    (name) => id.includes(name) || model.api.id.toLowerCase().includes(name),
  )
  if (
    model.api.id.toLowerCase().includes("minimax-m3") &&
    ["@ai-sdk/anthropic", "@ai-sdk/openai-compatible"].includes(model.api.npm)
  ) {
    return {
      none: { thinking: { type: "disabled" } },
      thinking: { thinking: { type: "adaptive" } },
    }
  }
  const adaptiveThinkingOmitted = anthropicOmitsThinking(model)
  const adaptiveEfforts = anthropicAdaptiveEfforts(model)
  if (glm52 && model.api.npm === "@openrouter/ai-sdk-provider") {
    // OpenRouter maps xhigh to GLM-5.2's native max effort.
    return {
      high: { reasoning: { effort: "high" } },
      xhigh: { reasoning: { effort: "xhigh" } },
    }
  }
  if (glm52 && model.api.npm === "@ai-sdk/openai-compatible") {
    return {
      high: { reasoningEffort: "high" },
      max: { reasoningEffort: "max" },
    }
  }
  if (glm52 && model.api.npm === "@ai-sdk/anthropic") {
    return {
      high: { effort: "high" },
      max: { effort: "max" },
    }
  }
  if (
    id.includes("deepseek-chat") ||
    id.includes("deepseek-reasoner") ||
    id.includes("deepseek-r1") ||
    id.includes("deepseek-v3") ||
    id.includes("minimax") ||
    (id.includes("glm") && !glm52) ||
    id.includes("kimi") ||
    id.includes("k2p") ||
    id.includes("qwen")
  )
    return {}

  // see: https://docs.x.ai/docs/guides/reasoning#control-how-hard-the-model-thinks
  if (id.includes("grok") && id.includes("grok-3-mini")) {
    if (model.api.npm === "@openrouter/ai-sdk-provider") {
      return {
        low: { reasoning: { effort: "low" } },
        high: { reasoning: { effort: "high" } },
      }
    }
    return {
      low: { reasoningEffort: "low" },
      high: { reasoningEffort: "high" },
    }
  }
  if (id.includes("grok")) return {}

  switch (model.api.npm) {
    case "@openrouter/ai-sdk-provider":
      return Object.fromEntries(
        (model.api.id.startsWith("openai/") || id.includes("gpt")
          ? openaiCompatibleReasoningEfforts(model.api.id, model.efforts)
          : listedEfforts(model.efforts, WIDELY_SUPPORTED_EFFORTS)
        ).map((effort) => [effort, { reasoning: { effort } }]),
      )

    case "ai-gateway-provider": {
      // Cloudflare AI Gateway routes every upstream through its OpenAI-compatible
      // /v1/compat endpoint, so the body is always OAI-shaped. The gateway
      // translates `reasoning_effort` to the upstream provider's native control
      // (e.g. Anthropic thinking budgets) when needed. Variants therefore stay
      // OAI-style for all upstreams, with an extended effort set for OpenAI
      // models that support it.
      if (model.api.id.startsWith("openai/")) {
        const efforts = openaiReasoningEfforts(model.api.id, model.release_date)
        return Object.fromEntries(efforts.map((effort) => [effort, { reasoningEffort: effort }]))
      }
      return Object.fromEntries(WIDELY_SUPPORTED_EFFORTS.map((effort) => [effort, { reasoningEffort: effort }]))
    }

    case "@ai-sdk/gateway":
      if (model.id.includes("anthropic")) {
        if (adaptiveEfforts) {
          return Object.fromEntries(
            adaptiveEfforts.map((effort) => [
              effort,
              {
                thinking: {
                  type: "adaptive",
                  // Newer adaptive-only models default `display` to "omitted", which
                  // returns empty thinking blocks. Force "summarized" so summaries
                  // survive (4.6/Sonnet 4.6 already default to "summarized").
                  ...(adaptiveThinkingOmitted ? { display: "summarized" } : {}),
                },
                effort,
              },
            ]),
          )
        }
        return {
          high: {
            thinking: {
              type: "enabled",
              budgetTokens: 16000,
            },
          },
          max: {
            thinking: {
              type: "enabled",
              budgetTokens: 31999,
            },
          },
        }
      }
      if (model.id.includes("google")) {
        if (id.includes("2.5")) {
          return {
            high: {
              thinkingConfig: {
                includeThoughts: true,
                thinkingBudget: 16000,
              },
            },
            max: {
              thinkingConfig: {
                includeThoughts: true,
                thinkingBudget: googleThinkingBudgetMax(id),
              },
            },
          }
        }
        return Object.fromEntries(
          ["low", "high"].map((effort) => [
            effort,
            {
              includeThoughts: true,
              thinkingLevel: effort,
            },
          ]),
        )
      }
      return Object.fromEntries(
        (model.api.id.startsWith("openai/")
          ? openaiReasoningEfforts(model.api.id, model.release_date)
          : openaiCompatibleReasoningEfforts(model.api.id, model.efforts)
        ).map((effort) => [effort, { reasoningEffort: effort }]),
      )

    case "@ai-sdk/github-copilot":
      if (model.id.includes("gemini")) {
        // currently github copilot only returns thinking
        return {}
      }
      if (model.id.includes("claude")) {
        return Object.fromEntries(WIDELY_SUPPORTED_EFFORTS.map((effort) => [effort, { reasoningEffort: effort }]))
      }
      const copilotEfforts = iife(() => {
        if (id.includes("5.1-codex-max") || id.includes("5.2") || id.includes("5.3"))
          return [...WIDELY_SUPPORTED_EFFORTS, "xhigh"]
        const arr = [...WIDELY_SUPPORTED_EFFORTS]
        if (id.includes("gpt-5") && model.release_date >= "2025-12-04") arr.push("xhigh")
        return arr
      })
      return Object.fromEntries(
        copilotEfforts.map((effort) => [
          effort,
          {
            reasoningEffort: effort,
            reasoningSummary: "auto",
            include: INCLUDE_ENCRYPTED_REASONING,
          },
        ]),
      )

    case "@ai-sdk/cerebras":
    // https://v5.ai-sdk.dev/providers/ai-sdk-providers/cerebras
    case "@ai-sdk/togetherai":
    // https://v5.ai-sdk.dev/providers/ai-sdk-providers/togetherai
    case "@ai-sdk/xai":
    // https://v5.ai-sdk.dev/providers/ai-sdk-providers/xai
    case "@ai-sdk/deepinfra":
    // https://v5.ai-sdk.dev/providers/ai-sdk-providers/deepinfra
    case "venice-ai-sdk-provider":
    // https://docs.venice.ai/overview/guides/reasoning-models#reasoning-effort
    case "@ai-sdk/openai-compatible":
      if (model.api.id.toLowerCase().includes("north-mini-code")) {
        return Object.fromEntries(["none", "high"].map((effort) => [effort, { reasoningEffort: effort }]))
      }
      const efforts = [...WIDELY_SUPPORTED_EFFORTS]
      if (model.api.id.toLowerCase().includes("deepseek-v4")) {
        efforts.push("max")
      }
      return Object.fromEntries(efforts.map((effort) => [effort, { reasoningEffort: effort }]))

    case "@ai-sdk/azure":
      // https://v5.ai-sdk.dev/providers/ai-sdk-providers/azure
      if (id === "o1-mini") return {}
      return Object.fromEntries(
        openaiReasoningEfforts(id, model.release_date).map((effort) => [
          effort,
          {
            reasoningEffort: effort,
            reasoningSummary: "auto",
            include: INCLUDE_ENCRYPTED_REASONING,
          },
        ]),
      )
    case "@ai-sdk/amazon-bedrock/mantle":
    case "@ai-sdk/openai": {
      // https://v5.ai-sdk.dev/providers/ai-sdk-providers/openai
      const efforts = [
        ...openaiReasoningEfforts(model.api.id, model.release_date),
        // The pinned Responses adapter accepts `max`; compatible Chat adapters do not all accept it.
        ...(model.api.npm === "@ai-sdk/openai" &&
        /(?:^|\/)(?:gpt-6\.1-sol|gpt-6-(?:astra|sol|luna))$/i.test(model.api.id)
          ? ["max"]
          : []),
      ]
      return Object.fromEntries(
        efforts.map((effort) => [
          effort,
          {
            reasoningEffort: effort,
            reasoningSummary: "auto",
            include: INCLUDE_ENCRYPTED_REASONING,
          },
        ]),
      )
    }

    case "@ai-sdk/anthropic":
    // https://v5.ai-sdk.dev/providers/ai-sdk-providers/anthropic
    case "@ai-sdk/google-vertex/anthropic":
      // https://v5.ai-sdk.dev/providers/ai-sdk-providers/google-vertex#anthropic-provider
      if (adaptiveEfforts) {
        let efforts = [...adaptiveEfforts]
        if (model.providerID === "github-copilot") {
          if (model.api.id.includes("opus-4.7")) {
            efforts = ["medium"]
          }
          // Efforts currently supported are: low, medium, high
          efforts = efforts.filter((v) => v !== "max" && v !== "xhigh")
        }
        return Object.fromEntries(
          efforts.map((effort) => [
            effort,
            {
              thinking: {
                type: "adaptive",
                ...(adaptiveThinkingOmitted ? { display: "summarized" } : {}),
              },
              effort,
            },
          ]),
        )
      }

      if (["opus-4-5", "opus-4.5"].some((v) => model.api.id.includes(v))) {
        return Object.fromEntries(WIDELY_SUPPORTED_EFFORTS.map((effort) => [effort, { effort }]))
      }

      return {
        high: {
          thinking: {
            type: "enabled",
            budgetTokens: Math.min(16_000, Math.floor(model.limit.output / 2 - 1)),
          },
        },
        max: {
          thinking: {
            type: "enabled",
            budgetTokens: Math.min(31_999, model.limit.output - 1),
          },
        },
      }

    case "@ai-sdk/amazon-bedrock":
      // https://v5.ai-sdk.dev/providers/ai-sdk-providers/amazon-bedrock
      if (adaptiveEfforts) {
        return Object.fromEntries(
          adaptiveEfforts.map((effort) => [
            effort,
            {
              reasoningConfig: {
                type: "adaptive",
                maxReasoningEffort: effort,
                ...(adaptiveThinkingOmitted ? { display: "summarized" } : {}),
              },
            },
          ]),
        )
      }
      // For Anthropic models on Bedrock, use reasoningConfig with budgetTokens
      if (model.api.id.includes("anthropic")) {
        return {
          high: {
            reasoningConfig: {
              type: "enabled",
              budgetTokens: 16000,
            },
          },
          max: {
            reasoningConfig: {
              type: "enabled",
              budgetTokens: 31999,
            },
          },
        }
      }

      // Converse hands these fields to the model as they are. GPT-5 and GPT-6 read the effort in `reasoning` and refuse
      // the flat field gpt-oss reads, and the SDK knows an OpenAI model only by an id without a region.
      if (/(?:^|\.)openai\./.test(model.api.id))
        return Object.fromEntries(
          (model.efforts?.length ? model.efforts : WIDELY_SUPPORTED_EFFORTS).map((effort) => [
            effort,
            {
              additionalModelRequestFields: model.api.id.includes("gpt-oss")
                ? { reasoning_effort: effort }
                : { reasoning: { effort } },
            },
          ]),
        )

      // For Amazon Nova models, use reasoningConfig with maxReasoningEffort
      return Object.fromEntries(
        WIDELY_SUPPORTED_EFFORTS.map((effort) => [
          effort,
          {
            reasoningConfig: {
              type: "enabled",
              maxReasoningEffort: effort,
            },
          },
        ]),
      )

    case "@ai-sdk/google-vertex":
    // https://v5.ai-sdk.dev/providers/ai-sdk-providers/google-vertex
    case "@ai-sdk/google":
      // https://v5.ai-sdk.dev/providers/ai-sdk-providers/google-generative-ai
      return googleThinkingVariants(model)

    case "@ai-sdk/mistral":
      // https://v5.ai-sdk.dev/providers/ai-sdk-providers/mistral
      // https://docs.mistral.ai/capabilities/reasoning/adjustable
      if (!model.capabilities.reasoning) return {}
      // Only Mistral Small 4 and Medium 3.5 support reasoning
      const MISTRAL_REASONING_IDS = [
        "mistral-small-2603",
        "mistral-small-latest",
        "mistral-medium-3.5",
        "mistral-medium-2604",
      ]
      const mistralId = model.api.id.toLowerCase()
      if (!MISTRAL_REASONING_IDS.some((id) => mistralId.includes(id))) return {}
      return {
        high: { reasoningEffort: "high" },
      }

    case "@ai-sdk/cohere":
      // https://v5.ai-sdk.dev/providers/ai-sdk-providers/cohere
      return {}

    case "@ai-sdk/groq":
      // https://v5.ai-sdk.dev/providers/ai-sdk-providers/groq
      // gpt-oss always reasons.
      const groqEffort = [...(model.api.id.includes("gpt-oss") ? [] : ["none"]), ...WIDELY_SUPPORTED_EFFORTS]
      return Object.fromEntries(
        groqEffort.map((effort) => [
          effort,
          {
            reasoningEffort: effort,
          },
        ]),
      )

    case "@ai-sdk/perplexity":
      // https://v5.ai-sdk.dev/providers/ai-sdk-providers/perplexity
      return {}

    case "@jerome-benoit/sap-ai-provider": {
      if (id.includes("anthropic")) {
        if (adaptiveEfforts) {
          // Bedrock adaptive splits `effort` out into `output_config` (vs Anthropic
          // native which inlines it). Opus 4.7+ flipped `display` default to "omitted".
          return wrapInSapModelParams(
            Object.fromEntries(
              adaptiveEfforts.map((effort) => [
                effort,
                {
                  thinking: { type: "adaptive", ...(adaptiveThinkingOmitted ? { display: "summarized" } : {}) },
                  output_config: { effort },
                },
              ]),
            ),
          )
        }
        return wrapInSapModelParams({
          high: { thinking: { type: "enabled", budget_tokens: 16000 } },
          max: { thinking: { type: "enabled", budget_tokens: 31999 } },
        })
      }
      if (id.includes("gemini") && id.includes("2.5")) {
        return wrapInSapModelParams(googleThinkingVariants(model))
      }
      if (id.includes("gpt") || /\bo[1-9]/.test(id)) {
        const efforts = openaiReasoningEfforts(id, model.release_date)
        return wrapInSapModelParams(Object.fromEntries(efforts.map((effort) => [effort, { reasoning_effort: effort }])))
      }
      return wrapInSapModelParams(
        Object.fromEntries(["low", "medium", "high"].map((effort) => [effort, { reasoning_effort: effort }])),
      )
    }
  }
  return {}
}

export function options(input: {
  model: Traits
  sessionID: string
  providerOptions?: Record<string, any>
}): Record<string, any> {
  const result: Record<string, any> = {}

  if (
    input.model.api.npm === "@ai-sdk/google-vertex/anthropic" ||
    (!input.model.api.id.includes("claude") && input.model.api.npm === "@ai-sdk/anthropic")
  ) {
    result["toolStreaming"] = false
  }

  // openai and providers using openai package should set store to false by default.
  if (
    input.model.providerID === "openai" ||
    input.model.api.npm === "@ai-sdk/openai" ||
    input.model.api.npm === "@ai-sdk/github-copilot" ||
    input.model.api.npm === "@ai-sdk/amazon-bedrock/mantle"
  ) {
    result["store"] = false
  }

  if (input.model.api.npm === "@ai-sdk/azure") {
    result["store"] = false
    result["promptCacheKey"] = input.sessionID
  }

  if (input.model.api.npm === "@openrouter/ai-sdk-provider" || input.model.api.npm === "@llmgateway/ai-sdk-provider") {
    result["usage"] = {
      include: true,
    }
    if (input.model.api.id.includes("gemini-3")) {
      result["reasoning"] = { effort: "high" }
    }
  }

  if (input.model.providerID === "baseten") {
    result["chat_template_args"] = { enable_thinking: true }
  }

  if (
    ["zai", "zhipuai"].some((id) => input.model.providerID.includes(id)) &&
    input.model.api.npm === "@ai-sdk/openai-compatible"
  ) {
    result["thinking"] = {
      type: "enabled",
      clear_thinking: false,
    }
  }

  // Preserve session-scoped cache accounting by default. A key separates cache reuse between request groups;
  // newer OpenAI models route automatically, while older models also use the key to help route related requests.
  // Callers can opt out with setCacheKey: false, and explicit model or agent keys are merged later.
  if (
    input.providerOptions?.setCacheKey === true ||
    (input.model.providerID === "openai" && input.providerOptions?.setCacheKey !== false)
  ) {
    result["promptCacheKey"] = input.sessionID
  }

  if (input.model.api.npm === "@ai-sdk/google" || input.model.api.npm === "@ai-sdk/google-vertex") {
    if (input.model.capabilities.reasoning) {
      result["thinkingConfig"] = {
        includeThoughts: true,
      }
      if (input.model.api.id.includes("gemini-3")) {
        result["thinkingConfig"]["thinkingLevel"] = "high"
      }
    }
  }

  const modelId = input.model.api.id.toLowerCase()

  // MiniMax's Anthropic interface defaults thinking off, unlike Chat Completions.
  if (modelId.includes("minimax-m3") && input.model.api.npm === "@ai-sdk/anthropic") {
    result["thinking"] = { type: "adaptive" }
  }

  // Enable thinking by default for kimi models using anthropic SDK
  if (
    (input.model.api.npm === "@ai-sdk/anthropic" || input.model.api.npm === "@ai-sdk/google-vertex/anthropic") &&
    (modelId.includes("k2p") || modelId.includes("kimi-k2.") || modelId.includes("kimi-k2p"))
  ) {
    result["thinking"] = {
      type: "enabled",
      budgetTokens: Math.min(16_000, Math.floor(input.model.limit.output / 2 - 1)),
    }
  }

  // Enable thinking for reasoning models on alibaba-cn (DashScope).
  // DashScope's OpenAI-compatible API requires `enable_thinking: true` in the request body
  // to return reasoning_content. Without it, models like kimi-k2.5, qwen-plus, qwen3, qwq,
  // deepseek-r1, etc. never output thinking/reasoning tokens.
  // Note: kimi-k2-thinking is excluded as it returns reasoning_content by default.
  if (
    input.model.providerID === "alibaba-cn" &&
    input.model.capabilities.reasoning &&
    input.model.api.npm === "@ai-sdk/openai-compatible" &&
    !modelId.includes("kimi-k2-thinking")
  ) {
    result["enable_thinking"] = true
  }

  if (input.model.api.npm === "@ai-sdk/azure" && input.model.api.id.includes("gpt-5.5")) {
    result["reasoningSummary"] = "auto"
    return result
  }

  // Bedrock's SDK copies an option it does not know into the request itself, where neither of these belongs.
  if (
    gpt5OrNewer(input.model.api.id) &&
    !input.model.api.id.includes("gpt-5-chat") &&
    input.model.api.npm !== "@ai-sdk/amazon-bedrock"
  ) {
    if (!input.model.api.id.includes("gpt-5-pro")) {
      result["reasoningEffort"] = "medium"
      if (
        input.model.api.npm === "@ai-sdk/openai" ||
        input.model.api.npm === "@ai-sdk/azure" ||
        input.model.api.npm === "@ai-sdk/github-copilot" ||
        input.model.api.npm === "@ai-sdk/amazon-bedrock/mantle"
      ) {
        result["reasoningSummary"] = "auto"
      }
      if (input.model.api.npm === "@ai-sdk/openai" || input.model.api.npm === "@ai-sdk/amazon-bedrock/mantle") {
        result["include"] = INCLUDE_ENCRYPTED_REASONING
      }
    }

    // Keep Luna's provider-selected detail level: concise output is not a substitute for a complete deliverable.
    // Explicit model, agent and variant options can still select verbosity during request preparation.
    if (
      (input.model.api.id.includes("gpt-5.") ||
        /(?:^|[/.])gpt-6(?:\.\d+)?-(?:astra|sol)(?:-|$)/.test(input.model.api.id)) &&
      !input.model.api.id.includes("codex") &&
      !input.model.api.id.includes("-chat") &&
      input.model.providerID !== "azure"
    ) {
      result["textVerbosity"] = "low"
    }
  }

  if (input.model.providerID === "venice") {
    result["promptCacheKey"] = input.sessionID
  }

  if (input.model.providerID === "openrouter") {
    result["prompt_cache_key"] = input.sessionID
  }
  if (input.model.api.npm === "@ai-sdk/gateway") {
    result["gateway"] = {
      caching: "auto",
    }
  }

  return result
}

/**
 * The request body with `reasoning.context` set, or undefined to send the body unchanged. OpenAI's reasoning guide
 * documents the field ("auto", "current_turn" or "all_turns") and names the GPT-5.6 family, which already defaults to
 * "all_turns", and GPT-6.1 Sol as the models that support "all_turns"; the Codex CLI sends "all_turns" for GPT-6.1 Sol.
 * The bundled SDK has no option for it, so the opt-in VECTOR_EXPERIMENTAL_REASONING_CONTEXT flag sets it on the
 * serialized body, HTTP and WebSocket alike, for those models only, until a measured comparison shows whether it
 * should be the default.
 *
 * The model comes from the body's own `model` field, never from the model that built the SDK: every model on a
 * provider shares one cached SDK and its fetch, so that model is only the first one resolved.
 */
export function reasoningContextBody(
  npm: string,
  context: RuntimeFlags.Info["experimentalReasoningContext"],
  body: unknown,
) {
  if (!context || npm !== "@ai-sdk/openai") return
  if (typeof body !== "string") return
  const parsed = Option.getOrUndefined(decodeJson(body))
  // Only a reasoning request carries the object; one without it is not a request the field applies to.
  if (!isRecord(parsed) || !isRecord(parsed.reasoning) || typeof parsed.model !== "string") return
  if (!/(?:^|\/)gpt-(?:5\.6|6\.1-sol)(?:-|$)/.test(parsed.model)) return
  return JSON.stringify({ ...parsed, reasoning: { ...parsed.reasoning, context } })
}

// Whether a model's reasoning can be switched off, by its catalog entry or its name. For a model the catalog does not
// know, a Claude's version tells it, and an OpenAI model's release date, but not on OpenRouter, which refuses a wrong guess.
function canStopReasoning(model: Provider.Model) {
  const id = model.api.id.toLowerCase()
  if ([model.efforts, namedReasoningEfforts(id)].some((efforts) => efforts?.includes("none"))) return true
  if (model.efforts) return false
  if (claudeVersion(model)) return !anthropicAlwaysThinks(model)
  if (model.api.npm === "@openrouter/ai-sdk-provider" || !/(?:^|[/.])gpt-/.test(id)) return false
  return openaiReasoningEfforts(id, model.release_date).includes("none")
}

export function smallOptions(model: Provider.Model) {
  // A free model that may reason or not runs a title, a summary or a greeting without reasoning. The free proxy passes
  // OpenRouter's `reasoning` object through and drops `reasoning_effort`, so this is the shape that reaches the model.
  if (model.freeModel?.reasoning === "optional") return { reasoning: { effort: "none" } }
  const openai =
    model.providerID === "openai" || model.api.npm === "@ai-sdk/openai" || model.api.npm === "@ai-sdk/github-copilot"
  // Reasoning is switched off only where the model's name or its catalog entry says it can be. Any other model runs at
  // the weakest effort listed, or the weakest usual one where none is.
  const stops = canStopReasoning(model)
  if (model.efforts && !stops)
    return {
      ...(openai ? { store: false } : {}),
      ...weakestSetting(model, namedReasoningEfforts(model.api.id.toLowerCase()) ?? model.efforts),
    }
  // Effort-style variants list their weakest effort first. Budget-style ones start at "high", a 16K thinking
  // budget that a title or summary does not need, so small calls run those models at their default instead.
  const [name, weakest] = Object.entries(model.variants ?? {})[0] ?? []
  // For a model the catalog does not know, "none" is only one of the usual efforts. Copilot's come from its own list.
  const guessed = name === "none" && !stops && model.api.npm !== "@ai-sdk/github-copilot"
  const small = (guessed && model.variants?.low) || (weakest && name !== "high" ? weakest : {})
  if (openai) return { store: false, ...small }
  if (!stops && model.capabilities.reasoning) return small
  if (model.providerID === "openrouter" || model.providerID === "llmgateway") {
    if (
      model.providerID === "openrouter" &&
      small.reasoning?.effort === "low" &&
      !requiresGpt6Reasoning(model.api.id) &&
      !anthropicAlwaysThinks(model)
    ) {
      return { reasoning: { effort: "none" } }
    }
    if (Object.keys(small).length === 0 && model.api.id.includes("google")) {
      return { reasoning: { enabled: false } }
    }
  }

  if (model.providerID === "venice") {
    if (Object.keys(small).length > 0) return small
    return { veniceParameters: { disableThinking: true } }
  }

  return small
}

const REASONING_EFFORT_SDKS = [
  "@ai-sdk/cerebras",
  "@ai-sdk/deepinfra",
  "@ai-sdk/openai",
  "@ai-sdk/openai-compatible",
  "@ai-sdk/togetherai",
  "@ai-sdk/xai",
  "venice-ai-sdk-provider",
]

// How a request asks for the weakest of these efforts: with the model's own variant, or with the field its SDK reads where
// the model has none for it.
function weakestSetting(model: Provider.Model, efforts: readonly string[]): Record<string, any> {
  const effort = efforts[0]
  if (effort && model.variants?.[effort]) return model.variants[effort]
  if (effort && model.api.npm === "@openrouter/ai-sdk-provider") return { reasoning: { effort } }
  if (effort && REASONING_EFFORT_SDKS.includes(model.api.npm)) return { reasoningEffort: effort }
  // Variants that start at "high" are thinking budgets, which a small request does not need.
  const usual = ["minimal", "low", "medium"].find(
    (item) => model.variants?.[item] && (!effort || efforts.includes(item)),
  )
  return usual ? (model.variants?.[usual] ?? {}) : {}
}

/**
 * Provider options for a request's reasoning effort, by its task size, when the user left effort on its default. "off"
 * is the weakest setting the model has, since a greeting needs no thinking; "default" keeps the provider's own default
 * for work; "high" is for a thorough job. Never xhigh or max: only the user picks those.
 */
export function effortOptions(model: Provider.Model, effort: TaskSize.Effort): Record<string, any> {
  if (effort === "default") return {}
  if (effort === "off") return smallOptions(model)
  return model.variants?.high ?? {}
}

type Level = "off" | "low" | "medium" | "high"

/** The level an effort or variant name stands for: high, xhigh and max are high; low and minimal low; none off. */
export function level(value: unknown): Level | undefined {
  if (value === "none" || value === "off" || value === "disabled") return "off"
  if (value === "minimal" || value === "low") return "low"
  if (value === "medium") return "medium"
  if (value === "high" || value === "xhigh" || value === "max") return "high"
  return undefined
}

// The reasoning level set options name, if they name one.
function optionsLevel(options: Record<string, any>): Level | undefined {
  const named = level(options.reasoningEffort) ?? level(options.reasoning_effort) ?? level(options.effort)
  if (named) return named
  if (isPlainObject(options.reasoning)) {
    if (options.reasoning.enabled === false) return "off"
    const effort = level(options.reasoning.effort)
    if (effort) return effort
  }
  for (const setting of [options.thinking, options.reasoningConfig]) {
    if (!isPlainObject(setting)) continue
    if (setting.type === "disabled") return "off"
    if (setting.type === "enabled" || setting.type === "adaptive") return "high"
  }
  if (isPlainObject(options.thinkingConfig)) {
    if (options.thinkingConfig.thinkingBudget === 0) return "off"
    const thinking = level(options.thinkingConfig.thinkingLevel)
    if (thinking) return thinking
  }
  if (options.enable_thinking === false) return "off"
  return undefined
}

/**
 * The reasoning level a model runs at when nothing picks one: no variant, no size and no agent option. For example
 * medium on GPT-5, which Vector sends at medium, and off for a Claude before version 5, which thinks only when asked.
 */
export function defaultEffort(model: Provider.Model): Level {
  if (!model.capabilities.reasoning) return "off"
  const found = optionsLevel(mergeDeep(options({ model, sessionID: "" }), model.options ?? {}))
  if (found) return found
  if (model.api.npm.includes("anthropic") || model.api.id.includes("claude") || model.api.id.includes("anthropic"))
    return claudeDefault(model)
  return "medium"
}

// A Claude thinks unasked from version 5 on, and so does Mythos Preview: Opus and Haiku 5.5 and everything from 5.6 at
// medium, the rest at high.
function claudeDefault(model: Pick<Traits, "id" | "api">): Level {
  const claude = claudeVersion(model)
  if (!claude || (claude.version < 500 && !claude.preview)) return "off"
  if (["fable", "mythos"].includes(claude.family) || claude.version < 505) return "high"
  return claude.family === "sonnet" && claude.version === 505 ? "high" : "medium"
}

// Maps model ID prefix to provider slug used in providerOptions.
// Example: "amazon/nova-2-lite" → "bedrock"
const SLUG_OVERRIDES: Record<string, string> = {
  amazon: "bedrock",
}

export function providerOptions(model: Provider.Model, options: { [x: string]: any }) {
  const usesOpenAIReasoningGate =
    model.api.npm === "@ai-sdk/openai" ||
    model.api.npm === "@ai-sdk/azure" ||
    model.api.npm === "@ai-sdk/amazon-bedrock/mantle"
  const normalized =
    usesOpenAIReasoningGate &&
    (model.capabilities.reasoning || options.reasoningEffort !== undefined || options.reasoningSummary !== undefined)
      ? { ...options, forceReasoning: true }
      : options

  if (
    model.api.npm === "@aihubmix/ai-sdk-provider" &&
    /^(gemini|imagen)/.test(model.api.id) &&
    !model.api.id.endsWith("-nothink") &&
    !model.api.id.endsWith("-search")
  )
    return { google: normalized }

  if (model.api.npm === "@ai-sdk/gateway") {
    // Gateway providerOptions are split across two namespaces:
    // - `gateway`: gateway-native routing/caching controls (order, only, byok, etc.)
    // - `<upstream slug>`: provider-specific model options (anthropic/openai/...)
    // We keep `gateway` as-is and route every other top-level option under the
    // model-derived upstream slug.
    const i = model.api.id.indexOf("/")
    const rawSlug = i > 0 ? model.api.id.slice(0, i) : undefined
    const slug = rawSlug ? (SLUG_OVERRIDES[rawSlug] ?? rawSlug) : undefined
    const gateway = normalized.gateway
    const rest = Object.fromEntries(Object.entries(normalized).filter(([k]) => k !== "gateway"))
    const has = Object.keys(rest).length > 0

    const result: Record<string, any> = {}
    if (gateway !== undefined) result.gateway = gateway

    if (has) {
      if (slug) {
        // Route model-specific options under the provider slug
        result[slug] = rest
      } else if (gateway && typeof gateway === "object" && !Array.isArray(gateway)) {
        result.gateway = { ...gateway, ...rest }
      } else {
        result.gateway = rest
      }
    }

    return result
  }

  // AI SDK packages that resolve providerOptionsName by splitting the
  // provider name on "." (e.g. "wafer.ai" -> "wafer") need the same
  // logic here so the key we write matches the key they read.
  // Other SDKs (xai, mistral, groq, cohere, etc.) use hardcoded keys
  // like "xai" or "cohere" - applying .split(".")[0] would break those.
  const usesDotSplitOptions =
    model.api.npm === "@ai-sdk/openai-compatible" ||
    model.api.npm === "@ai-sdk/openai" ||
    model.api.npm === "@ai-sdk/anthropic"
  const key = sdkKey(model.api.npm) ?? (usesDotSplitOptions ? model.providerID.split(".")[0] : model.providerID)
  // @ai-sdk/azure delegates to OpenAIChatLanguageModel which reads from
  // providerOptions["openai"], but OpenAIResponsesLanguageModel checks
  // "azure" first. Pass both so model options work on either code path.
  if (model.api.npm === "@ai-sdk/azure") {
    return { openai: normalized, azure: normalized }
  }
  return { [key]: normalized }
}

// A model that lists no output limit replies within a quarter of its context, so the reply never takes the room the
// conversation needs: a 16K model asked for 32K of output would leave no window and compact on every step. A model with
// no listed context keeps the full cap; the session refuses it for the agent on a server someone hosts.
export function maxOutputTokens(model: Provider.Model, outputTokenMax = OUTPUT_TOKEN_MAX): number {
  if (model.limit.output > 0) return Math.min(model.limit.output, outputTokenMax)
  if (model.limit.context > 0) return Math.min(Math.max(1, Math.floor(model.limit.context / 4)), outputTokenMax)
  return outputTokenMax
}

type JsonRecord = Record<string, unknown>

function isPlainObject(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

// Mirrors Codex's Rust JSON schema compatibility lowering for OpenAI tool schemas.
function sanitizeOpenAISchema(value: unknown): unknown {
  const types = ["string", "number", "boolean", "integer", "object", "array", "null"]
  const compositionKeys = ["anyOf", "oneOf", "allOf"]

  // JSON Schema's boolean form (`true`/`false`) is unsupported by OpenAI tool schemas.
  if (typeof value === "boolean") return { type: "string" }
  if (Array.isArray(value)) return value.map(sanitizeOpenAISchema)
  if (!isPlainObject(value)) return value

  const result: JsonRecord = {}

  if (typeof value.$ref === "string") result.$ref = value.$ref
  if (typeof value.description === "string") result.description = value.description
  if ("const" in value) result.enum = [value.const]
  else if (Array.isArray(value.enum)) result.enum = value.enum

  if (isPlainObject(value.properties)) {
    result.properties = Object.fromEntries(
      Object.entries(value.properties).map(([key, item]) => [key, sanitizeOpenAISchema(item)]),
    )
  }

  if (Array.isArray(value.required)) {
    result.required = value.required.filter((item) => typeof item === "string")
  }

  if ("items" in value) result.items = sanitizeOpenAISchema(value.items)

  if ("additionalProperties" in value) {
    result.additionalProperties =
      typeof value.additionalProperties === "boolean"
        ? value.additionalProperties
        : sanitizeOpenAISchema(value.additionalProperties)
  }

  for (const key of compositionKeys) {
    if (Array.isArray(value[key])) result[key] = value[key].map(sanitizeOpenAISchema)
  }

  for (const key of ["$defs", "definitions"]) {
    if (isPlainObject(value[key])) {
      result[key] = Object.fromEntries(
        Object.entries(value[key]).map(([name, item]) => [name, sanitizeOpenAISchema(item)]),
      )
    }
  }

  const schemaTypes =
    typeof value.type === "string"
      ? types.includes(value.type)
        ? [value.type]
        : []
      : Array.isArray(value.type)
        ? value.type.filter((item) => typeof item === "string" && types.includes(item))
        : []

  if (schemaTypes.length === 0 && (typeof result.$ref === "string" || compositionKeys.some((key) => key in result))) {
    return result
  }

  // MCP schemas may omit `type` while still using keywords that imply one.
  // Keep the schema usable after unsupported keywords are dropped.
  const inferredTypes =
    schemaTypes.length > 0
      ? schemaTypes
      : ["properties", "required", "additionalProperties"].some((key) => key in value)
        ? ["object"]
        : ["items", "prefixItems"].some((key) => key in value)
          ? ["array"]
          : "enum" in result || "format" in value
            ? ["string"]
            : ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"].some((key) => key in value)
              ? ["number"]
              : []

  if (inferredTypes.length === 0) return {}

  result.type = inferredTypes.length === 1 ? inferredTypes[0] : inferredTypes
  if (inferredTypes.includes("object") && !("properties" in result)) result.properties = {}
  if (inferredTypes.includes("array") && !("items" in result)) result.items = { type: "string" }
  return result
}

// Bounds a provider's schema path drops: OpenAI's subset above, and the Google SDK's conversion. With `restate`, each is
// restated in its node's description so the model still reads it; the engine checks it either way.
const NUMBER_AND_COUNT_BOUNDS = [
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "maxLength",
  "minItems",
  "maxItems",
  "uniqueItems",
  "minProperties",
  "maxProperties",
]
const OPENAI_DROPS = [...NUMBER_AND_COUNT_BOUNDS, "minLength"]
const GOOGLE_DROPS = [...NUMBER_AND_COUNT_BOUNDS, "additionalProperties"]

function droppedBounds(model: Provider.Model): readonly string[] {
  if (model.api.npm === "@ai-sdk/openai" || model.api.npm === "@ai-sdk/azure") return OPENAI_DROPS
  if (model.api.npm === "@ai-sdk/google" || model.api.npm === "@ai-sdk/google-vertex") return GOOGLE_DROPS
  return []
}

function restateBounds(node: unknown, keys: readonly string[]): unknown {
  if (!isPlainObject(node)) return node
  const result: JsonRecord = { ...node }
  const said = keys.flatMap((key) => {
    const value = node[key]
    if (value === undefined || (key === "additionalProperties" && value !== false)) return []
    if (key === "uniqueItems" && value !== true) return []
    return [`${key}: ${JSON.stringify(value)}`]
  })
  if (said.length > 0)
    result.description = `${typeof node.description === "string" && node.description ? `${node.description} ` : ""}(${said.join(", ")})`
  const each = (value: unknown) =>
    isPlainObject(value)
      ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, restateBounds(item, keys)]))
      : value
  for (const key of ["properties", "$defs", "definitions"]) if (key in node) result[key] = each(node[key])
  for (const key of ["items", "additionalProperties", "not"])
    if (key in node) result[key] = restateBounds(node[key], keys)
  for (const key of ["anyOf", "oneOf", "allOf"]) {
    const list = node[key]
    if (Array.isArray(list)) result[key] = list.map((item) => restateBounds(item, keys))
  }
  return result
}

export function schema(model: Provider.Model, schema: JSONSchema7, options: { restate?: boolean } = {}): JSONSchema7 {
  if (options.restate) {
    const checked = JsonSchemaCheck.accept(schema)
    if (checked.ok) {
      let structural = false
      const lower = (value: unknown): unknown => {
        if (typeof value === "boolean") {
          structural = true
          // OpenAI cannot take a boolean schema. The exact rule remains in the bounded engine contract below.
          return model.api.npm === "@ai-sdk/openai" || model.api.npm === "@ai-sdk/azure" ? {} : value
        }
        if (!isPlainObject(value)) return value
        const next: JsonRecord = { ...value }
        for (const key of ["properties", "$defs", "definitions"])
          if (isPlainObject(value[key]))
            next[key] = Object.fromEntries(Object.entries(value[key]).map(([name, child]) => [name, lower(child)]))
        for (const key of ["items", "not"]) if (key in value) next[key] = lower(value[key])
        if (isPlainObject(value.additionalProperties)) next.additionalProperties = lower(value.additionalProperties)
        for (const key of ["anyOf", "oneOf", "allOf"]) if (Array.isArray(value[key])) next[key] = value[key].map(lower)
        structural ||= "not" in value || value.nullable === true
        if (value.nullable === true && (model.api.npm === "@ai-sdk/openai" || model.api.npm === "@ai-sdk/azure")) {
          delete next.nullable
          return { anyOf: [next, { type: "null" }] }
        }
        if (typeof value.$ref === "string" && Object.keys(value).some((key) => key !== "$ref")) {
          structural = true
          // Moonshot rejects ref siblings. Keep their conjunction and root definitions instead of deleting them.
          if (model.providerID === "moonshotai" || model.api.id.toLowerCase().includes("kimi")) {
            const { $ref, $defs, definitions, ...siblings } = next
            return { ...($defs ? { $defs } : {}), ...(definitions ? { definitions } : {}), allOf: [{ $ref }, siblings] }
          }
        }
        return next
      }
      schema = lower(schema) as JSONSchema7
      // Some SDK wire formats cannot express not/boolean/ref-sibling rules. Preserve their exact meaning for the
      // model, with at most the already accepted 16 KiB schema, while the engine checks the original on every call.
      if (structural)
        schema.description = `${schema.description ? `${schema.description}\n` : ""}Your response must satisfy this JSON Schema: ${checked.normalized}`
    }
    const dropped = droppedBounds(model)
    if (dropped.length > 0) schema = restateBounds(schema, dropped) as JSONSchema7
  }
  /*
  if (["openai", "azure"].includes(providerID)) {
    if (schema.type === "object" && schema.properties) {
      for (const [key, value] of Object.entries(schema.properties)) {
        if (schema.required?.includes(key)) continue
        schema.properties[key] = {
          anyOf: [
            value as JSONSchema.JSONSchema,
            {
              type: "null",
            },
          ],
        }
      }
    }
  }
  */

  if (model.api.npm === "@ai-sdk/openai" || model.api.npm === "@ai-sdk/azure") {
    schema = sanitizeOpenAISchema(schema) as JSONSchema7
    // Codex also applies lossy compaction above 4 KB; defer that until Vector needs the same schema budget.
  }

  if (model.providerID === "moonshotai" || model.api.id.toLowerCase().includes("kimi")) {
    const sanitizeMoonshot = (obj: unknown): unknown => {
      if (obj === null || typeof obj !== "object") return obj
      if (Array.isArray(obj)) return obj.map(sanitizeMoonshot)
      // Moonshot expands $ref before validation and rejects sibling keywords like description on the same node.
      if ("$ref" in obj && typeof obj.$ref === "string") return { $ref: obj.$ref }
      const result = Object.fromEntries(Object.entries(obj).map(([key, value]) => [key, sanitizeMoonshot(value)]))
      // MFJS does not support tuple-style `items` arrays; it requires one schema object for all array items.
      if (Array.isArray(result.items)) result.items = result.items[0] ?? {}
      return result
    }

    const sanitized = sanitizeMoonshot(schema)
    if (typeof sanitized === "object" && sanitized !== null && !Array.isArray(sanitized)) {
      schema = sanitized
    }
  }

  // Convert integer enums to string enums for Google/Gemini
  if (model.providerID === "google" || model.api.id.includes("gemini")) {
    const isPlainObject = (node: unknown): node is Record<string, any> =>
      typeof node === "object" && node !== null && !Array.isArray(node)
    const hasCombiner = (node: unknown) =>
      isPlainObject(node) && (Array.isArray(node.anyOf) || Array.isArray(node.oneOf) || Array.isArray(node.allOf))
    const hasSchemaIntent = (node: unknown) => {
      if (!isPlainObject(node)) return false
      if (hasCombiner(node)) return true
      return [
        "type",
        "properties",
        "items",
        "prefixItems",
        "enum",
        "const",
        "$ref",
        "additionalProperties",
        "patternProperties",
        "required",
        "not",
        "if",
        "then",
        "else",
      ].some((key) => key in node)
    }

    const sanitizeGemini = (obj: any): any => {
      if (obj === null || typeof obj !== "object") {
        return obj
      }

      if (Array.isArray(obj)) {
        return obj.map(sanitizeGemini)
      }

      const result: any = {}
      for (const [key, value] of Object.entries(obj)) {
        if (key === "enum" && Array.isArray(value)) {
          // Convert all enum values to strings
          result[key] = value.map((v) => String(v))
          // If we have integer type with enum, change type to string
          if (result.type === "integer" || result.type === "number") {
            result.type = "string"
          }
        } else if (typeof value === "object" && value !== null) {
          result[key] = sanitizeGemini(value)
        } else {
          result[key] = value
        }
      }

      // Gemini requires a single `type`, not a JSON Schema type array such as
      // `["number","string"]` (emitted by some MCP servers). Plain `@ai-sdk/google`
      // rewrites these into an `anyOf` of single-type schemas, but OpenAI-compatible
      // transports (e.g. GitHub Copilot proxying to Gemini) forward them verbatim
      // and the backend rejects the array form. Mirror the SDK: split non-null
      // types into `anyOf`, and lift `null` into `nullable`.
      if (Array.isArray(result.type)) {
        const hasNull = result.type.includes("null")
        const nonNull = result.type.filter((entry: unknown) => entry !== "null")
        if (nonNull.length === 0) {
          result.type = "null"
        } else {
          delete result.type
          result.anyOf = nonNull.map((entry: unknown) => ({ type: entry }))
          if (hasNull) result.nullable = true
        }
      }

      // Filter required array to only include fields that exist in properties
      if (result.type === "object" && result.properties && Array.isArray(result.required)) {
        result.required = result.required.filter((field: any) => field in result.properties)
      }

      if (result.type === "array" && !hasCombiner(result)) {
        if (result.items == null) {
          result.items = {}
        }
        // Ensure items has a type only when it's still schema-empty.
        if (isPlainObject(result.items) && !hasSchemaIntent(result.items)) {
          result.items.type = "string"
        }
      }

      // Remove properties/required from non-object types (Gemini rejects these)
      if (result.type && result.type !== "object" && !hasCombiner(result)) {
        delete result.properties
        delete result.required
      }

      return result
    }

    schema = sanitizeGemini(schema)
  }

  return schema
}

export * as ProviderTransform from "./transform"
