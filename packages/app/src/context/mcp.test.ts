import { afterAll, describe, expect, mock, test } from "bun:test"
import {
  createVectorClient,
  type Event,
  type McpLocalConfig,
  type McpRemoteConfig,
  type McpStatus,
} from "@vectordevai/sdk/v2/client"
import { addMcp, authenticateMcp, signInMcp, toggleMcp } from "./global-sync/mcp"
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

type ToastAction = { label: string; onClick: () => void }
const adds: unknown[] = []
const toasts: {
  variant?: string
  title?: string
  description?: string
  persistent?: boolean
  actions?: ToastAction[]
}[] = []
const dismissed: number[] = []
const listeners = new Set<(event: Event) => void>()
const answer: { add: Record<string, McpStatus> } = { add: {} }
const requests: string[] = []
const callbacks: unknown[] = []
const opened: string[] = []
const asked: { name: string; url: string; state: string }[] = []
const started = { authorizationUrl: "https://auth.example.com/authorize?state=s1", oauthState: "s1" }
// `unopened` is what the engine reports when it cannot open the sign-in page in a browser.
const contexts: {
  server: object
  selected: object
  statuses: Record<string, McpStatus>
  pasted?: string
  unopened?: Event[]
} = {
  // The one of the chat on screen, and the one selected in the app.
  server: {},
  selected: {},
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
      if (route === "POST /mcp/x/auth/authenticate") {
        contexts.unopened?.forEach((event) => listeners.forEach((heard) => heard(event)))
        return Response.json({ status: "connected" })
      }
      throw new Error(`Unexpected request: ${route}`)
    },
    { preconnect() {} },
  ),
})

let useAdd: typeof useMcpAdd
let useToggle: typeof useMcpToggle
let query: typeof import("@tanstack/solid-query")

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  mock.module("@/context/sync", () => ({
    useSync: () => () => ({
      data: { mcp: contexts.statuses },
      mcp: {
        // As server-sync wires it, with no MCP view open: nothing to refetch, and the status query reads nothing.
        add: (name: string, config: McpLocalConfig | McpRemoteConfig, secrets?: Record<string, string>) =>
          addMcp({ mcp: engine.mcp, name, config, secrets, refresh: async () => undefined, status: () => undefined }),
        toggle: (name: string, showSignInLink: (url: string) => void) =>
          toggleMcp({
            status: contexts.statuses[name].status,
            connect: async () => undefined,
            disconnect: async () => undefined,
            authenticate: () =>
              authenticateMcp({
                mcp: engine.mcp,
                name,
                listen: (heard) => {
                  listeners.add(heard)
                  return () => listeners.delete(heard)
                },
                show: showSignInLink,
              }),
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
  mock.module("@/context/server", () => ({
    ...server,
    useServer: () => ({
      get current() {
        return contexts.selected
      },
    }),
  }))
  mock.module("@/context/server-sdk", () => ({ useServerSDK: () => () => ({ server: contexts.server }) }))
  mock.module("@/context/platform", () => ({ usePlatform: () => ({ openLink: (url: string) => opened.push(url) }) }))
  mock.module("@vectordevai/ui/context/dialog", () => ({ useDialog: () => ({}) }))
  mock.module("@/components/dialog-mcp-sign-in", () => ({
    askMcpSignIn: async (_dialog: object, input: { name: string; url: string; state: string }) => {
      asked.push(input)
      return contexts.pasted
    },
  }))
  mock.module("@/context/language", () => ({
    useLanguage: () => ({ t: (key: string, params?: object) => (params ? `${key} ${JSON.stringify(params)}` : key) }),
  }))
  mock.module("@/utils/toast", () => ({
    showToast: (options: (typeof toasts)[number]) => toasts.push(options),
  }))
  mock.module("@vectordevai/ui/toast", () => ({ toaster: { dismiss: (id: number) => dismissed.push(id) } }))
  query = await import("@tanstack/solid-query")
  useAdd = (await import("./mcp")).useMcpAdd
  useToggle = (await import("./mcp")).useMcpToggle
}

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
  const reset = (server: object, pasted?: string, selected = server) => {
    requests.length = 0
    callbacks.length = 0
    opened.length = 0
    asked.length = 0
    contexts.server = server
    contexts.selected = selected
    contexts.statuses = { x: { status: "needs_auth" } }
    contexts.pasted = pasted
    contexts.unopened = undefined
    toasts.length = 0
    dismissed.length = 0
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

  test("asks where the engine of the chat is, not the one selected in the app", async () => {
    const view = mount()
    try {
      reset(REMOTE, "abc", LOCAL)
      await view.toggle.mutateAsync("x")
      expect(requests).toEqual(["POST /mcp/x/auth", "POST /mcp/x/auth/callback"])
      reset(LOCAL, "abc", REMOTE)
      await view.toggle.mutateAsync("x")
      expect(requests).toEqual(["POST /mcp/x/auth/authenticate"])
      expect(asked).toEqual([])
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
      expect(toasts).toEqual([])
    } finally {
      view.dispose()
    }
  })

  test("shows the sign-in link while an engine on this computer that cannot open a browser waits", async () => {
    reset(LOCAL)
    const url = "https://auth.example.com/authorize?state=s2"
    contexts.unopened = ["other", "x"].map((mcpName) => ({
      id: `evt_${mcpName}`,
      type: "mcp.browser.open.failed",
      properties: { mcpName, url: mcpName === "x" ? url : "https://other.example.com/authorize" },
    }))
    const view = mount()
    try {
      await view.toggle.mutateAsync("x")
      expect(toasts).toMatchObject([
        {
          title: 'mcp.signIn.title {"name":"x"}',
          description: `mcp.signIn.noBrowser ${JSON.stringify({ url })}`,
          persistent: true,
          actions: [{ label: "mcp.signIn.open" }],
        },
      ])
      toasts[0].actions?.[0].onClick()
      expect(opened).toEqual([url])
      // The link is of no use once the sign-in ended, and nothing listens for another.
      expect(dismissed).toEqual([1])
      expect(listeners.size).toBe(0)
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
