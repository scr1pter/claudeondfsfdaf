import { describe, expect, test } from "bun:test"
import { resolveTemplate } from "@solid-primitives/i18n"
import { createVectorClient } from "@vectordevai/sdk/v2/client"
import { dict } from "@/i18n/en"
import { disconnectProvider } from "./provider-disconnect"

const t = (key: keyof typeof dict, params?: Record<string, string | number | boolean>) =>
  resolveTemplate(dict[key], params)

// A server that keeps a saved key for some providers and records what Disconnect asked of it.
function server(saved: readonly string[]) {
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
      configured: false,
      env: ["OPENAI_API_KEY"],
      t,
    })
    expect(fixture.requests).toEqual(["DELETE /auth/openai", "POST /global/dispose"])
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
      configured: true,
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
      configured: true,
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

  // The engine reports a provider with a config entry as from the config even when an environment variable holds its
  // key, and removing the entry then leaves it listed from the environment. The notice names the variables and does
  // not promise that removing the entry disconnects it.
  test("a config provider whose key may come from the environment names the variables too", async () => {
    const fixture = server([])
    const notice = await disconnectProvider({
      client: fixture.client,
      providerID: "google-vertex",
      name: "Vertex",
      configured: true,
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
