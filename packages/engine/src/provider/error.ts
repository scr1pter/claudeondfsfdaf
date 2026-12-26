import { APICallError } from "ai"
import { STATUS_CODES } from "http"
import { iife } from "@/util/iife"
import type { ProviderV2 } from "@vectordevai/core/provider"
import { isContextOverflow } from "@vectordevai/llm"
import { FreeModelsLimitError } from "@vectordevai/schema/free-model"
import { ModelPlans } from "@vectordevai/core/model-plans"
import { ResponseStreamError } from "./response-stall"

export { ResponseStreamError } from "./response-stall"

export class HeaderTimeoutError extends Error {
  public override readonly name = "ProviderHeaderTimeoutError"

  constructor(public readonly ms: number) {
    super(`Provider response headers timed out after ${ms}ms`)
  }
}

export function unwrapTypedError(error: unknown): unknown {
  const seen = new Set<unknown>()
  // The SDK wraps response-body failures in APICallError. Recover only Vector's
  // typed errors; ordinary provider failures must retain their HTTP metadata.
  for (let current = error; APICallError.isInstance(current) && !seen.has(current); current = current.cause) {
    seen.add(current)
    if (
      current.cause instanceof HeaderTimeoutError ||
      current.cause instanceof ResponseStreamError ||
      current.cause instanceof FreeModelsLimitError
    )
      return current.cause
  }
  return error
}

function isOpenAiErrorRetryable(e: APICallError) {
  const status = e.statusCode
  if (!status) return e.isRetryable
  // openai sometimes returns 404 for models that are actually available, but one it says it retired stays gone
  return (status === 404 && !/\bhas been (deprecated|retired|shut down)\b/i.test(e.message)) || e.isRetryable
}

// Providers not reliably handled in this function:
// - z.ai: can accept overflow silently (needs token-count/context-window checks)
function message(providerID: ProviderV2.ID, e: APICallError) {
  return iife(() => {
    const msg = e.message
    if (msg === "") {
      if (e.responseBody) return e.responseBody
      if (e.statusCode) {
        const err = STATUS_CODES[e.statusCode]
        if (err) return err
      }
      return "Unknown error"
    }

    if (!e.responseBody || (e.statusCode && msg !== STATUS_CODES[e.statusCode])) {
      return msg
    }

    try {
      const body = JSON.parse(e.responseBody)
      // try to extract common error message fields
      const errMsg = body.message || body.error || body.error?.message
      if (errMsg && typeof errMsg === "string") {
        return `${msg}: ${errMsg}`
      }
    } catch {}

    // If responseBody is HTML (e.g. from a gateway or proxy error page),
    // provide a human-readable message instead of dumping raw markup
    if (/^\s*<!doctype|^\s*<html/i.test(e.responseBody)) {
      if (e.statusCode === 401) {
        return "Unauthorized: request was blocked by a gateway or proxy. Your authentication token may be missing or expired — try running `vector auth login <your provider URL>` to re-authenticate."
      }
      if (e.statusCode === 403) {
        return "Forbidden: request was blocked by a gateway or proxy. You may not have permission to access this resource — check your account and provider settings."
      }
      return msg
    }

    return `${msg}: ${e.responseBody}`
  }).trim()
}

function json(input: unknown) {
  if (typeof input === "string") {
    try {
      const result = JSON.parse(input)
      if (result && typeof result === "object") return result
      return undefined
    } catch {
      return undefined
    }
  }
  if (typeof input === "object" && input !== null) {
    return input
  }
  return undefined
}

export type ParsedStreamError =
  | {
      type: "context_overflow"
      message: string
      responseBody: string
    }
  | {
      type: "api_error"
      message: string
      isRetryable: boolean
      responseBody: string
    }

export function parseStreamError(input: unknown): ParsedStreamError | undefined {
  const raw = json(input)
  const body = typeof raw?.message === "string" ? (json(raw.message) ?? raw) : raw
  if (!body) return

  const responseBody = JSON.stringify(body)
  if (body.type !== "error") return

  switch (body?.error?.code) {
    case "context_length_exceeded":
      return {
        type: "context_overflow",
        message: "Input exceeds context window of this model",
        responseBody,
      }
    case "insufficient_quota":
      return {
        type: "api_error",
        message: "Quota exceeded. Check your plan and billing details.",
        isRetryable: false,
        responseBody,
      }
    case "usage_not_included":
      return {
        type: "api_error",
        message: "To use Codex with your ChatGPT plan, upgrade to Plus: https://chatgpt.com/explore/plus.",
        isRetryable: false,
        responseBody,
      }
    case "invalid_prompt":
      return {
        type: "api_error",
        message: typeof body?.error?.message === "string" ? body?.error?.message : "Invalid prompt.",
        isRetryable: false,
        responseBody,
      }
    case "server_is_overloaded":
    case "server_error":
      return {
        type: "api_error",
        message: typeof body?.error?.message === "string" ? body?.error?.message : "Server error.",
        isRetryable: true,
        responseBody,
      }
  }
}

export type ParsedAPICallError =
  | {
      type: "context_overflow"
      message: string
      responseBody?: string
    }
  | {
      type: "api_error"
      message: string
      statusCode?: number
      isRetryable: boolean
      responseHeaders?: Record<string, string>
      responseBody?: string
      metadata?: Record<string, string>
    }

export function parseAPICallError(input: { providerID: ProviderV2.ID; error: APICallError }): ParsedAPICallError {
  const m = message(input.providerID, input.error)
  const body = json(input.error.responseBody)
  const codium = input.providerID === ModelPlans.PROVIDER_ID
  if (
    isContextOverflow(m) ||
    input.error.statusCode === 413 ||
    body?.error?.code === "context_length_exceeded" ||
    (codium && ModelPlans.contextFailure(input.error.responseBody))
  ) {
    return {
      type: "context_overflow",
      message: m,
      responseBody: input.error.responseBody,
    }
  }

  const failure = codium ? ModelPlans.gatewayFailure(input.error.statusCode, input.error.responseBody) : undefined
  // A temporary Codium answer (busy, renewing, waiting for the account's other requests, short capacity) is retried
  // after its retry-after, with no purchase prompt.
  if (failure?.retry)
    return {
      type: "api_error",
      message: failure.message,
      statusCode: input.error.statusCode,
      isRetryable: true,
      responseHeaders: input.error.responseHeaders,
      responseBody: input.error.responseBody,
      metadata: { code: failure.code },
    }
  // Every other Codium answer is final (§4.10). The app reads metadata.codium to offer the matching action, and
  // retries skip these errors.
  if (failure)
    return {
      type: "api_error",
      message: failure.message,
      statusCode: input.error.statusCode,
      isRetryable: false,
      responseBody: input.error.responseBody,
      metadata: { codium: failure.action ?? "unavailable", kind: failure.kind, code: failure.code },
    }
  const metadata = input.error.url ? { url: input.error.url } : undefined
  return {
    type: "api_error",
    message: m,
    statusCode: input.error.statusCode,
    isRetryable: input.providerID.startsWith("openai") ? isOpenAiErrorRetryable(input.error) : input.error.isRetryable,
    responseHeaders: input.error.responseHeaders,
    responseBody: input.error.responseBody,
    metadata,
  }
}

/**
 * Whether the provider refused a request for its signed thoughts. The newer models of Anthropic take a thought back
 * only behind exactly the system prompt, the tools and the messages it was written behind, and refuse the request once
 * any of them changed: after a summary, for another agent, with an old output cleared. Anthropic asks to look for these
 * words alone, since the rest of the sentence can change. The status says little: it is 400, but a proxy passes the
 * words on inside a body of its own, and an error inside the stream comes with none or with one the SDK made up.
 */
export function refusesThoughts(error: { message: string; responseBody?: string }) {
  return /bound to a different conversation/i.test(`${error.message}\n${error.responseBody}`)
}

export * as ProviderError from "./error"
