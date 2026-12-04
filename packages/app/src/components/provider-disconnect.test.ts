import { describe, expect, test } from "bun:test"
import { resolveTemplate } from "@solid-primitives/i18n"
import { createVectorClient } from "@vectordevai/sdk/v2/client"
import { dict } from "@/i18n/en"
import { disconnectProvider } from "./provider-disconnect"

const t = (key: keyof typeof dict, params?: Record<string, string | number | boolean>) =>
  resolveTemplate(dict[key], params)

// A server that keeps a saved key for some providers and records what Disconnect asked of it. `connected` is what it
// lists as connected once a key is removed and it reloads.
function server(saved: readonly string[], connected: readonly string[] = []) {
  const requests: string[] = []
  const client = createVectorClient({
    baseUrl: "http://fixture.test",
    throwOnError: true,
    fetch: Object.assign(
      async (source: RequestInfo | URL, init?: RequestInit) => {
        const request = source instanceof Request ? source : new Request(source, init)
        const pathname = new URL(request.url).pathname
        requests.push(`${request.method} ${pathname}`)
        if (pathname.startsWith("/auth/") && request.method === "GET")
          return Response.json(saved.includes(pathname.slice("/auth/".length)))
        if (pathname.startsWith("/auth/") && request.method === "DELETE") return Response.json(true)
        if (pathname === "/global/dispose") return Response.json(true)
        if (pathname === "/provider") return Response.json({ all: [], default: {}, connected })
        throw new Error(`Unexpected request: ${request.method} ${pathname}`)
      },
      { preconnect() {} },
    ),
  })
  return { client, requests }
}

describe("disconnectProvider", () => {
  test("a provider connected with a saved key loses the key and its models", async () => {
    const fixture = server(["openai"])
    const notice = await disconnectProvider({
      client: fixture.client,
      providerID: "openai",
      name: "OpenAI",
      source: "api",
      env: ["OPENAI_API_KEY"],
      t,
    })
    expect(fixture.requests).toEqual(["DELETE /auth/openai", "POST /global/dispose", "GET /provider"])
    expect(notice).toEqual({
      variant: "success",
      title: "OpenAI disconnected",
      description: "OpenAI models are no longer available.",
    })
  })

  test("a provider set up in the config file loses its saved key but is not called disconnected", async () => {
    const fixture = server(["anthropic"])
    const notice = await disconnectProvider({
      client: fixture.client,
      providerID: "anthropic",
      name: "Anthropic",
      source: "config",
      env: ["ANTHROPIC_API_KEY"],
      t,
    })
    expect(fixture.requests).toEqual(["GET /auth/anthropic", "DELETE /auth/anthropic", "POST /global/dispose"])
    expect(notice).toEqual({
      variant: "success",
      title: "Removed your saved Anthropic key",
      description:
        "Anthropic stays listed while your config file has provider.anthropic or an environment variable it reads is set, such as ANTHROPIC_API_KEY.",
    })
  })

  test("a provider set up only in the config file is left alone, and the notice says where it comes from", async () => {
    const fixture = server([])
    const notice = await disconnectProvider({
      client: fixture.client,
      providerID: "local-gateway",
      name: "Local gateway",
      source: "config",
      env: [],
      t,
    })
    expect(fixture.requests).toEqual(["GET /auth/local-gateway"])
    expect(notice).toEqual({
      variant: undefined,
      title: "Local gateway is set up in your config file",
      description: "Local gateway stays listed while your config file has provider.local-gateway.",
    })
  })

  // A provider Vector found on this computer (source "custom"), such as one signed in with the provider's own tools,
  // has no saved key to remove, so nothing is removed and it is not called disconnected.
  test("a provider found on this computer with no saved key is left alone, and the notice says why", async () => {
    const fixture = server([])
    const notice = await disconnectProvider({
      client: fixture.client,
      providerID: "amazon-bedrock",
      name: "Amazon Bedrock",
      source: "custom",
      env: ["AWS_PROFILE", "AWS_ACCESS_KEY_ID"],
      t,
    })
    expect(fixture.requests).toEqual(["GET /auth/amazon-bedrock"])
    expect(notice).toEqual({
      variant: undefined,
      title: "Amazon Bedrock is set up on this computer",
      description:
        "Amazon Bedrock stays listed while Vector finds its credentials on this computer, such as an environment variable it reads: AWS_PROFILE, AWS_ACCESS_KEY_ID.",
    })
  })

  test("a provider found on this computer loses its saved key, and stays listed when its credentials remain", async () => {
    const fixture = server(["amazon-bedrock"], ["amazon-bedrock"])
    const notice = await disconnectProvider({
      client: fixture.client,
      providerID: "amazon-bedrock",
      name: "Amazon Bedrock",
      source: "custom",
      env: [],
      t,
    })
    expect(fixture.requests).toEqual([
      "GET /auth/amazon-bedrock",
      "DELETE /auth/amazon-bedrock",
      "POST /global/dispose",
      "GET /provider",
    ])
    expect(notice).toEqual({
      variant: "success",
      title: "Removed your saved Amazon Bedrock key",
      description: "Amazon Bedrock stays listed while Vector finds its credentials on this computer.",
    })
  })

  test("a provider found on this computer is disconnected once its saved key was all that connected it", async () => {
    const fixture = server(["github-copilot"], [])
    const notice = await disconnectProvider({
      client: fixture.client,
      providerID: "github-copilot",
      name: "GitHub Copilot",
      source: "custom",
      env: [],
      t,
    })
    expect(fixture.requests).toEqual([
      "GET /auth/github-copilot",
      "DELETE /auth/github-copilot",
      "POST /global/dispose",
      "GET /provider",
    ])
    expect(notice).toEqual({
      variant: "success",
      title: "GitHub Copilot disconnected",
      description: "GitHub Copilot models are no longer available.",
    })
  })

  // A saved key the engine also finds in an environment variable leaves the provider listed after the key is removed.
  test("a provider with a saved key that stays listed after removal is not called disconnected", async () => {
    const fixture = server(["openai"], ["openai"])
    const notice = await disconnectProvider({
      client: fixture.client,
      providerID: "openai",
      name: "OpenAI",
      source: "api",
      env: ["OPENAI_API_KEY"],
      t,
    })
    expect(notice).toEqual({
      variant: "success",
      title: "Removed your saved OpenAI key",
      description:
        "OpenAI stays listed while Vector finds its credentials on this computer, such as an environment variable it reads: OPENAI_API_KEY.",
    })
  })

  // The engine reports a provider with a config entry as from the config even when an environment variable holds its
  // key, and removing the entry then leaves it listed from the environment. The notice names the variables and does
  // not promise that removing the entry disconnects it.
  test("a config provider whose key may come from the environment names the variables too", async () => {
    const fixture = server([])
    const notice = await disconnectProvider({
      client: fixture.client,
      providerID: "google-vertex",
      name: "Vertex",
      source: "config",
      env: ["GOOGLE_CLOUD_PROJECT", "GOOGLE_VERTEX_PROJECT"],
      t,
    })
    expect(fixture.requests).toEqual(["GET /auth/google-vertex"])
    expect(notice).toEqual({
      variant: undefined,
      title: "Vertex is set up in your config file",
      description:
        "Vertex stays listed while your config file has provider.google-vertex or an environment variable it reads is set, such as GOOGLE_CLOUD_PROJECT, GOOGLE_VERTEX_PROJECT.",
    })
    expect(notice.description).not.toContain("disconnect")
  })
})
