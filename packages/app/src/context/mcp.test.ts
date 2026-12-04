import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test"
import {
  createVectorClient,
  type McpLocalConfig,
  type McpRemoteConfig,
  type McpStatus,
} from "@vectordevai/sdk/v2/client"
import { addMcp, signInMcp, toggleMcp } from "./global-sync/mcp"
import type { useMcpAdd, useMcpToggle } from "./mcp"

// The real hooks run under a real QueryClient, and their add, toggle and sign-in go through the real addMcp, toggleMcp,
// signInMcp and SDK client to an engine that answers in place of a server. Only the directory sync around them, the
// active server, the platform, the language, the toast and the sign-in dialog (which has its own test) are replaced.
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
const requests: string[] = []
const callbacks: unknown[] = []
const opened: string[] = []
const asked: { name: string; url: string; state: string }[] = []
const started = { authorizationUrl: "https://auth.example.com/authorize?state=s1", oauthState: "s1" }
const contexts: { server: object; statuses: Record<string, McpStatus>; pasted?: string } = {
  server: {},
  statuses: {},
}
const engine = createVectorClient({
  baseUrl: "http://engine.test",
  throwOnError: true,
  fetch: Object.assign(
    async (source: RequestInfo | URL, init?: RequestInit) => {
      const request = source instanceof Request ? source : new Request(source, init)
      const route = `${request.method} ${new URL(request.url).pathname}`
      if (route === "POST /mcp") {
        adds.push(await request.json())
        return Response.json(answer.add)
      }
      requests.push(route)
      if (route === "POST /mcp/x/auth") return Response.json(started)
      if (route === "POST /mcp/x/auth/callback") {
        callbacks.push(await request.json())
        return Response.json({ status: "connected" })
      }
      if (route === "POST /mcp/x/auth/authenticate") return Response.json({ status: "connected" })
      throw new Error(`Unexpected request: ${route}`)
    },
    { preconnect() {} },
  ),
})

let useAdd: typeof useMcpAdd
let useToggle: typeof useMcpToggle
let query: typeof import("@tanstack/solid-query")

beforeAll(async () => {
  mock.module("@/context/sync", () => ({
    useSync: () => () => ({
      data: { mcp: contexts.statuses },
      mcp: {
        // As server-sync wires it, with no MCP view open: nothing to refetch, and the status query reads nothing.
        add: (name: string, config: McpLocalConfig | McpRemoteConfig, secrets?: Record<string, string>) =>
          addMcp({ mcp: engine.mcp, name, config, secrets, refresh: async () => undefined, status: () => undefined }),
        toggle: (name: string) =>
          toggleMcp({
            status: contexts.statuses[name].status,
            connect: async () => undefined,
            disconnect: async () => undefined,
            authenticate: async () => {
              await engine.mcp.auth.authenticate({ name })
            },
            refresh: async () => undefined,
          }),
        signIn: (
          name: string,
          prompt: { open: (url: string) => void; ask: (url: string, state: string) => Promise<string | undefined> },
        ) => signInMcp({ mcp: engine.mcp, name, open: prompt.open, ask: prompt.ask, refresh: async () => undefined }),
      },
    }),
  }))
  const server = await import("@/context/server")
  mock.module("@/context/server", () => ({ ...server, useServer: () => contexts.server }))
  mock.module("@/context/platform", () => ({ usePlatform: () => ({ openLink: (url: string) => opened.push(url) }) }))
  mock.module("@vectordevai/ui/context/dialog", () => ({ useDialog: () => ({}) }))
  mock.module("@/components/dialog-mcp-sign-in", () => ({
    askMcpSignIn: async (_dialog: object, input: { name: string; url: string; state: string }) => {
      asked.push(input)
      return contexts.pasted
    },
  }))
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/utils/toast", () => ({
    showToast: (options: { variant?: string; title?: string; description?: string }) => toasts.push(options),
  }))
  query = await import("@tanstack/solid-query")
  useAdd = (await import("./mcp")).useMcpAdd
  useToggle = (await import("./mcp")).useMcpToggle
})

afterAll(() => {
  mock.restore()
})

function mount() {
  const client = new query.QueryClient()
  return solid.createRoot((dispose) => {
    let add!: ReturnType<typeof useMcpAdd>
    let toggle!: ReturnType<typeof useMcpToggle>
    solid.createComponent(query.QueryClientProvider, {
      client,
      get children() {
        add = useAdd()
        toggle = useToggle()
        return undefined
      },
    })
    return { add, toggle, dispose }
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

describe("useMcpToggle", () => {
  const LOCAL = { type: "sidecar", variant: "base", http: { url: "http://127.0.0.1:4096" } }
  const WSL = { type: "sidecar", variant: "wsl", distro: "Ubuntu", http: { url: "http://127.0.0.1:4097" } }
  const REMOTE = { type: "http", http: { url: "https://build-box.example.com" } }
  const reset = (server: object, pasted?: string) => {
    requests.length = 0
    callbacks.length = 0
    opened.length = 0
    asked.length = 0
    contexts.server = { current: server }
    contexts.statuses = { x: { status: "needs_auth" } }
    contexts.pasted = pasted
  }

  test("signs in to a server on an engine on another computer from this computer", async () => {
    reset(REMOTE, "abc")
    const view = mount()
    try {
      await view.toggle.mutateAsync("x")
      expect(opened).toEqual([started.authorizationUrl])
      expect(asked).toEqual([{ name: "x", url: started.authorizationUrl, state: "s1" }])
      expect(requests).toEqual(["POST /mcp/x/auth", "POST /mcp/x/auth/callback"])
      expect(callbacks).toEqual([{ code: "abc" }])
    } finally {
      view.dispose()
    }
  })

  test("sends no code when the person closes the sign-in", async () => {
    reset(REMOTE)
    const view = mount()
    try {
      await view.toggle.mutateAsync("x")
      expect(requests).toEqual(["POST /mcp/x/auth"])
    } finally {
      view.dispose()
    }
  })

  test("lets the engine on this computer sign in itself", async () => {
    reset(LOCAL, "abc")
    const view = mount()
    try {
      await view.toggle.mutateAsync("x")
      expect(requests).toEqual(["POST /mcp/x/auth/authenticate"])
      expect(opened).toEqual([])
      expect(asked).toEqual([])
    } finally {
      view.dispose()
    }
  })

  // A WSL engine opens the page in this computer's browser, which comes back to it through localhost.
  test("lets a WSL engine on this computer sign in itself", async () => {
    reset(WSL, "abc")
    const view = mount()
    try {
      await view.toggle.mutateAsync("x")
      expect(requests).toEqual(["POST /mcp/x/auth/authenticate"])
      expect(opened).toEqual([])
      expect(asked).toEqual([])
    } finally {
      view.dispose()
    }
  })
})
