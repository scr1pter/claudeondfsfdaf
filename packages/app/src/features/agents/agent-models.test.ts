import { describe, expect, test } from "bun:test"
import { agentProviders, withheldProviders } from "./agent-models"

const model = (npm: string, url = "") => ({ api: { npm, url } })
const provider = (
  id: string,
  source: string,
  models: Record<string, ReturnType<typeof model> & { freeModel?: unknown }>,
  options: Record<string, unknown> = {},
) => ({ id, name: `The ${id}`, source, options, models })

const compatible = "@ai-sdk/openai-compatible"
const connected = [
  provider("anthropic", "api", { opus: model("@ai-sdk/anthropic") }),
  provider("hosted", "config", { own: model(compatible) }, { baseURL: "http://127.0.0.1:11434/v1" }),
  provider("workers", "env", { one: model(compatible, "https://example.test/${CLOUDFLARE_ACCOUNT_ID}/v1") }),
  provider("vector", "custom", { free: { ...model(compatible, "https://example.test"), freeModel: {} } }),
  provider("vector-plan", "custom", { auto: model(compatible, "https://example.test") }),
  // The account's own key: its free models have a route, the others do not.
  provider("openrouter", "api", {
    free: { ...model(compatible, "https://example.test"), freeModel: {} },
    paid: model("@openrouter/ai-sdk-provider", "https://example.test"),
    other: model("@openrouter/ai-sdk-provider", "https://example.test"),
  }),
  provider("google", "api", { gemini: model("@ai-sdk/google") }),
  provider("lakehouse", "api", { one: model(compatible, "https://example.test/${WORKSPACE_HOST}/v1") }),
  provider("unnamed", "config", { one: model(compatible) }),
  // Signed in without a key, alone and beside settings of the person's own.
  provider("openai", "custom", { gpt: model("@ai-sdk/openai") }),
  provider("poe", "config", { gpt: model(compatible, "https://example.test") }, { apiKey: "vector-oauth-dummy-key" }),
]

describe("the models an agent in its own workspace can run", () => {
  test("are those with a route there and a key, or Vector's own", () => {
    expect(agentProviders(connected).map((item) => [item.id, Object.keys(item.models)])).toEqual([
      ["anthropic", ["opus"]],
      ["hosted", ["own"]],
      ["workers", ["one"]],
      ["vector", ["free"]],
      ["vector-plan", ["auto"]],
      ["openrouter", ["free"]],
    ])
  })

  test("leave the rest named, each with why", () => {
    expect(withheldProviders(connected)).toEqual([
      { id: "openrouter", name: "The openrouter", reason: "api", some: 2 },
      { id: "google", name: "The google", reason: "api", some: undefined },
      { id: "lakehouse", name: "The lakehouse", reason: "api", some: undefined },
      { id: "unnamed", name: "The unnamed", reason: "api", some: undefined },
      { id: "openai", name: "The openai", reason: "signIn", some: undefined },
      { id: "poe", name: "The poe", reason: "signIn", some: undefined },
    ])
  })

  test("are found also where a provider names no options", () => {
    const bare = [{ ...provider("anthropic", "api", { opus: model("@ai-sdk/anthropic") }), options: undefined }]
    expect(agentProviders(bare).map((item) => item.id)).toEqual(["anthropic"])
    expect(withheldProviders(bare)).toEqual([])
  })
})

test("a provider listed without settings can run", () => {
  const provider = { id: "acme", name: "Acme", source: "api", models: { large: {} } }
  expect(agentProviders([provider])).toEqual([provider])
  expect(withheldProviders([provider])).toEqual([])
})
