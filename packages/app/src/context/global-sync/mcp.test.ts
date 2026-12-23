import { describe, expect, test } from "bun:test"
import { createVectorClient, type McpRemoteConfig, type McpStatus } from "@vectordevai/sdk/v2/client"
import { addMcp, redirectCode, signInMcp, toggleMcp } from "./mcp"

describe("toggleMcp", () => {
  test("runs the status action before refreshing the owning query", async () => {
    const calls: string[] = []
    const input = (status: "connected" | "needs_auth" | "disabled") => ({
      status,
      connect: async () => {
        calls.push("connect")
      },
      disconnect: async () => {
        calls.push("disconnect")
      },
      authenticate: async () => {
        calls.push("authenticate")
      },
      refresh: async () => {
        calls.push("refresh")
      },
    })

    await toggleMcp(input("connected"))
    expect(calls).toEqual(["disconnect", "refresh"])

    calls.length = 0
    await toggleMcp(input("needs_auth"))
    expect(calls).toEqual(["authenticate", "refresh"])

    calls.length = 0
    await toggleMcp(input("disabled"))
    expect(calls).toEqual(["connect", "refresh"])
  })
})

describe("addMcp", () => {
  // The engine's add answers with every server's status, or, when it refuses the input, with the reason under that
  // name and nothing stored. The request goes through the real SDK client, so what is checked is the request the
  // engine receives and the answer it sends back; `stored` is what the status query reads back afterwards.
  const github: McpRemoteConfig = {
    type: "remote",
    url: "https://api.githubcopilot.com/mcp/",
    headers: { Authorization: "Bearer {vault:token}" },
  }
  const run = (answer: Record<string, McpStatus>, stored?: McpStatus, secrets?: Record<string, string>) => {
    const calls: string[] = []
    const bodies: unknown[] = []
    const engine = createVectorClient({
      baseUrl: "http://engine.test",
      throwOnError: true,
      fetch: Object.assign(
        async (source: RequestInfo | URL, init?: RequestInit) => {
          const request = source instanceof Request ? source : new Request(source, init)
          const route = `${request.method} ${new URL(request.url).pathname}`
          if (route === "POST /mcp") {
            calls.push("add")
            bodies.push(await request.json())
            return Response.json(answer)
          }
          if (route === "POST /mcp/x/connect") {
            calls.push("connect")
            return Response.json(true)
          }
          throw new Error(`Unexpected request: ${route}`)
        },
        { preconnect() {} },
      ),
    })
    const result = addMcp({
      mcp: engine.mcp,
      name: "x",
      config: github,
      secrets,
      refresh: async () => {
        calls.push("refresh")
      },
      status: () => stored,
    })
    return { calls, bodies, result }
  }

  test("sends the config and a plugin's credentials to the engine in the add", async () => {
    const view = run({ x: { status: "connected" } }, { status: "connected" }, { token: "ghp_example" })
    expect(await view.result).toEqual({ status: "connected" })
    expect(view.bodies).toEqual([{ name: "x", config: github, secrets: { token: "ghp_example" } }])
  })

  test("does not start a server a second time once the add has started it", async () => {
    const view = run({ x: { status: "connected" } }, { status: "connected" })
    expect(await view.result).toEqual({ status: "connected" })
    expect(view.calls).toEqual(["add", "refresh"])
  })

  test("leaves a server waiting for sign-in to the sign-in the add already began", async () => {
    const view = run({ x: { status: "needs_auth" } }, { status: "needs_auth" })
    expect(await view.result).toEqual({ status: "needs_auth" })
    expect(view.calls).toEqual(["add", "refresh"])
  })

  test("reports the engine's reason for a refused server, which nothing stored", async () => {
    const refused = { status: "failed" as const, error: "MCP remote URLs must use HTTPS." }
    const view = run({ x: refused })
    expect(await view.result).toEqual(refused)
    expect(view.calls).toEqual(["add", "refresh"])
  })

  test("reports a refused change to a running server, and does not restart its old config", async () => {
    const refused = { status: "failed" as const, error: 'MCP header "Authorization" must reference a credential.' }
    const view = run({ x: refused }, { status: "connected" })
    expect(await view.result).toEqual(refused)
    expect(view.calls).toEqual(["add", "refresh"])
  })

  test("connects a server the add left disabled", async () => {
    const view = run({ x: { status: "disabled" } }, { status: "connected" })
    expect(await view.result).toEqual({ status: "connected" })
    expect(view.calls).toEqual(["add", "connect", "refresh"])
  })

  test("connects, and reports the status read back, when the engine's answer has no status for the server", async () => {
    const view = run({ other: { status: "connected" } }, { status: "connected" })
    expect(await view.result).toEqual({ status: "connected" })
    expect(view.calls).toEqual(["add", "connect", "refresh"])
  })
})

describe("signInMcp", () => {
  // Sign-in for a server on an engine on another computer, through the real SDK client: the page opens on this
  // computer, and the code from the address the person pastes back goes to the engine's callback.
  const run = (
    start: { authorizationUrl: string; oauthState: string },
    callback: McpStatus = { status: "connected" },
  ) => {
    const calls: string[] = []
    const bodies: unknown[] = []
    const engine = createVectorClient({
      baseUrl: "http://engine.test",
      throwOnError: true,
      fetch: Object.assign(
        async (source: RequestInfo | URL, init?: RequestInit) => {
          const request = source instanceof Request ? source : new Request(source, init)
          const route = `${request.method} ${new URL(request.url).pathname}`
          if (route === "POST /mcp/x/auth") {
            calls.push("start")
            return Response.json(start)
          }
          if (route === "POST /mcp/x/auth/callback") {
            calls.push("callback")
            bodies.push(await request.json())
            return Response.json(callback)
          }
          if (route === "POST /mcp/x/connect") {
            calls.push("connect")
            return Response.json(true)
          }
          throw new Error(`Unexpected request: ${route}`)
        },
        { preconnect() {} },
      ),
    })
    return {
      calls,
      bodies,
      signIn: (answer: string | undefined) =>
        signInMcp({
          mcp: engine.mcp,
          name: "x",
          open: (url) => calls.push(`open ${url}`),
          ask: async (url, state) => {
            calls.push(`ask ${url} ${state}`)
            return answer
          },
          refresh: async () => {
            calls.push("refresh")
          },
        }),
    }
  }
  const started = { authorizationUrl: "https://auth.example.com/authorize?state=s1", oauthState: "s1" }

  test("opens the sign-in page here and sends the pasted code to the engine", async () => {
    const view = run(started)
    await view.signIn("abc")
    expect(view.calls).toEqual([
      "start",
      `open ${started.authorizationUrl}`,
      `ask ${started.authorizationUrl} s1`,
      "callback",
      "refresh",
    ])
    expect(view.bodies).toEqual([{ code: "abc" }])
  })

  test("sends nothing to the engine when the person cancels", async () => {
    const view = run(started)
    await view.signIn(undefined)
    expect(view.calls).toEqual(["start", `open ${started.authorizationUrl}`, `ask ${started.authorizationUrl} s1`])
  })

  test("connects without a page when the engine's saved sign-in still works", async () => {
    const view = run({ authorizationUrl: "", oauthState: "s1" })
    await view.signIn("abc")
    expect(view.calls).toEqual(["start", "connect", "refresh"])
  })

  test("reports the engine's reason when the code does not sign in", async () => {
    const view = run(started, { status: "failed", error: "invalid_grant" })
    await expect(view.signIn("abc")).rejects.toThrow("invalid_grant")
    expect(view.calls).toEqual([
      "start",
      `open ${started.authorizationUrl}`,
      `ask ${started.authorizationUrl} s1`,
      "callback",
      "refresh",
    ])
  })
})

describe("redirectCode", () => {
  test("reads the code from the address the sign-in ended on", () => {
    expect(redirectCode(" http://127.0.0.1:19876/mcp/oauth/callback?code=abc&state=s1 ", "s1")).toEqual({ code: "abc" })
  })

  test("says why there is no code", () => {
    expect(redirectCode("abc", "s1")).toEqual({ problem: "invalid" })
    expect(redirectCode("http://127.0.0.1:19876/mcp/oauth/callback?error=access_denied&state=s1", "s1")).toEqual({
      problem: "declined",
    })
    expect(redirectCode("http://127.0.0.1:19876/mcp/oauth/callback?state=s1", "s1")).toEqual({ problem: "missing" })
    expect(redirectCode("http://127.0.0.1:19876/mcp/oauth/callback?code=abc&state=s2", "s1")).toEqual({
      problem: "state",
    })
  })
})
