import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test"
import type { McpRemoteConfig, McpStatus } from "@vectordevai/sdk/v2/client"
import type { useMcpAdd } from "./mcp"

// The real hook runs under a real QueryClient. Only what it calls out to is replaced: the directory sync it hands the
// add to, the language, and the toast it shows. Bun resolves solid-js to its server build, which has no reactive
// owner for the query client's context, so the browser builds are used as the plugins dialog's test does.
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)
const browserStore = "solid-js/store/dist/store.js"
const store: typeof import("solid-js/store") = await import(browserStore)
mock.module("solid-js/store", () => store)

const adds: unknown[][] = []
const toasts: { variant?: string; title?: string; description?: string }[] = []
const answer: { status: McpStatus | undefined } = { status: { status: "connected" } }

let useAdd: typeof useMcpAdd
let query: typeof import("@tanstack/solid-query")

beforeAll(async () => {
  mock.module("@/context/sync", () => ({
    useSync: () => () => ({
      mcp: {
        add: async (...args: unknown[]) => {
          adds.push(args)
          return answer.status
        },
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
    answer.status = { status: "connected" }
    const view = mount()
    try {
      await view.add.mutateAsync({ name: "github", config: github, secrets: { token: "ghp_example" } })
      expect(adds).toEqual([["github", github, { token: "ghp_example" }]])
    } finally {
      view.dispose()
    }
  })

  test("shows the engine's reason when it refuses the server", async () => {
    toasts.length = 0
    answer.status = {
      status: "failed",
      error: "MCP remote URLs must use HTTPS (HTTP only on your own machine or network).",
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
