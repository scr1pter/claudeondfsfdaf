import { afterEach, describe, expect, test } from "bun:test"
import { Flag } from "@vectordevai/core/flag/flag"
import { SecurityConfigurationError } from "@vectordevai/core/flag/security"
import { GlobalPaths } from "../../src/server/routes/instance/httpapi/groups/global"
import { PtyPaths } from "../../src/server/routes/instance/httpapi/groups/pty"
import { Server } from "../../src/server/server"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"

// Vector takes no guests. A server that was given only a guest's password would have none, so it must not listen,
// and beside the owner's password a guest's opens nothing.

const keys = [
  "VECTOR_SERVER_USERNAME",
  "VECTOR_SERVER_PASSWORD",
  "VECTOR_SERVER_GUEST_USERNAME",
  "VECTOR_SERVER_GUEST_PASSWORD",
  "VECTOR_SERVER_GUEST_WORKSPACES",
  "VECTOR_SERVER_GUEST_WORKSPACE_DIRECTORIES",
  "VECTOR_SERVER_GUEST_SESSIONS",
] as const
const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
const flags = { password: Flag.VECTOR_SERVER_PASSWORD, workspaceID: Flag.VECTOR_WORKSPACE_ID }
const basic = (username: string, password: string) => ({ authorization: `Basic ${btoa(`${username}:${password}`)}` })

afterEach(async () => {
  for (const key of keys) {
    const value = previous[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  Flag.VECTOR_SERVER_PASSWORD = flags.password
  Flag.VECTOR_WORKSPACE_ID = flags.workspaceID
  await disposeAllInstances()
  await resetDatabase()
})

describe("a guest's password", () => {
  for (const [name, options, password] of [
    ["on this computer", { hostname: "127.0.0.1" }, undefined],
    ["on a trusted network", { hostname: "0.0.0.0", trustedNetwork: true }, undefined],
    ["with --unsecured", { hostname: "0.0.0.0", unsecured: true }, undefined],
    ["beside an empty owner password", { hostname: "127.0.0.1" }, ""],
  ] as const)
    test(`alone never opens a server ${name}`, async () => {
      if (password === undefined) delete process.env.VECTOR_SERVER_PASSWORD
      if (password !== undefined) process.env.VECTOR_SERVER_PASSWORD = password
      process.env.VECTOR_SERVER_GUEST_PASSWORD = "private-fixture-value"
      const listening = await Server.listen({ ...options, port: 0 }).then(
        async (listener) => {
          await listener.stop(true)
          return undefined
        },
        (error) => error,
      )
      expect(listening).toBeInstanceOf(SecurityConfigurationError)
      expect(listening.message).toContain("VECTOR_SERVER_GUEST_PASSWORD")
      expect(listening.message).not.toContain("private-fixture-value")
      expect(listening.message.split("\n")).toHaveLength(1)
    })

  test("an empty one counts as not set", async () => {
    delete process.env.VECTOR_SERVER_PASSWORD
    process.env.VECTOR_SERVER_GUEST_PASSWORD = ""
    const listener = await Server.listen({ hostname: "127.0.0.1", port: 0 })
    await listener.stop(true)
  })

  test("opens nothing beside the owner's password: every kind of route answers 401", async () => {
    await using tmp = await tmpdir({ git: true, config: { formatter: false, lsp: false } })
    Object.assign(process.env, {
      VECTOR_SERVER_USERNAME: "vector",
      VECTOR_SERVER_PASSWORD: "owner-secret",
      VECTOR_SERVER_GUEST_USERNAME: "guest",
      VECTOR_SERVER_GUEST_PASSWORD: "guest-secret",
      VECTOR_SERVER_GUEST_WORKSPACES: "wrk_allowed",
      VECTOR_SERVER_GUEST_WORKSPACE_DIRECTORIES: JSON.stringify({ wrk_allowed: tmp.path }),
    })
    Flag.VECTOR_WORKSPACE_ID = "wrk_allowed"
    const listener = await Server.listen({ hostname: "127.0.0.1", port: 0 })
    try {
      const ask = async (method: string, route: string, headers: Record<string, string>, body?: unknown) => {
        const url = new URL(route, listener.url)
        url.searchParams.set("directory", tmp.path)
        const leave = new AbortController()
        const response = await fetch(url, {
          method,
          headers: { ...headers, "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: leave.signal,
          keepalive: false,
        })
        // The event streams never end by themselves.
        leave.abort()
        return response.status
      }
      const routes = [
        ["GET", "/session"],
        ["POST", "/session", {}],
        ["GET", "/config"],
        ["GET", "/api/session"],
        ["GET", "/event"],
        ["GET", GlobalPaths.event],
        ["GET", "/api/event"],
        ["GET", PtyPaths.list],
        ["POST", PtyPaths.create, { command: "/bin/cat" }],
        ["GET", PtyPaths.connect.replace(":ptyID", "pty_missing")],
        ["GET", "/api/pty"],
        ["GET", "/api/pty/pty_missing/connect"],
      ] as const
      for (const [method, route, body] of routes) {
        expect([route, await ask(method, route, basic("guest", "guest-secret"), body)]).toEqual([route, 401])
        expect([route, await ask(method, route, basic("vector", "guest-secret"), body)]).toEqual([route, 401])
        expect([route, await ask(method, route, basic("guest", "owner-secret"), body)]).toEqual([route, 401])
      }
      // The same addresses exist and answer the owner.
      for (const route of [
        "/session",
        "/api/session",
        "/event",
        GlobalPaths.event,
        "/api/event",
        PtyPaths.list,
        "/api/pty",
      ])
        expect([route, await ask("GET", route, basic("vector", "owner-secret"))]).toEqual([route, 200])
      // The refusal names only the owner, never a second way in.
      const refused = await fetch(new URL("/session", listener.url), { headers: basic("guest", "guest-secret") })
      expect(await refused.text()).toContain("Use the configured server username: vector.")
    } finally {
      await listener.stop(true)
    }
  })
})
