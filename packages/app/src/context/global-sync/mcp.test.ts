import { describe, expect, test } from "bun:test"
import type { McpStatus } from "@vectordevai/sdk/v2/client"
import { addMcp, toggleMcp } from "./mcp"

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
  // name and nothing stored. `stored` is what the status query reads back afterwards.
  const run = (answer: Record<string, McpStatus> | undefined, stored?: McpStatus) => {
    const calls: string[] = []
    const result = addMcp({
      name: "x",
      add: async () => {
        calls.push("add")
        return answer
      },
      connect: async () => {
        calls.push("connect")
      },
      refresh: async () => {
        calls.push("refresh")
      },
      status: () => stored,
    })
    return { calls, result }
  }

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
})
