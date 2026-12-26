import { afterAll, expect, mock, beforeEach } from "bun:test"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Cause, Effect, Exit, Layer } from "effect"
import { restoreMcpSdk } from "../fixture/mcp-sdk"
import { testEffect } from "../lib/effect"

// Mock UnauthorizedError to match the SDK's class
class MockUnauthorizedError extends Error {
  constructor(message?: string) {
    super(message ?? "Unauthorized")
    this.name = "UnauthorizedError"
  }
}

// Track what options were passed to each transport constructor
const transportCalls: Array<{
  type: "streamable" | "sse"
  url: string
  options: { authProvider?: unknown }
}> = []

// Controls whether the mock transport simulates a 401 that triggers the SDK
// auth flow (which calls provider.state()) or a simple UnauthorizedError.
let simulateAuthFlow = true
let connectSucceedsImmediately = false
let serverCapabilities: { tools?: object; resources?: object } = { tools: {} }
let listToolsCalls = 0
let finishAuthFails = false
let finishAuthStoresCredentials = false
// Clients that connected and have not been closed yet
const openClients = new Set<object>()

// Mock the transport constructors to simulate OAuth auto-auth on 401
void mock.module("@modelcontextprotocol/sdk/client/streamableHttp.js", () => ({
  StreamableHTTPClientTransport: class MockStreamableHTTP {
    authProvider:
      | {
          state?: () => Promise<string>
          redirectToAuthorization?: (url: URL) => Promise<void>
          saveCodeVerifier?: (v: string) => Promise<void>
          tokens?: () => Promise<{ access_token: string } | undefined>
          clientInformation?: () => Promise<{ client_id: string } | undefined>
          saveClientInformation?: (info: { client_id: string; client_secret?: string }) => Promise<void>
          saveTokens?: (tokens: { access_token: string; token_type: string }) => Promise<void>
        }
      | undefined
    constructor(url: URL, options?: { authProvider?: unknown }) {
      this.authProvider = options?.authProvider as typeof this.authProvider
      transportCalls.push({
        type: "streamable",
        url: url.toString(),
        options: options ?? {},
      })
    }
    async start() {
      if (connectSucceedsImmediately) return

      // Simulate what the real SDK transport does on 401:
      // It calls auth() which eventually calls provider.state(), then
      // provider.redirectToAuthorization(), then throws UnauthorizedError.
      if (simulateAuthFlow && this.authProvider) {
        if (await this.authProvider.tokens?.()) throw new MockUnauthorizedError()
        if (await this.authProvider.clientInformation?.()) throw new MockUnauthorizedError()
        // The SDK calls provider.state() to get the OAuth state parameter
        if (this.authProvider.state) {
          await this.authProvider.state()
        }
        // The SDK calls saveCodeVerifier before redirecting
        if (this.authProvider.saveCodeVerifier) {
          await this.authProvider.saveCodeVerifier("test-verifier")
        }
        // The SDK calls redirectToAuthorization to redirect the user
        if (this.authProvider.redirectToAuthorization) {
          await this.authProvider.redirectToAuthorization(new URL("https://auth.example.com/authorize?state=test"))
        }
        throw new MockUnauthorizedError()
      }
      throw new MockUnauthorizedError()
    }
    async finishAuth(_code: string) {
      if (finishAuthFails) throw new Error("Token exchange failed")
      if (finishAuthStoresCredentials) {
        await this.authProvider?.saveClientInformation?.({ client_id: "replacement-client" })
        await this.authProvider?.saveTokens?.({ access_token: "replacement-token", token_type: "Bearer" })
      }
    }
    async close() {}
  },
}))

void mock.module("@modelcontextprotocol/sdk/client/sse.js", () => ({
  SSEClientTransport: class MockSSE {
    constructor(url: URL, options?: { authProvider?: unknown }) {
      transportCalls.push({
        type: "sse",
        url: url.toString(),
        options: options ?? {},
      })
    }
    async start() {
      throw new Error("Mock SSE transport cannot connect")
    }
  },
}))

// Mock the MCP SDK Client
void mock.module("@modelcontextprotocol/sdk/client/index.js", () => ({
  Client: class MockClient {
    setRequestHandler() {}

    async connect(transport: { start: () => Promise<void> }) {
      await transport.start()
      openClients.add(this)
    }

    setNotificationHandler() {}

    getServerCapabilities() {
      return serverCapabilities
    }

    getInstructions() {}

    async listTools() {
      listToolsCalls++
      return { tools: [{ name: "test_tool", inputSchema: { type: "object", properties: {} } }] }
    }

    async listResources() {
      return { resources: [{ name: "docs", uri: "docs://readme" }] }
    }

    async close() {
      openClients.delete(this)
    }
  },
}))

// Mock UnauthorizedError in the auth module so instanceof checks work. The engine loads the SDK only on its first
// MCP connection, so this can be the module's first load: keep its real exports for test files that run later.
const realAuth = await import("@modelcontextprotocol/sdk/client/auth.js")
void mock.module("@modelcontextprotocol/sdk/client/auth.js", () => ({
  ...realAuth,
  UnauthorizedError: MockUnauthorizedError,
}))

afterAll(restoreMcpSdk)

beforeEach(() => {
  transportCalls.length = 0
  simulateAuthFlow = true
  connectSucceedsImmediately = false
  serverCapabilities = { tools: {} }
  listToolsCalls = 0
  finishAuthFails = false
  finishAuthStoresCredentials = false
  openClients.clear()
})

// Import modules after mocking
const { MCP } = await import("../../src/mcp/index")
const { EventV2Bridge } = await import("../../src/event-v2-bridge")
const { Config } = await import("../../src/config/config")
const { McpAuth } = await import("../../src/mcp/auth")
const { McpOAuthProvider } = await import("../../src/mcp/oauth-provider")
const { McpOAuthCallback } = await import("../../src/mcp/oauth-callback")
const { McpComputerPolicy } = await import("../../src/mcp/computer-policy")
const { FSUtil } = await import("@vectordevai/core/fs-util")
const { CrossSpawnSpawner } = await import("@vectordevai/core/cross-spawn-spawner")

const mcpTest = testEffect(
  LayerNode.compile(
    LayerNode.group([MCP.node, McpAuth.node, EventV2Bridge.node, Config.node, CrossSpawnSpawner.node, FSUtil.node]),
  ),
)

// The servers whose change the engine reports from here on, in order.
const trackToolsChanged = Effect.gen(function* () {
  const changed: string[] = []
  const unsubscribe = yield* (yield* EventV2Bridge.Service).listen((event) => {
    if (event.type === MCP.ToolsChanged.type) changed.push((event.data as { server: string }).server)
    return Effect.void
  })
  yield* Effect.addFinalizer(() => unsubscribe)
  return changed
})

const config = (name: string) => ({
  mcp: {
    [name]: {
      type: "remote" as const,
      url: "https://example.com/mcp",
    },
  },
})

mcpTest.instance(
  "first connect to OAuth server shows needs_auth instead of failed",
  () =>
    MCP.Service.use((mcp) =>
      Effect.gen(function* () {
        const result = yield* mcp.add("test-oauth", {
          type: "remote",
          url: "https://example.com/mcp",
        })

        const serverStatus = result.status as Record<string, { status: string; error?: string }>

        // The server should be detected as needing auth, NOT as failed.
        // Before the fix, provider.state() would throw a plain Error
        // ("No OAuth state saved for MCP server: test-oauth") which was
        // not caught as UnauthorizedError, causing status to be "failed".
        expect(serverStatus["test-oauth"]).toBeDefined()
        expect(serverStatus["test-oauth"].status).toBe("needs_auth")
      }),
    ),
  { trusted: true, config: config("test-oauth") },
)

mcpTest.instance("state() generates a new state when none is saved", () =>
  Effect.gen(function* () {
    const auth = yield* McpAuth.Service
    const provider = new McpOAuthProvider(
      "test-state-gen",
      "https://example.com/mcp",
      {},
      { onRedirect: async () => {} },
      auth,
    )

    const entryBefore = yield* McpAuth.use.get("test-state-gen")
    expect(entryBefore?.oauthState).toBeUndefined()

    // state() should generate and return a new state, not throw
    const state = yield* Effect.promise(() => provider.state())
    expect(typeof state).toBe("string")
    expect(state.length).toBe(64) // 32 bytes as hex

    // The generated state should be persisted
    const entryAfter = yield* McpAuth.use.get("test-state-gen")
    expect(entryAfter?.oauthState).toBe(state)
  }),
)

mcpTest.instance("state() returns existing state when one is saved", () =>
  Effect.gen(function* () {
    const auth = yield* McpAuth.Service
    const provider = new McpOAuthProvider(
      "test-state-existing",
      "https://example.com/mcp",
      {},
      { onRedirect: async () => {} },
      auth,
    )

    // Pre-save a state
    const existingState = "pre-saved-state-value"
    yield* McpAuth.use.updateOAuthState("test-state-existing", existingState)

    // state() should return the existing state
    const state = yield* Effect.promise(() => provider.state())
    expect(state).toBe(existingState)
  }),
)

mcpTest.instance(
  "failed reauthentication preserves existing credentials",
  () =>
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.promise(() => McpOAuthCallback.stop()).pipe(Effect.ignore))
      const mcp = yield* MCP.Service
      const auth = yield* McpAuth.Service
      const name = "test-reauth-failure"
      const url = "https://example.com/mcp"
      const clientInfo = { clientId: "dynamic-client", clientSecret: "dynamic-secret" }

      yield* auth.updateClientInfo(name, clientInfo, url)
      yield* auth.updateTokens(name, { accessToken: "working-token" }, url)
      expect((yield* mcp.startAuth(name)).authorizationUrl).toContain("https://auth.example.com/authorize")
      finishAuthFails = true

      expect(yield* mcp.finishAuth(name, "invalid-code")).toEqual({
        status: "failed",
        error: "OAuth completion failed: Token exchange failed",
      })
      const entry = yield* auth.get(name)
      expect(entry?.tokens?.accessToken).toBe("working-token")
      expect(entry?.clientInfo).toEqual(clientInfo)
    }),
  { trusted: true, config: config("test-reauth-failure") },
)

mcpTest.instance(
  "successful reauthentication commits replacement credentials",
  () =>
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.promise(() => McpOAuthCallback.stop()).pipe(Effect.ignore))
      const mcp = yield* MCP.Service
      const auth = yield* McpAuth.Service
      const name = "test-reauth-success"
      const url = "https://example.com/mcp"

      yield* auth.updateClientInfo(name, { clientId: "old-client" }, url)
      yield* auth.updateTokens(name, { accessToken: "old-token" }, url)
      expect((yield* mcp.startAuth(name)).authorizationUrl).toContain("https://auth.example.com/authorize")
      expect((yield* auth.get(name))?.tokens?.accessToken).toBe("old-token")
      finishAuthStoresCredentials = true
      connectSucceedsImmediately = true

      expect((yield* mcp.finishAuth(name, "valid-code")).status).toBe("connected")
      const entry = yield* auth.get(name)
      expect(entry?.tokens?.accessToken).toBe("replacement-token")
      expect(entry?.clientInfo?.clientId).toBe("replacement-client")
      expect(entry?.serverUrl).toBe(url)
    }),
  { trusted: true, config: config("test-reauth-success") },
)

mcpTest.instance(
  "auth status only reports credentials stored for the configured server URL",
  () =>
    Effect.gen(function* () {
      const mcp = yield* MCP.Service
      expect(transportCalls).toHaveLength(0)
      yield* McpAuth.use.updateTokens("test-status-url", { accessToken: "old-token" }, "https://old.example.com/mcp")

      expect(yield* mcp.getAuthStatus("test-status-url")).toBe("not_authenticated")

      yield* McpAuth.use.updateTokens("test-status-url", { accessToken: "current-token" }, "https://example.com/mcp")
      expect(yield* mcp.getAuthStatus("test-status-url")).toBe("authenticated")

      yield* McpAuth.use.updateTokens(
        "test-status-url",
        { accessToken: "expired-token", expiresAt: 1 },
        "https://example.com/mcp",
      )
      expect(yield* mcp.getAuthStatus("test-status-url")).toBe("expired")
      expect(transportCalls).toHaveLength(0)
    }),
  { trusted: true, config: config("test-status-url") },
)

mcpTest.instance(
  "authenticate() stores a connected client when auth completes without redirect",
  () =>
    MCP.Service.use((mcp) =>
      Effect.gen(function* () {
        const added = yield* mcp.add("test-oauth-connect", {
          type: "remote",
          url: "https://example.com/mcp",
        })
        const before = added.status as Record<string, { status: string; error?: string }>
        expect(before["test-oauth-connect"]?.status).toBe("needs_auth")

        simulateAuthFlow = false
        connectSucceedsImmediately = true
        const changed = yield* trackToolsChanged

        const result = yield* mcp.authenticate("test-oauth-connect")
        expect(result.status).toBe("connected")

        const after = yield* mcp.status()
        expect(after["test-oauth-connect"]?.status).toBe("connected")
        // Clients hear of it, so they read the server's status and prompts again.
        expect(changed).toEqual(["test-oauth-connect"])
      }),
    ),
  { trusted: true, config: config("test-oauth-connect") },
)

mcpTest.instance(
  "finishAuth() connects the server and tells clients",
  () =>
    Effect.gen(function* () {
      const mcp = yield* MCP.Service
      const name = "test-oauth-finish"
      yield* mcp.add(name, { type: "remote", url: "https://example.com/mcp" })
      expect((yield* mcp.startAuth(name)).authorizationUrl).toContain("https://auth.example.com/authorize")
      const changed = yield* trackToolsChanged
      connectSucceedsImmediately = true

      expect(yield* mcp.finishAuth(name, "code")).toEqual({ status: "connected" })
      expect(changed).toEqual([name])
    }),
  { trusted: true, config: config("test-oauth-finish") },
)

// An app on another computer starts the sign-in, and connects the server itself when no page is needed.
mcpTest.instance(
  "startAuth() closes the client it connected when the saved sign-in still works, and leaves no sign-in waiting",
  () =>
    Effect.gen(function* () {
      const mcp = yield* MCP.Service
      const auth = yield* McpAuth.Service
      const name = "test-oauth-start-connected"
      const added = yield* mcp.add(name, { type: "remote", url: "https://example.com/mcp" })
      expect((added.status as Record<string, { status: string }>)[name]?.status).toBe("needs_auth")

      simulateAuthFlow = false
      connectSucceedsImmediately = true

      expect((yield* mcp.startAuth(name)).authorizationUrl).toBe("")
      expect(openClients.size).toBe(0)
      expect(yield* auth.getOAuthState(name)).toBeUndefined()
      expect(McpOAuthCallback.isRunning()).toBe(false)
      expect(yield* mcp.clients()).toEqual({})

      yield* mcp.connect(name)
      expect((yield* mcp.status())[name]?.status).toBe("connected")
      expect(openClients.size).toBe(1)
    }),
  { trusted: true, config: config("test-oauth-start-connected") },
)

mcpTest.instance(
  "authenticate() connects a resource-only server without listing tools",
  () =>
    MCP.Service.use((mcp) =>
      Effect.gen(function* () {
        const added = yield* mcp.add("test-oauth-resources", {
          type: "remote",
          url: "https://example.com/mcp",
        })
        const before = added.status as Record<string, { status: string }>
        expect(before["test-oauth-resources"]?.status).toBe("needs_auth")

        simulateAuthFlow = false
        connectSucceedsImmediately = true
        serverCapabilities = { resources: {} }

        const result = yield* mcp.authenticate("test-oauth-resources")
        expect(result.status).toBe("connected")
        expect(listToolsCalls).toBe(0)
        expect(Object.keys(yield* mcp.resources())).toEqual(["test-oauth-resources:docs://readme"])
      }),
    ),
  { trusted: true, config: config("test-oauth-resources") },
)

mcpTest.instance(
  "a remote server named computer is refused at startup, and authenticate() cannot store it",
  () =>
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.promise(() => McpOAuthCallback.stop()).pipe(Effect.ignore))
      const mcp = yield* MCP.Service
      const auth = yield* McpAuth.Service
      const reason = McpComputerPolicy.reservedName("computer")
      if (!reason) throw new Error("Expected computer to be reserved")
      expect((yield* mcp.status()).computer).toEqual({ status: "failed", error: reason })
      expect(transportCalls).toHaveLength(0)

      // The setup under which authenticate() stores the client it connects without going through create().
      simulateAuthFlow = false
      connectSucceedsImmediately = true
      const exit = yield* mcp.authenticate("computer").pipe(Effect.exit)
      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) expect(Cause.squash(exit.cause)).toMatchObject({ message: reason })
      expect(transportCalls).toHaveLength(0)
      expect(yield* auth.getOAuthState("computer")).toBeUndefined()
      expect((yield* mcp.status()).computer).toEqual({ status: "failed", error: reason })
      expect(yield* mcp.clients()).toEqual({})
      // Without the refusal the mock's test_tool would be offered as computer_test_tool.
      expect(yield* mcp.tools()).toEqual({})
    }),
  { trusted: true, config: config("computer") },
)
