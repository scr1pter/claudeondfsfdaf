import { afterEach, beforeEach, expect, test } from "bun:test"
import { MutationObserver, onlineManager } from "@tanstack/solid-query"
import { createVectorClient } from "@vectordevai/sdk/v2/client"
import { loadCommandsQuery } from "@/context/global-sync/bootstrap"
import { createQueryClient } from "./query-client"
import { ServerScope } from "./server-scope"

// An engine on this computer, which answers whether or not this computer has a network.
function engine() {
  const requests: string[] = []
  const client = createVectorClient({
    baseUrl: "http://127.0.0.1:4096",
    throwOnError: true,
    fetch: Object.assign(
      async (source: RequestInfo | URL, init?: RequestInit) => {
        const request = source instanceof Request ? source : new Request(source, init)
        const route = `${request.method} ${new URL(request.url).pathname}`
        requests.push(route)
        if (route === "GET /command") return Response.json([{ name: "deploy", template: "Deploy", hints: [] }])
        return Response.json({})
      },
      { preconnect() {} },
    ),
  })
  return { client, requests }
}

const settled = <T>(work: Promise<T>) =>
  Promise.race([work, new Promise<"held back">((resolve) => setTimeout(() => resolve("held back"), 200))])

beforeEach(() => onlineManager.setOnline(false))
afterEach(() => onlineManager.setOnline(true))

test("a save reaches the engine at once without a network, and is not sent again when the network returns", async () => {
  const { client, requests } = engine()
  const save = new MutationObserver(createQueryClient(), {
    mutationFn: () => client.global.config.update({ config: { permission: { webfetch: "deny" } } }),
  })
  expect(await settled(save.mutate())).not.toBe("held back")
  expect(requests).toEqual(["PATCH /global/config"])
  onlineManager.setOnline(true)
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(requests).toEqual(["PATCH /global/config"])
})

test("a repository opened without a network gets its commands", async () => {
  const { client } = engine()
  const read = createQueryClient().fetchQuery(loadCommandsQuery(ServerScope.local, "/project", client))
  expect(await settled(read)).toMatchObject([{ name: "deploy" }])
})
