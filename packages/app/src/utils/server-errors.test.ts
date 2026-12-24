import { describe, expect, test } from "bun:test"
import type { SessionNotFoundError } from "@vectordevai/sdk/v2/client"
import type { ConfigInvalidError, ProviderModelNotFoundError } from "./server-errors"
import {
  formatServerError,
  formatWorkspaceFailure,
  isEngineError,
  isPassingError,
  isSessionNotFoundError,
  parseReadableConfigInvalidError,
  sessionNotFoundError,
} from "./server-errors"

function fill(text: string, vars?: Record<string, string | number>) {
  if (!vars) return text
  return text.replace(/{{\s*(\w+)\s*}}/g, (_, key: string) => {
    const value = vars[key]
    if (value === undefined) return ""
    return String(value)
  })
}

function useLanguageMock() {
  const dict: Record<string, string> = {
    "error.chain.unknown": "Erro desconhecido",
    "error.chain.configInvalid": "Arquivo de config em {{path}} invalido",
    "error.chain.configInvalidWithMessage": "Arquivo de config em {{path}} invalido: {{message}}",
    "error.chain.modelNotFound": "Modelo nao encontrado: {{provider}}/{{model}}",
    "error.chain.didYouMean": "Voce quis dizer: {{suggestions}}",
    "error.chain.checkConfig": "Revise provider/model no config",
  }
  return {
    t(key: string, vars?: Record<string, string | number>) {
      const text = dict[key]
      if (!text) return key
      return fill(text, vars)
    },
  }
}

const language = useLanguageMock()

describe("parseReadableConfigInvalidError", () => {
  test("formats issues with file path", () => {
    const error = {
      name: "ConfigInvalidError",
      data: {
        path: "vector.config.ts",
        issues: [
          { path: ["settings", "host"], message: "Required" },
          { path: ["mode"], message: "Invalid" },
        ],
      },
    } satisfies ConfigInvalidError

    const result = parseReadableConfigInvalidError(error, language.t)

    expect(result).toBe(
      ["Arquivo de config em vector.config.ts invalido: settings.host: Required", "mode: Invalid"].join("\n"),
    )
  })

  test("uses trimmed message when issues are missing", () => {
    const error = {
      name: "ConfigInvalidError",
      data: {
        path: "config",
        message: "  Bad value  ",
      },
    } satisfies ConfigInvalidError

    const result = parseReadableConfigInvalidError(error, language.t)

    expect(result).toBe("Arquivo de config em config invalido: Bad value")
  })
})

describe("formatServerError", () => {
  test("formats config invalid errors", () => {
    const error = {
      name: "ConfigInvalidError",
      data: {
        message: "Missing host",
      },
    } satisfies ConfigInvalidError

    const result = formatServerError(error, language.t)

    expect(result).toBe("Arquivo de config em config invalido: Missing host")
  })

  test("returns error messages", () => {
    expect(formatServerError(new Error("Request failed with status 503"), language.t)).toBe(
      "Request failed with status 503",
    )
  })

  test("returns provided string errors", () => {
    expect(formatServerError("Failed to connect to server", language.t)).toBe("Failed to connect to server")
  })

  test("uses translated unknown fallback", () => {
    expect(formatServerError(0, language.t)).toBe("Erro desconhecido")
  })

  test("falls back for unknown error objects and names", () => {
    expect(formatServerError({ name: "ServerTimeoutError", data: { seconds: 30 } }, language.t)).toBe(
      "Erro desconhecido",
    )
  })

  test("formats structured session errors", () => {
    expect(formatServerError({ name: "UnknownError", data: { message: "Provider request failed" } }, language.t)).toBe(
      "Provider request failed",
    )
  })

  test("explains stale repository folders", () => {
    expect(
      formatWorkspaceFailure(
        "NotFound: FileSystem.realPath (/Users/person/Missing Project) at packages/engine/src/file.ts",
      ),
    ).toBe(
      "The repository folder is unavailable: /Users/person/Missing Project. Reopen the repository from its existing folder.",
    )
  })

  test("formats provider model errors using provider/model", () => {
    const error = {
      name: "ProviderModelNotFoundError",
      data: {
        providerID: "openai",
        modelID: "gpt-4.1",
      },
    } satisfies ProviderModelNotFoundError

    expect(formatServerError(error, language.t)).toBe(
      ["Modelo nao encontrado: openai/gpt-4.1", "Revise provider/model no config"].join("\n"),
    )
  })

  test("formats provider model suggestions", () => {
    const error = {
      name: "ProviderModelNotFoundError",
      data: {
        providerID: "x",
        modelID: "y",
        suggestions: ["x/y2", "x/y3"],
      },
    } satisfies ProviderModelNotFoundError

    expect(formatServerError(error, language.t)).toBe(
      ["Modelo nao encontrado: x/y", "Voce quis dizer: x/y2, x/y3", "Revise provider/model no config"].join("\n"),
    )
  })

  test("unwraps SDK-wrapped errors from cause.body", () => {
    const body = {
      name: "ConfigInvalidError",
      data: {
        message: "Missing host",
      },
    } satisfies ConfigInvalidError

    const wrapped = new Error("ConfigInvalidError", { cause: { body, status: 400 } })

    expect(formatServerError(wrapped, language.t)).toBe("Arquivo de config em config invalido: Missing host")
  })
})

describe("isSessionNotFoundError", () => {
  test("matches an SDK-wrapped error for the requested session", () => {
    const body = {
      _tag: "SessionNotFoundError",
      sessionID: "ses_missing",
      message: "Session not found",
    } satisfies SessionNotFoundError

    expect(isSessionNotFoundError(new Error(body.message, { cause: { body, status: 404 } }), body.sessionID)).toBe(true)
  })

  test("rejects errors for other sessions and other 404 responses", () => {
    const body = {
      _tag: "SessionNotFoundError",
      sessionID: "ses_parent",
      message: "Session not found",
    } satisfies SessionNotFoundError

    expect(isSessionNotFoundError(new Error(body.message, { cause: { body, status: 404 } }), "ses_tab")).toBe(false)
    expect(
      isSessionNotFoundError(
        new Error("Provider not found", {
          cause: { body: { _tag: "ProviderNotFoundError", providerID: "missing" }, status: 404 },
        }),
        "ses_tab",
      ),
    ).toBe(false)
  })
})

test("only a server that was busy or away is worth asking again", () => {
  const answer = (status: number) => new Error("Failed", { cause: { body: {}, status } })
  expect([500, 503, 429, 408].map((status) => isPassingError(answer(status)))).toEqual([true, true, true, true])
  expect([400, 401, 403, 404].map((status) => isPassingError(answer(status)))).toEqual([false, false, false, false])
  expect(isPassingError(new TypeError("Failed to fetch"))).toBe(true)
  expect(isPassingError(sessionNotFoundError("ses_gone"))).toBe(false)
})

test("only an answer with the engine's own words is an error of the engine", () => {
  const damaged = { name: "UnknownError", data: { message: "The session file is damaged." } }
  expect(isEngineError(damaged)).toBe(true)
  expect(isEngineError(new Error("damaged", { cause: { body: damaged, status: 500 } }))).toBe(true)
  // A settings file with a wrong value is told by its issues, a refusal by its tag. Neither has words of its own.
  const settings = { name: "ConfigInvalidError", data: { path: "/vector.json", issues: [] } }
  expect(isEngineError(new Error("settings", { cause: { body: settings, status: 400 } }))).toBe(true)
  const refused = { _tag: "ForbiddenError", message: "Not yours" }
  expect(isEngineError(new Error("refused", { cause: { body: refused, status: 403 } }))).toBe(true)
  expect(isEngineError(new Error("busy", { cause: { body: refused, status: 503 } }))).toBe(false)
  expect(isEngineError(new Error("{}", { cause: { body: {}, status: 500 } }))).toBe(false)
  expect(isEngineError(new Error("Bad Gateway", { cause: { body: "<html>", status: 502 } }))).toBe(false)
  expect(isEngineError(new TypeError("Failed to fetch"))).toBe(false)
})

// Owner's wording review, 23 October 2026: a per-minute limit is not free tokens running out.
test("a per-minute free-model limit says when to try again, never that more free tokens are available", () => {
  const text = formatServerError({
    name: "FreeModelsLimitError",
    data: { reason: "user_minute", resetAt: 1893542400000, message: "raw proxy debug" },
  })
  expect(text).toStartWith("Give the free models provided by Vector a moment. Try again at")
  expect(text).toContain("2030")
  expect(text).not.toMatch(/more free tokens|raw proxy debug/i)
})

test("free-model quota notifications hide upstream text, say when more free tokens are available and offer the user's own keys", () => {
  const text = formatServerError({
    name: "FreeModelsLimitError",
    data: { reason: "shared_daily", resetAt: 1893542400000, message: "raw proxy debug" },
  })
  expect(text).toStartWith("Free tokens have run out for today. More free tokens are available at")
  // Owner, 23 October 2026: never an allowance, and never shared with other people.
  expect(text).not.toMatch(/allowance|\bshared\b|\bpool(?:ed)?\b/i)
  expect(text).toContain("2030")
  // The owner's decision of 17 October 2026: never point to an OpenRouter account of the user's own.
  expect(text).toContain("add your own provider key in Settings → Providers")
  expect(text).not.toMatch(/openrouter/i)
  expect(text).not.toContain("raw proxy debug")
})
