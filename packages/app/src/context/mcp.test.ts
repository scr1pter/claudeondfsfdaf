import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test"
import {
  createVectorClient,
  type McpLocalConfig,
  type McpRemoteConfig,
  type McpStatus,
} from "@vectordevai/sdk/v2/client"
import { addMcp } from "./global-sync/mcp"
import type { useMcpAdd } from "./mcp"

// The real hook runs under a real QueryClient, and its add goes through the real addMcp and SDK client to an engine
// that answers in place of a server. Only the directory sync around them, the language and the toast are replaced.
// Bun resolves solid-js to its server build, which has no reactive owner for the query client's context, so the
// browser builds are used as the plugins dialog's test does.
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)
const browserStore = "solid-js/store/dist/store.js"
const store: typeof import("solid-js/store") = await import(browserStore)
mock.module("solid-js/store", () => store)

const adds: unknown[] = []
const toasts: { variant?: string; title?: string; description?: string }[] = []
const answer: { add: Record<string, McpStatus> } = { add: {} }
const engine = createVectorClient({
  baseUrl: "http://engine.test",
  throwOnError: true,
  fetch: Object.assign(
    async (source: RequestInfo | URL, init?: RequestInit) => {
      const request = source instanceof Request ? source : new Request(source, init)
      const route = `${request.method} ${new URL(request.url).pathname}`
      if (route !== "POST /mcp") throw new Error(`Unexpected request: ${route}`)
      adds.push(await request.json())
      return Response.json(answer.add)
    },
    { preconnect() {} },
  ),
})

let useAdd: typeof useMcpAdd
let query: typeof import("@tanstack/solid-query")

beforeAll(async () => {
  mock.module("@/context/sync", () => ({
    useSync: () => () => ({
      mcp: {
        // As server-sync wires it, with no MCP view open: nothing to refetch, and the status query reads nothing.
        add: (name: string, config: McpLocalConfig | McpRemoteConfig, secrets?: Record<string, string>) =>
          addMcp({ mcp: engine.mcp, name, config, secrets, refresh: async () => undefined, status: () => undefined }),
      },
    }),
  }))
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/utils/toast", () => ({
    showToast: (options: { variant?: string; title?: string; description?: string }) => toasts.push(options),
  }))
  query = await import("@tanstack/solid-query")
  useAdd = (await import("./mcp")).useMcpAdd
})

afterAll(() => {
  mock.restore()
})

function mount() {
  const client = new query.QueryClient()
  return solid.createRoot((dispose) => {
    let add!: ReturnType<typeof useMcpAdd>
    solid.createComponent(query.QueryClientProvider, {
      client,
      get children() {
        add = useAdd()
        return undefined
      },
    })
    return { add, dispose }
  })
}

const github: McpRemoteConfig = {
  type: "remote",
  url: "https://api.githubcopilot.com/mcp/",
  enabled: true,
  headers: { Authorization: "Bearer {vault:token}" },
}

describe("useMcpAdd", () => {
  test("hands a plugin's credentials to the engine along with its config", async () => {
    adds.length = 0
    answer.add = { github: { status: "connected" } }
    const view = mount()
    try {
      await view.add.mutateAsync({ name: "github", config: github, secrets: { token: "ghp_example" } })
      expect(adds).toEqual([{ name: "github", config: github, secrets: { token: "ghp_example" } }])
    } finally {
      view.dispose()
    }
  })

  test("shows the engine's reason when it refuses the server", async () => {
    toasts.length = 0
    // The engine stores nothing for a refused server, so its answer is the only place the reason is.
    answer.add = {
      x: { status: "failed", error: "MCP remote URLs must use HTTPS (HTTP only on your own machine or network)." },
    }
    const view = mount()
    try {
      await view.add.mutateAsync({ name: "x", config: { type: "remote", url: "http://example.com/mcp" } })
      expect(toasts).toEqual([
        {
          variant: "error",
          title: "MCP not connected",
          description: "MCP remote URLs must use HTTPS (HTTP only on your own machine or network).",
        },
      ])
    } finally {
      view.dispose()
    }
  })
})
