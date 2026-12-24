import { afterAll, expect, mock, beforeEach } from "bun:test"
import { EventEmitter } from "events"
import { createServer } from "net"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Deferred, Effect, Exit, Fiber, Layer, Option } from "effect"
import { restoreMcpSdk } from "../fixture/mcp-sdk"
import { awaitWithTimeout, testEffect } from "../lib/effect"
import type { MCP as MCPNS } from "../../src/mcp/index"

// Track open() calls and control failure behavior
let openShouldFail = false
let openCalledWith: string | undefined
let openDeferred: Deferred.Deferred<string> | undefined
// The authorization link the mocked server's OAuth metadata names
let authorizationURL = "https://auth.example.com/authorize?client_id=test"

void mock.module("open", () => ({
  default: async (url: string) => {
    openCalledWith = url
    if (openDeferred) Effect.runSync(Deferred.succeed(openDeferred, url).pipe(Effect.ignore))

    // Return a mock subprocess that emits an error if openShouldFail is true
    const subprocess = new EventEmitter()
    if (openShouldFail) {
      // Emit error asynchronously like a real subprocess would
      setTimeout(() => {
        subprocess.emit("error", new Error("spawn xdg-open ENOENT"))
      }, 10)
    }
    return subprocess
  },
}))

// Mock UnauthorizedError
class MockUnauthorizedError extends Error {
  constructor() {
    super("Unauthorized")
    this.name = "UnauthorizedError"
  }
}

// Track what options were passed to each transport constructor
const transportCalls: Array<{
  type: "streamable" | "sse"
  url: string
  options: { authProvider?: unknown; requestInit?: RequestInit }
}> = []

// Mock the transport constructors
void mock.module("@modelcontextprotocol/sdk/client/streamableHttp.js", () => ({
  StreamableHTTPClientTransport: class MockStreamableHTTP {
    url: string
    authProvider: { redirectToAuthorization?: (url: URL) => Promise<void> } | undefined
    constructor(
      url: URL,
      options?: { authProvider?: { redirectToAuthorization?: (url: URL) => Promise<void> }; requestInit?: RequestInit },
    ) {
      this.url = url.toString()
      this.authProvider = options?.authProvider
      transportCalls.push({
        type: "streamable",
        url: url.toString(),
        options: options ?? {},
      })
    }
    async start() {
      // Simulate OAuth redirect by calling the authProvider's redirectToAuthorization
      if (this.authProvider?.redirectToAuthorization) {
        await this.authProvider.redirectToAuthorization(new URL(authorizationURL))
      }
      throw new MockUnauthorizedError()
    }
    async finishAuth(_code: string) {
      // Mock successful auth completion
    }
  },
}))

void mock.module("@modelcontextprotocol/sdk/client/sse.js", () => ({
  SSEClientTransport: class MockSSE {
    constructor(url: URL) {
      transportCalls.push({
        type: "sse",
        url: url.toString(),
        options: {},
      })
    }
    async start() {
      throw new Error("Mock SSE transport cannot connect")
    }
  },
}))

// Mock the MCP SDK Client to trigger OAuth flow
void mock.module("@modelcontextprotocol/sdk/client/index.js", () => ({
  Client: class MockClient {
    setRequestHandler() {}

    async connect(transport: { start: () => Promise<void> }) {
      await transport.start()
    }

    getServerCapabilities() {
      return { tools: {} }
    }
  },
}))

// Mock UnauthorizedError in the auth module. The engine loads the SDK only on its first MCP connection, so this can
// be the module's first load: keep its real exports for test files that run later.
const realAuth = await import("@modelcontextprotocol/sdk/client/auth.js")
void mock.module("@modelcontextprotocol/sdk/client/auth.js", () => ({
  ...realAuth,
  UnauthorizedError: MockUnauthorizedError,
}))

afterAll(restoreMcpSdk)

beforeEach(() => {
  openShouldFail = false
  openCalledWith = undefined
  openDeferred = undefined
  authorizationURL = "https://auth.example.com/authorize?client_id=test"
  transportCalls.length = 0
})

// Import modules after mocking
const { MCP } = await import("../../src/mcp/index")
const { EventV2Bridge } = await import("../../src/event-v2-bridge")
const { Config } = await import("../../src/config/config")
const { McpAuth } = await import("../../src/mcp/auth")
const { McpOAuthCallback } = await import("../../src/mcp/oauth-callback")
const { FSUtil } = await import("@vectordevai/core/fs-util")
const { CrossSpawnSpawner } = await import("@vectordevai/core/cross-spawn-spawner")
const mcpTest = testEffect(
  LayerNode.compile(
    LayerNode.group([MCP.node, McpAuth.node, EventV2Bridge.node, Config.node, CrossSpawnSpawner.node, FSUtil.node]),
  ),
)
const service = MCP.Service as unknown as Effect.Effect<MCPNS.Interface, never, never>

const config = (name: string, headers?: Record<string, string>) => ({
  mcp: {
    [name]: {
      type: "remote" as const,
      url: "https://example.com/mcp",
      headers,
    },
  },
})

const withCallbackStop = Effect.addFinalizer(() => Effect.promise(() => McpOAuthCallback.stop()).pipe(Effect.ignore))

const trackBrowserOpen = Effect.gen(function* () {
  const opened = yield* Deferred.make<string>()
  openDeferred = opened
  yield* Effect.addFinalizer(() => Effect.sync(() => (openDeferred = undefined)))
  return opened
})

const trackBrowserOpenFailed = Effect.gen(function* () {
  const events = yield* EventV2Bridge.Service
  const event = yield* Deferred.make<{ mcpName: string; url: string }>()
  const unsubscribe = yield* events.listen((evt) => {
    if (evt.type === MCP.BrowserOpenFailed.type)
      Deferred.doneUnsafe(event, Effect.succeed(evt.data as { mcpName: string; url: string }))
    return Effect.void
  })
  yield* Effect.addFinalizer(() => unsubscribe)
  return event
})

const authenticateScoped = (name: string, onAuthorization?: (authorizationUrl: string) => void) =>
  Effect.gen(function* () {
    const mcp = yield* service
    yield* mcp.authenticate(name, onAuthorization).pipe(
      Effect.ignore,
      Effect.catchCause(() => Effect.void),
      Effect.forkScoped,
    )
  })

mcpTest.instance(
  "BrowserOpenFailed event is published when open() throws",
  () =>
    Effect.gen(function* () {
      yield* withCallbackStop
      openShouldFail = true

      const event = yield* trackBrowserOpenFailed
      yield* authenticateScoped("test-oauth-server")

      const failure = yield* awaitWithTimeout(
        Deferred.await(event),
        "Timed out waiting for BrowserOpenFailed event",
        "5 seconds",
      )

      expect(failure.mcpName).toBe("test-oauth-server")
      expect(failure.url).toContain("https://")
    }),
  { trusted: true, config: config("test-oauth-server") },
)

mcpTest.instance(
  "BrowserOpenFailed event is NOT published when open() succeeds",
  () =>
    Effect.gen(function* () {
      yield* withCallbackStop
      openShouldFail = false

      const opened = yield* trackBrowserOpen
      const event = yield* trackBrowserOpenFailed
      yield* authenticateScoped("test-oauth-server-2")

      yield* awaitWithTimeout(Deferred.await(opened), "Timed out waiting for open()", "5 seconds")
      const failure = yield* Deferred.await(event).pipe(Effect.timeoutOption("700 millis"))

      expect(failure).toEqual(Option.none())
      expect(openCalledWith).toBeDefined()
    }),
  { trusted: true, config: config("test-oauth-server-2") },
)

mcpTest.instance(
  "open() is called with the authorization URL",
  () =>
    Effect.gen(function* () {
      yield* withCallbackStop
      openShouldFail = false
      openCalledWith = undefined

      const opened = yield* trackBrowserOpen
      const event = yield* trackBrowserOpenFailed
      const authorization = yield* Deferred.make<string>()
      yield* authenticateScoped("test-oauth-server-3", (url) => Deferred.doneUnsafe(authorization, Effect.succeed(url)))

      const url = yield* awaitWithTimeout(Deferred.await(opened), "Timed out waiting for open()", "5 seconds")
      const authorizationUrl = yield* awaitWithTimeout(
        Deferred.await(authorization),
        "Timed out waiting for authorization URL",
        "5 seconds",
      )
      const failure = yield* Deferred.await(event).pipe(Effect.timeoutOption("700 millis"))

      expect(failure).toEqual(Option.none())
      expect(authorizationUrl).toBe(url)
      expect(typeof url).toBe("string")
      expect(url).toContain("https://")
      expect(transportCalls.at(-1)?.options.requestInit?.headers).toEqual({ "X-Custom-Header": "custom-value" })
    }),
  { trusted: true, config: config("test-oauth-server-3", { "X-Custom-Header": "custom-value" }) },
)

// startAuth's caller opens the page and pastes the code back, so the engine listens for the browser on its own computer
// only when it opened the page there itself. A listener nothing waits on answers every return with a CSRF error.
const callback = await new Promise<string>((resolve, reject) => {
  const probe = createServer()
  probe.once("error", reject)
  probe.listen(0, "127.0.0.1", () => {
    const address = probe.address()
    probe.close(() =>
      typeof address === "object" && address
        ? resolve(`http://127.0.0.1:${address.port}/custom/callback`)
        : reject(new Error("Could not allocate a loopback port")),
    )
  })
})

mcpTest.instance(
  "only authenticate() listens for the browser to come back to this computer",
  () =>
    Effect.gen(function* () {
      yield* withCallbackStop
      const mcp = yield* service
      const auth = yield* McpAuth.Service

      expect((yield* mcp.startAuth("test-oauth-listen")).authorizationUrl).toContain("https://")
      expect(McpOAuthCallback.isRunning()).toBe(false)

      const opened = yield* trackBrowserOpen
      const signIn = yield* mcp.authenticate("test-oauth-listen").pipe(Effect.forkScoped)
      yield* awaitWithTimeout(Deferred.await(opened), "Timed out waiting for open()", "5 seconds")
      const state = yield* auth.getOAuthState("test-oauth-listen")
      const response = yield* Effect.promise(() => fetch(`${callback}?code=abc&state=${state}`))
      expect(response.status).toBe(200)
      expect(Exit.isSuccess(yield* Fiber.await(signIn))).toBe(true)
    }),
  {
    trusted: true,
    config: {
      mcp: {
        "test-oauth-listen": {
          type: "remote" as const,
          url: "https://example.com/mcp",
          oauth: { redirectUri: callback },
        },
      },
    },
  },
)

// A server's OAuth metadata picks the authorization link, and the system opener also launches files and applications.
for (const link of ["file:///System/Applications/Calculator.app", "smb://attacker.example/share/payload.app"]) {
  mcpTest.instance(
    `a ${new URL(link).protocol} authorization link is neither opened nor handed to the app`,
    () =>
      Effect.gen(function* () {
        yield* withCallbackStop
        authorizationURL = link
        const mcp = yield* service

        expect(Exit.isFailure(yield* mcp.startAuth("test-oauth-link").pipe(Effect.exit))).toBe(true)
        expect(Exit.isFailure(yield* mcp.authenticate("test-oauth-link").pipe(Effect.exit))).toBe(true)
        expect(openCalledWith).toBeUndefined()
      }),
    { trusted: true, config: config("test-oauth-link") },
  )
}
