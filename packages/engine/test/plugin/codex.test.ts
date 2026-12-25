import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import os from "os"
import { OpenAITransport } from "../../src/plugin/openai/transport"
import { ZdrOrigins } from "@vectordevai/core/zdr/origins"
import { CHATGPT_SIGN_IN_UNAVAILABLE, applyRemoteProviderPolicy } from "@vectordevai/core/provider-policy"
import {
  CodexAuthPlugin,
  parseJwtClaims,
  extractAccountIdFromClaims,
  extractAccountId,
  renderOAuthError,
  type IdTokenClaims,
} from "../../src/plugin/openai/codex"
import { ProviderAuth } from "../../src/provider/auth"
import { webSocketTransport } from "../../src/plugin"
import { TITLE_HEADER } from "../../src/plugin/openai/ws-pool"

function createTestJwt(payload: object): string {
  const header = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url")
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url")
  return `${header}.${body}.sig`
}

// Vector's built-in Sign in with ChatGPT is off (owner decision, 23 October 2026). These tests run the flow with a
// registration of Vector's own, as VECTOR_OPENAI_OAUTH_CLIENT_ID supplies one; its sign-ins carry its stamp.
const owned = "vector-owned-test-registration"
const stamp = { clientId: owned, enterpriseUrl: "https://auth.openai.com" }

test("without a registration of Vector's own, OpenAI offers only an API key and a saved ChatGPT sign-in is unused", async () => {
  const hooks = await CodexAuthPlugin({} as never)
  expect(ProviderAuth.visibleMethods(hooks.auth!).map((method) => method.label)).toEqual(["Manually enter API Key"])
  const browser = hooks.auth!.methods[0]
  if (browser.type !== "oauth") throw new Error("expected the browser OAuth method")
  await expect(browser.authorize()).rejects.toThrow(CHATGPT_SIGN_IN_UNAVAILABLE)
  const oauth = { type: "oauth" as const, refresh: "placeholder", access: "placeholder", expires: 0 }
  // Neither a Codex CLI-era sign-in nor one stamped with any registration is used.
  expect(await hooks.auth!.loader!(async () => oauth, { models: {} } as never)).toEqual({})
  expect(await hooks.auth!.loader!(async () => ({ ...oauth, ...stamp }), { models: {} } as never)).toEqual({})
})

describe("plugin.codex", () => {
  const before = process.env.VECTOR_OPENAI_OAUTH_CLIENT_ID
  beforeAll(() => {
    process.env.VECTOR_OPENAI_OAUTH_CLIENT_ID = owned
  })
  afterAll(() => {
    if (before === undefined) delete process.env.VECTOR_OPENAI_OAUTH_CLIENT_ID
    else process.env.VECTOR_OPENAI_OAUTH_CLIENT_ID = before
  })

  test("a ChatGPT sign-in keeps every GPT-5 and GPT-6 model at no cost and drops older OpenAI models", async () => {
    const hooks = await CodexAuthPlugin({} as never)
    const ids = [
      "gpt-6-astra",
      "gpt-6-sol",
      "gpt-6.1-sol",
      "gpt-5.6-sol",
      "gpt-5.5",
      "codex-mini-latest",
      "gpt-4o",
      "o3",
    ]
    const provider = {
      models: Object.fromEntries(
        ids.map((id) => [
          id,
          {
            id,
            api: { id },
            cost: { input: 1, output: 2, cache: { read: 0, write: 0 } },
            limit: { context: 1_050_000, output: 128_000 },
          },
        ]),
      ),
    }
    const models = await hooks.provider!.models!(provider as never, { auth: { type: "oauth", ...stamp } } as never)
    expect(Object.keys(models).sort()).toEqual(
      ["codex-mini-latest", "gpt-5.5", "gpt-5.6-sol", "gpt-6-astra", "gpt-6-sol", "gpt-6.1-sol"].sort(),
    )
    // The plan pays for the steps, which the app labels as covered by the ChatGPT plan rather than unpriced.
    expect(models["gpt-6-astra"].cost).toEqual({ input: 0, output: 0, cache: { read: 0, write: 0 }, plan: true })
    // The Codex backend's 272K window, not the API's 1,050,000.
    expect(models["gpt-6-astra"].limit).toEqual({ context: 400_000, input: 272_000, output: 128_000 })
    expect(models["gpt-6.1-sol"].limit.input).toBe(272_000)
    expect(models["codex-mini-latest"].limit.context).toBe(1_050_000)
  })

  test("escapes provider errors in callback HTML", () => {
    const error = `</div><script>alert("xss" & 'more')</script>`
    const html = renderOAuthError(error)

    expect(html).toContain("&lt;/div&gt;&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;more&#39;)&lt;/script&gt;")
    expect(html).not.toContain(error)
  })

  describe("parseJwtClaims", () => {
    test("parses valid JWT with claims", () => {
      const payload = { email: "test@example.com", chatgpt_account_id: "acc-123" }
      const jwt = createTestJwt(payload)
      const claims = parseJwtClaims(jwt)
      expect(claims).toEqual(payload)
    })

    test("returns undefined for JWT with less than 3 parts", () => {
      expect(parseJwtClaims("invalid")).toBeUndefined()
      expect(parseJwtClaims("only.two")).toBeUndefined()
    })

    test("returns undefined for invalid base64", () => {
      expect(parseJwtClaims("a.!!!invalid!!!.b")).toBeUndefined()
    })

    test("returns undefined for invalid JSON payload", () => {
      const header = Buffer.from("{}").toString("base64url")
      const invalidJson = Buffer.from("not json").toString("base64url")
      expect(parseJwtClaims(`${header}.${invalidJson}.sig`)).toBeUndefined()
    })
  })

  describe("extractAccountIdFromClaims", () => {
    test("extracts chatgpt_account_id from root", () => {
      const claims: IdTokenClaims = { chatgpt_account_id: "acc-root" }
      expect(extractAccountIdFromClaims(claims)).toBe("acc-root")
    })

    test("extracts chatgpt_account_id from nested https://api.openai.com/auth", () => {
      const claims: IdTokenClaims = {
        "https://api.openai.com/auth": { chatgpt_account_id: "acc-nested" },
      }
      expect(extractAccountIdFromClaims(claims)).toBe("acc-nested")
    })

    test("prefers root over nested", () => {
      const claims: IdTokenClaims = {
        chatgpt_account_id: "acc-root",
        "https://api.openai.com/auth": { chatgpt_account_id: "acc-nested" },
      }
      expect(extractAccountIdFromClaims(claims)).toBe("acc-root")
    })

    test("extracts from organizations array as fallback", () => {
      const claims: IdTokenClaims = {
        organizations: [{ id: "org-123" }, { id: "org-456" }],
      }
      expect(extractAccountIdFromClaims(claims)).toBe("org-123")
    })

    test("returns undefined when no accountId found", () => {
      const claims: IdTokenClaims = { email: "test@example.com" }
      expect(extractAccountIdFromClaims(claims)).toBeUndefined()
    })
  })

  describe("extractAccountId", () => {
    test("extracts from id_token first", () => {
      const idToken = createTestJwt({ chatgpt_account_id: "from-id-token" })
      const accessToken = createTestJwt({ chatgpt_account_id: "from-access-token" })
      expect(
        extractAccountId({
          id_token: idToken,
          access_token: accessToken,
          refresh_token: "rt",
        }),
      ).toBe("from-id-token")
    })

    test("falls back to access_token when id_token has no accountId", () => {
      const idToken = createTestJwt({ email: "test@example.com" })
      const accessToken = createTestJwt({
        "https://api.openai.com/auth": { chatgpt_account_id: "from-access" },
      })
      expect(
        extractAccountId({
          id_token: idToken,
          access_token: accessToken,
          refresh_token: "rt",
        }),
      ).toBe("from-access")
    })

    test("returns undefined when no tokens have accountId", () => {
      const token = createTestJwt({ email: "test@example.com" })
      expect(
        extractAccountId({
          id_token: token,
          access_token: token,
          refresh_token: "rt",
        }),
      ).toBeUndefined()
    })

    test("handles missing id_token", () => {
      const accessToken = createTestJwt({ chatgpt_account_id: "acc-123" })
      expect(
        extractAccountId({
          id_token: "",
          access_token: accessToken,
          refresh_token: "rt",
        }),
      ).toBe("acc-123")
    })
  })

  test("installs HTTP transport by default and websocket transport when enabled", async () => {
    const disabled = await CodexAuthPlugin({} as never)
    const enabled = await CodexAuthPlugin({} as never, { webSockets: { signIn: true, apiKey: true } })

    const disabledOptions = await disabled.auth!.loader!(
      async () => ({ type: "api", key: "sk-test" }) as never,
      {} as never,
    )
    const enabledOptions = await enabled.auth!.loader!(
      async () => ({ type: "api", key: "sk-test" }) as never,
      {} as never,
    )

    expect(disabledOptions.fetch).toBeFunction()
    expect(enabledOptions.fetch).toBeFunction()
    // Zero data retention decides the HTTP transport's calls as the SDK's own; the WebSocket stays a forwarding fetch,
    // and a call it holds takes the HTTP one instead.
    expect(ZdrOrigins.isAuthOnly(disabledOptions.fetch)).toBe(true)
    expect(ZdrOrigins.isAuthOnly(enabledOptions.fetch)).toBe(false)
    expect(ZdrOrigins.heldFetch(disabledOptions.fetch)).toBe(disabledOptions.fetch)
    expect(ZdrOrigins.isAuthOnly(ZdrOrigins.heldFetch(enabledOptions.fetch))).toBe(true)
    await enabled.dispose?.()
  })

  test("API-key HTTP requests strip internal headers and report redacted transport timing", async () => {
    const received: { headers: Headers; body: string; method: string }[] = []
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        received.push({ headers: request.headers, body: await request.text(), method: request.method })
        return new Response("private-response", { status: 201, headers: { "x-upstream": "kept" } })
      },
    })
    const events: OpenAITransport.Diagnostic[] = []
    const hooks = await CodexAuthPlugin({} as never, { onTransportDiagnostic: (event) => events.push(event) })
    try {
      const options = await hooks.auth!.loader!(
        async () => ({ type: "api", key: "private-api-key" }) as never,
        {} as never,
      )
      if (typeof options.fetch !== "function") throw new Error("Expected plugin fetch")
      const response = await options.fetch(
        new Request(new URL("/v1/responses", server.url), {
          method: "POST",
          headers: {
            "X-Vector-Request-Id": "native-id",
            "X-Vector-Title": "true",
            authorization: "Bearer private-auth",
          },
          body: "private-prompt",
        }),
      )
      expect(response.status).toBe(201)
      expect(response.headers.get("x-upstream")).toBe("kept")
      expect(await response.text()).toBe("private-response")
      expect(received[0].method).toBe("POST")
      expect(received[0].body).toBe("private-prompt")
      expect(received[0].headers.get("authorization")).toBe("Bearer private-auth")
      expect(received[0].headers.has("x-vector-request-id")).toBe(false)
      expect(received[0].headers.has("x-vector-title")).toBe(false)
      expect(events.every((event) => event.requestID === "native-id" && event.transport === "http")).toBe(true)
      expect(events.map((event) => event.phase)).toEqual(["selected", "connected", "first_frame", "terminal"])
      expect(JSON.stringify(events)).not.toContain("private-")
    } finally {
      await hooks.dispose?.()
      await server.stop(true)
    }
  })

  test("a ChatGPT sign-in names the Codex endpoint as the connection to open early, unless a WebSocket carries it", async () => {
    const oauth = async () =>
      ({ type: "oauth", refresh: "placeholder", access: "placeholder", expires: 0, ...stamp }) as never
    const http = await CodexAuthPlugin({} as never, { codexApiEndpoint: "https://codex.example/backend/responses" })
    const websocket = await CodexAuthPlugin({} as never, {
      codexApiEndpoint: "https://codex.example/backend/responses",
      webSockets: { signIn: true, apiKey: false },
    })

    expect((await http.auth!.loader!(oauth, { models: {} } as never)).preconnect).toBe("https://codex.example")
    expect((await websocket.auth!.loader!(oauth, { models: {} } as never)).preconnect).toBeUndefined()
    // An API key leaves requests on the SDK's own endpoint, which needs no name.
    expect(
      (await http.auth!.loader!(async () => ({ type: "api", key: "sk-test" }) as never, {} as never)).preconnect,
    ).toBeUndefined()
    await websocket.dispose?.()
  })

  test("offers ChatGPT sign-in alongside API keys and uses a cached ChatGPT credential", async () => {
    const hooks = await CodexAuthPlugin({} as never)
    expect(hooks.auth?.methods.map((method) => method.label)).toEqual([
      "ChatGPT Pro/Plus (browser)",
      "ChatGPT Pro/Plus (headless)",
      "Manually enter API Key",
    ])
    const options = await hooks.auth!.loader!(
      async () => ({
        type: "oauth",
        refresh: "placeholder",
        access: "placeholder",
        expires: 0,
        ...stamp,
      }),
      { models: {} } as never,
    )
    expect(Object.keys(options)).not.toHaveLength(0)
  })

  test("refreshes a saved ChatGPT sign-in as Vector and stamps the registration it came from", async () => {
    const requests: Array<{ path: string; body: string; authorization: string | null; agent: string | null }> = []
    using server = Bun.serve({
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname
        requests.push({
          path,
          body: await request.text(),
          authorization: request.headers.get("authorization"),
          agent: request.headers.get("user-agent"),
        })
        if (path === "/oauth/token")
          return Response.json({ access_token: "test-access", refresh_token: "test-refresh", expires_in: 3600 })
        return Response.json({ ok: true })
      },
    })
    const saved: unknown[] = []
    const hooks = await CodexAuthPlugin(
      { client: { auth: { set: async (input: unknown) => saved.push(input) } } } as never,
      { issuer: server.url.toString(), codexApiEndpoint: new URL("/responses", server.url).href },
    )
    // A Codex CLI-era sign-in, saved before 1.99.104 with no registration stamp, is not used with Vector's own.
    expect(
      await hooks.auth!.loader!(
        async () => ({ type: "oauth", refresh: "placeholder", access: "placeholder", expires: 0 }),
        { models: {} } as never,
      ),
    ).toEqual({})
    const options = await hooks.auth!.loader!(
      async () => ({ type: "oauth", refresh: "placeholder", access: "placeholder", expires: 0, ...stamp }),
      { models: {} } as never,
    )
    const response = await (options.fetch as typeof fetch)("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { authorization: "Bearer placeholder" },
      body: "{}",
    })
    expect(response.ok).toBe(true)
    expect(requests.map((request) => request.path)).toEqual(["/oauth/token", "/responses"])
    expect(new URLSearchParams(requests[0].body).get("client_id")).toBe(owned)
    expect(requests[0].agent).toStartWith("vector/")
    expect(requests[1].authorization).toBe("Bearer test-access")
    expect(saved).toEqual([
      {
        path: { id: "openai" },
        body: expect.objectContaining({
          type: "oauth",
          access: "test-access",
          refresh: "test-refresh",
          clientId: owned,
          enterpriseUrl: "https://auth.openai.com",
        }),
      },
    ])
    const headers = { headers: {} as Record<string, string> }
    await hooks["chat.headers"]!({ model: { providerID: "openai" }, sessionID: "session" } as never, headers as never)
    expect(headers.headers.originator).toBe("vector")
    expect(headers.headers["User-Agent"]).toStartWith("vector/")
  })

  test("a ChatGPT sign-in continues its conversation over the Responses WebSocket by default", async () => {
    await using backend = signInBackend()
    const hooks = await CodexAuthPlugin(backend.plugin, {
      issuer: backend.url,
      codexApiEndpoint: `${backend.url}/responses`,
      webSockets: webSocketTransport({ enabled: false, disabled: false, channel: "latest" }),
    })
    const send = await signedIn(hooks, backend)

    expect(await (await send([user])).text()).toContain("response.completed")
    expect(await (await send([user, call, result])).text()).toContain("response.completed")
    expect(await (await send([user], { [TITLE_HEADER]: "true" })).text()).toBe("http")

    expect(backend.upgrades).toEqual([
      { authorization: `Bearer ${backend.access}`, account: "acct-1", beta: "responses_websockets=2026-02-06" },
    ])
    expect(backend.frames.map((frame) => [frame.previous_response_id, frame.input])).toEqual([
      [undefined, [user]],
      ["resp_1", [result]],
    ])
    expect(backend.http).toEqual(["/oauth/token", "/responses"])
    await hooks.dispose?.()
  })

  test("the WebSocket opt-out keeps a ChatGPT sign-in on HTTP", async () => {
    await using backend = signInBackend()
    const hooks = await CodexAuthPlugin(backend.plugin, {
      issuer: backend.url,
      codexApiEndpoint: `${backend.url}/responses`,
      webSockets: webSocketTransport({ enabled: true, disabled: true, channel: "latest" }),
    })
    const send = await signedIn(hooks, backend)

    expect(await (await send([user])).text()).toBe("http")
    expect(backend.upgrades).toEqual([])
    expect(backend.http).toEqual(["/oauth/token", "/responses"])
    await hooks.dispose?.()
  })

  test("a headless ChatGPT sign-in identifies as Vector and stamps the registration it came from", async () => {
    const requests: Array<{ path: string; body: string; agent: string | null }> = []
    using server = Bun.serve({
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname
        requests.push({ path, body: await request.text(), agent: request.headers.get("user-agent") })
        if (path === "/api/accounts/deviceauth/usercode")
          return Response.json({ device_auth_id: "device-placeholder", user_code: "CODE-1234", interval: "1" })
        if (path === "/api/accounts/deviceauth/token")
          return Response.json({ authorization_code: "code-placeholder", code_verifier: "verifier-placeholder" })
        return Response.json({ access_token: "test-access", refresh_token: "test-refresh", expires_in: 3600 })
      },
    })
    const hooks = await CodexAuthPlugin({} as never, { issuer: server.url.origin })
    const method = hooks.auth!.methods[1]
    if (method.type !== "oauth") throw new Error("expected the headless OAuth method")
    const authorization = await method.authorize()
    if (authorization.method !== "auto") throw new Error("expected an automatic callback")
    expect(authorization.url).toBe(`${server.url.origin}/codex/device`)
    expect(authorization.instructions).toBe("Enter code: CODE-1234")
    expect(await authorization.callback()).toMatchObject({
      type: "success",
      access: "test-access",
      refresh: "test-refresh",
      clientId: owned,
      enterpriseUrl: "https://auth.openai.com",
    })
    expect(requests.map((request) => request.path)).toEqual([
      "/api/accounts/deviceauth/usercode",
      "/api/accounts/deviceauth/token",
      "/oauth/token",
    ])
    expect(new URLSearchParams(requests[2].body).get("client_id")).toBe(owned)
    expect(requests.every((request) => request.agent?.startsWith("vector/"))).toBe(true)
  })

  test("the owner's off-switch hides ChatGPT sign-in, refuses a new one and stops a saved one without shifting method indexes", async () => {
    const requests: string[] = []
    using server = Bun.serve({
      port: 0,
      fetch(request) {
        requests.push(request.url)
        return Response.json({})
      },
    })
    const hooks = await CodexAuthPlugin({} as never, { issuer: server.url.toString() })
    // Picked from a list read before the owner switched sign-in off.
    const browser = hooks.auth!.methods[0]
    const provider = { models: { "gpt-5.5": { id: "gpt-5.5", api: { id: "gpt-5.5" } } } }
    const oauth = { type: "oauth" as const, refresh: "placeholder", access: "placeholder", expires: 0, ...stamp }
    applyRemoteProviderPolicy({ chatgptSignIn: false })
    try {
      expect(ProviderAuth.visibleMethods(hooks.auth!).map((method) => method.label)).toEqual(["Manually enter API Key"])
      // Clients pick by index, so the plugin's own list keeps the ChatGPT methods in place.
      expect(hooks.auth!.methods.map((method) => method.type)).toEqual(["oauth", "oauth", "api"])
      if (browser.type !== "oauth") throw new Error("expected the browser OAuth method")
      await expect(browser.authorize()).rejects.toThrow(CHATGPT_SIGN_IN_UNAVAILABLE)
      expect(await hooks.auth!.loader!(async () => oauth, { models: {} } as never)).toEqual({})
      expect(await hooks.provider!.models!(provider as never, { auth: oauth } as never)).toBe(provider.models as never)
    } finally {
      applyRemoteProviderPolicy({ chatgptSignIn: true })
    }
    expect(ProviderAuth.visibleMethods(hooks.auth!)).toHaveLength(3)
    expect(requests).toEqual([])
  })

  describe("browser sign-in callback server", () => {
    const start = async (options: Parameters<typeof CodexAuthPlugin>[1] = {}) => {
      const hooks = await CodexAuthPlugin({} as never, options)
      const method = hooks.auth!.methods[0]
      if (method.type !== "oauth") throw new Error("expected the browser OAuth method")
      const authorization = await method.authorize()
      if (authorization.method !== "auto") throw new Error("expected an automatic callback")
      return {
        state: new URL(authorization.url).searchParams.get("state")!,
        // Settle into a value right away, as the sign-in dialog awaits it, so a rejection is never unhandled.
        failure: authorization.callback().then(
          () => undefined,
          (error: Error) => error.message,
        ),
      }
    }
    const reachable = (host: string) =>
      fetch(`http://${host}:1455/`, { signal: AbortSignal.timeout(2_000) }).then(
        () => true,
        () => false,
      )

    test("listens on loopback only and closes after a provider error", async () => {
      const attempt = await start()
      expect(await reachable("127.0.0.1")).toBe(true)
      // A wildcard listen (no host) binds "::" dual-stack, which answers on IPv6 loopback too. This holds
      // on any machine, unlike the LAN check below, which needs a non-internal IPv4 address.
      expect(await reachable("[::1]")).toBe(false)
      const lan = Object.values(os.networkInterfaces())
        .flatMap((items) => items ?? [])
        .find((item) => item.family === "IPv4" && !item.internal)
      if (lan) expect(await reachable(lan.address)).toBe(false)

      const response = await fetch(
        `http://127.0.0.1:1455/auth/callback?error=access_denied&state=${encodeURIComponent(attempt.state)}`,
      )
      expect(response.status).toBe(200)
      expect(await attempt.failure).toBe("access_denied")
      expect(await reachable("127.0.0.1")).toBe(false)
    })

    test("ignores cancel and error requests that do not carry the sign-in state", async () => {
      const attempt = await start()

      expect((await fetch("http://127.0.0.1:1455/cancel")).status).toBe(400)
      expect((await fetch("http://127.0.0.1:1455/auth/callback?error=access_denied&state=wrong")).status).toBe(400)
      expect((await fetch("http://127.0.0.1:1455/auth/callback?code=stolen")).status).toBe(400)
      expect(await Promise.race([attempt.failure, Bun.sleep(50).then(() => "pending")])).toBe("pending")

      expect((await fetch(`http://127.0.0.1:1455/cancel?state=${encodeURIComponent(attempt.state)}`)).status).toBe(200)
      expect(await attempt.failure).toBe("Login cancelled")
      expect(await reachable("127.0.0.1")).toBe(false)
    })

    test("closes after a sign-in times out", async () => {
      const attempt = await start({ callbackTimeout: 50 })
      expect(await reachable("127.0.0.1")).toBe(true)
      expect(await attempt.failure).toBe("OAuth callback timeout - authorization took too long")
      expect(await reachable("127.0.0.1")).toBe(false)
    })

    test("a newer sign-in replaces an unfinished one and keeps the server up", async () => {
      const first = await start()
      const second = await start()
      expect(await first.failure).toBe("Login cancelled")
      expect(await reachable("127.0.0.1")).toBe(true)

      await fetch(`http://127.0.0.1:1455/cancel?state=${encodeURIComponent(second.state)}`)
      expect(await second.failure).toBe("Login cancelled")
      expect(await reachable("127.0.0.1")).toBe(false)
    })
  })
})

const user = { role: "user", content: [{ type: "input_text", text: "fix the failing test" }] }
const call = { type: "function_call", call_id: "call_1", name: "bash", arguments: "{}" }
const result = { type: "function_call_output", call_id: "call_1", output: "1 pass" }

// The sign-in token endpoint plus a Responses endpoint that answers HTTP and WebSocket requests, as chatgpt.com does.
function signInBackend() {
  const access = createTestJwt({ chatgpt_account_id: "acct-1" })
  const upgrades: Array<{ authorization: string | null; account: string | null; beta: string | null }> = []
  const frames: Array<Record<string, unknown>> = []
  const http: string[] = []
  // The saved credential: expired at first, then whatever the refresh stored.
  let auth: Record<string, unknown> = {
    type: "oauth",
    refresh: "placeholder",
    access: "placeholder",
    expires: 0,
    ...stamp,
  }
  const server = Bun.serve({
    port: 0,
    fetch(request, server) {
      const path = new URL(request.url).pathname
      if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
        upgrades.push({
          authorization: request.headers.get("authorization"),
          account: request.headers.get("chatgpt-account-id"),
          beta: request.headers.get("openai-beta"),
        })
        return server.upgrade(request) ? undefined : new Response("upgrade failed", { status: 400 })
      }
      http.push(path)
      if (path === "/oauth/token")
        return Response.json({ access_token: access, refresh_token: "test-refresh", expires_in: 3600 })
      return new Response("http")
    },
    websocket: {
      message(socket, raw) {
        frames.push(JSON.parse(String(raw)))
        const id = `resp_${frames.length}`
        const item = { ...call, id: `fc_${frames.length}`, status: "completed" }
        const usage = { input_tokens: 10, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1 }
        socket.send(JSON.stringify({ type: "response.created", response: { id } }))
        socket.send(JSON.stringify({ type: "response.output_item.added", output_index: 0, item }))
        socket.send(JSON.stringify({ type: "response.output_item.done", output_index: 0, item }))
        socket.send(JSON.stringify({ type: "response.completed", response: { id, output: [item], usage } }))
      },
    },
  })
  return {
    url: server.url.origin,
    access,
    plugin: {
      client: { auth: { set: async (input: { body: Record<string, unknown> }) => (auth = input.body) } },
    } as never,
    auth: async () => auth as never,
    upgrades,
    frames,
    http,
    async [Symbol.asyncDispose]() {
      await server.stop(true)
    },
  }
}

async function signedIn(hooks: Awaited<ReturnType<typeof CodexAuthPlugin>>, backend: ReturnType<typeof signInBackend>) {
  const options = await hooks.auth!.loader!(backend.auth, { models: {} } as never)
  return (input: unknown[], headers: Record<string, string> = {}) =>
    (options.fetch as typeof fetch)("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { "session-id": "session-1", ...headers },
      body: JSON.stringify({
        model: "gpt-6.1-sol",
        instructions: "You are Vector.",
        store: false,
        stream: true,
        input,
      }),
    })
}
