import { freeModelsLimitMessage, freeModelsLimitNotice } from "@vectordevai/core/free-model-choice"
export type ConfigInvalidError = {
  name: "ConfigInvalidError"
  data: {
    path?: string
    message?: string
    issues?: Array<{ message: string; path: string[] }>
  }
}

export type ProviderModelNotFoundError = {
  name: "ProviderModelNotFoundError"
  data: {
    providerID: string
    modelID: string
    suggestions?: string[]
  }
}

type Translator = (key: string, vars?: Record<string, string | number>) => string

function tr(translator: Translator | undefined, key: string, text: string, vars?: Record<string, string | number>) {
  if (!translator) return text
  const out = translator(key, vars)
  if (!out || out === key) return text
  return out
}

export function formatServerError(error: unknown, translate?: Translator, fallback?: string) {
  const unwrapped = unwrapNamedError(error)
  const limit = freeModelsLimitNotice(unwrapped)
  if (limit) return freeModelsLimitMessage(limit)
  if (isConfigInvalidErrorLike(unwrapped)) return parseReadableConfigInvalidError(unwrapped, translate)
  if (isProviderModelNotFoundErrorLike(unwrapped)) return parseReadableProviderModelNotFoundError(unwrapped, translate)
  const structured = structuredMessage(unwrapped)
  if (structured) return formatWorkspaceFailure(structured)
  if (error instanceof Error && error.message) return error.message
  if (typeof error === "string" && error) return error
  if (fallback) return fallback
  return tr(translate, "error.chain.unknown", "Unknown error")
}

function structuredMessage(error: unknown) {
  if (typeof error !== "object" || error === null) return
  if (!("data" in error)) return
  const data = error.data
  if (typeof data !== "object" || data === null || !("message" in data)) return
  if (typeof data.message !== "string") return
  return data.message.trim() || undefined
}

export function formatWorkspaceFailure(message: string) {
  if (!message.includes("FileSystem.realPath")) return message
  const path = message.match(/FileSystem\.realPath\s*\(([^)]+)\)/)?.[1]
  if (!path) return "The repository folder is unavailable. Reopen an existing repository folder."
  return `The repository folder is unavailable: ${path}. Reopen the repository from its existing folder.`
}

/** The error the engine answered with, which the client wraps in an Error of its own. */
export function unwrapNamedError(error: unknown): unknown {
  if (error instanceof Error && error.cause && typeof error.cause === "object" && "body" in error.cause) {
    return (error.cause as Record<string, unknown>).body
  }
  return error
}

// Client-synthesized session not-found errors share one constructor and
// predicate so the message contract cannot drift between the sync store
// (server-session.ts), the route lineage (session-lineage.ts), and the
// not-found fallback matching (session.tsx).
const sessionNotFoundMessage = (sessionID: string) => `Session not found: ${sessionID}`

export function sessionNotFoundError(sessionID: string) {
  return new Error(sessionNotFoundMessage(sessionID))
}

/** The server was busy or away. Any other answer stays the same when it is asked again. */
export function isPassingError(error: unknown) {
  if (error instanceof Error && error.message.startsWith(sessionNotFoundMessage(""))) return false
  const cause = error instanceof Error ? error.cause : undefined
  if (typeof cause !== "object" || cause === null || !("status" in cause)) return true
  return typeof cause.status !== "number" || cause.status >= 500 || cause.status === 408 || cause.status === 429
}

/** The engine answered and says what is wrong. A server that is away, or a proxy before it, gives no such words. */
export function isEngineError(error: unknown) {
  const body = unwrapNamedError(error)
  if (structuredMessage(body) !== undefined) return true
  if (typeof body !== "object" || body === null || isPassingError(error)) return false
  return "_tag" in body || ("name" in body && "data" in body)
}

/** The folder the request was for is not there, as after an agent was merged. Asking again gets the same answer. */
export function isFolderGoneError(error: unknown) {
  const body = unwrapNamedError(error)
  return typeof body === "object" && body !== null && "name" in body && body.name === "DirectoryUnavailableError"
}

export function isLocalSessionNotFoundError(error: unknown, sessionID: string) {
  return error instanceof Error && error.message === sessionNotFoundMessage(sessionID)
}

export function isSessionNotFoundError(error: unknown, sessionID: string) {
  const unwrapped = unwrapNamedError(error)
  if (typeof unwrapped !== "object" || unwrapped === null) return false
  const value = unwrapped as Record<string, unknown>
  return value._tag === "SessionNotFoundError" && value.sessionID === sessionID
}

function isConfigInvalidErrorLike(error: unknown): error is ConfigInvalidError {
  if (typeof error !== "object" || error === null) return false
  const o = error as Record<string, unknown>
  return o.name === "ConfigInvalidError" && typeof o.data === "object" && o.data !== null
}

function isProviderModelNotFoundErrorLike(error: unknown): error is ProviderModelNotFoundError {
  if (typeof error !== "object" || error === null) return false
  const o = error as Record<string, unknown>
  return o.name === "ProviderModelNotFoundError" && typeof o.data === "object" && o.data !== null
}

export function parseReadableConfigInvalidError(errorInput: ConfigInvalidError, translator?: Translator) {
  const file = errorInput.data.path && errorInput.data.path !== "config" ? errorInput.data.path : "config"
  const detail = errorInput.data.message?.trim() ?? ""
  const issues = (errorInput.data.issues ?? [])
    .map((issue) => {
      const msg = issue.message.trim()
      if (!issue.path.length) return msg
      return `${issue.path.join(".")}: ${msg}`
    })
    .filter(Boolean)
  const msg = issues.length ? issues.join("\n") : detail
  if (!msg) return tr(translator, "error.chain.configInvalid", `Config file at ${file} is invalid`, { path: file })
  return tr(translator, "error.chain.configInvalidWithMessage", `Config file at ${file} is invalid: ${msg}`, {
    path: file,
    message: msg,
  })
}

function parseReadableProviderModelNotFoundError(errorInput: ProviderModelNotFoundError, translator?: Translator) {
  const p = errorInput.data.providerID.trim()
  const m = errorInput.data.modelID.trim()
  const list = (errorInput.data.suggestions ?? []).map((v) => v.trim()).filter(Boolean)
  const body = tr(translator, "error.chain.modelNotFound", `Model not found: ${p}/${m}`, { provider: p, model: m })
  const tail = tr(translator, "error.chain.checkConfig", "Check your config (vector.json) provider/model names")
  if (list.length) {
    const suggestions = list.slice(0, 5).join(", ")
    return [body, tr(translator, "error.chain.didYouMean", `Did you mean: ${suggestions}`, { suggestions }), tail].join(
      "\n",
    )
  }
  return [body, tail].join("\n")
}
