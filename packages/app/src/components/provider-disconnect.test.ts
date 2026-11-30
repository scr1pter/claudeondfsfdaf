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
      t,
    })
    expect(fixture.requests).toEqual(["GET /auth/anthropic", "DELETE /auth/anthropic", "POST /global/dispose"])
    expect(notice).toEqual({
      variant: "success",
      title: "Removed your saved Anthropic key",
      description:
        "Anthropic stays listed while your config file has provider.anthropic. Remove that entry to disconnect it.",
    })
  })

  test("a provider set up only in the config file is left alone, and the notice says where it comes from", async () => {
    const fixture = server([])
    const notice = await disconnectProvider({
      client: fixture.client,
      providerID: "anthropic",
      name: "Anthropic",
      configured: true,
      t,
    })
    expect(fixture.requests).toEqual(["GET /auth/anthropic"])
    expect(notice).toEqual({
      variant: undefined,
      title: "Anthropic is set up in your config file",
      description:
        "Anthropic stays listed while your config file has provider.anthropic. Remove that entry to disconnect it.",
    })
  })
})
