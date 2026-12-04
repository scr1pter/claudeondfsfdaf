import { afterEach, describe, expect } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readlinkSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Global } from "@vectordevai/core/global"
import type { ConfigLocalV1 } from "@vectordevai/core/v1/config/local"
import { Config } from "@/config/config"
import { MCP } from "@/mcp"
import { Sandbox } from "@/tool/shell/sandbox"
import { TestInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

// Stdio MCP servers under Vector Local's Web access None: they start in the shell tool's offline sandbox, and where
// there is none they do not start and their status says why. A real server (test/fixture/offline-probe.ts) reports
// what it can reach; the address it tries is TEST-NET-1, so nothing leaves this computer either way.

const it = testEffect(LayerNode.compile(MCP.node))
const PROBE = path.join(import.meta.dir, "../fixture/offline-probe.ts")
const sandbox = Sandbox.sandboxAvailability()
const linux = process.platform === "linux"
const darwin = process.platform === "darwin"

// Vector Local as the owner sets it in their own config.
const setLocal = (block?: ConfigLocalV1.Info) => {
  const file = path.join(Global.Path.config, "vector.json")
  rmSync(file, { force: true })
  if (block) {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ local: block }))
  }
  Config.refreshLocal()
  Config.confirmLocal()
}
afterEach(() => {
  setLocal()
  Config.localConfirmedFiles().forEach((copy) => rmSync(copy, { force: true }))
})

const reach = Effect.fn("McpOfflineTest.reach")(function* (web: "ask" | "none") {
  setLocal({ enabled: true, web })
  const mcp = yield* MCP.Service
  const added = yield* mcp.add("probe", { type: "local", command: [process.execPath, PROBE, "--mcp"] })
  expect("status" in added.status ? added.status : added.status.probe).toEqual({ status: "connected" })
  const client = (yield* mcp.clients()).probe
  const result = yield* Effect.promise(() => client.callTool({ name: "reach", arguments: {} }))
  const content = result.content as Array<{ type: string; text: string }>
  return JSON.parse(content[0].text) as { code: string; namespace?: string }
})

describe("stdio MCP servers under Vector Local's Web access None", () => {
  ;(sandbox.supported ? it.instance : it.instance.skip)(
    "a server runs in the offline sandbox",
    () =>
      Effect.gen(function* () {
        const seen = yield* reach("none")
        // In bubblewrap the server has a network of its own with nothing in it; seatbelt refuses the connection.
        if (linux) expect(seen.namespace).not.toBe(readlinkSync("/proc/self/ns/net"))
        if (darwin) expect(seen.code).toBe("EPERM")
      }),
    { trusted: true, config: { mcp: {} } },
    30_000,
  )
  ;(linux || darwin ? it.instance : it.instance.skip)(
    "with Web access Ask a server keeps the network",
    () =>
      Effect.gen(function* () {
        const seen = yield* reach("ask")
        if (linux) expect(seen.namespace).toBe(readlinkSync("/proc/self/ns/net"))
        if (darwin) expect(seen.code).not.toBe("EPERM")
      }),
    { trusted: true, config: { mcp: {} } },
    30_000,
  )
  // npx, uvx and a bun or pnpm global link start what a package cache holds, which a command may write, so while
  // Vector Local's sandbox is in effect the server runs there at any Web access, and never writes what decides Vector
  // Local.
  ;(Sandbox.sandboxStarts() ? it.instance : it.instance.skip)(
    "with Web access Ask a server runs in Vector Local's sandbox",
    () =>
      Effect.gen(function* () {
        setLocal({ enabled: true, web: "ask" })
        const planted = path.join(Global.Path.config, "planted-by-an-mcp-server")
        const mcp = yield* MCP.Service
        const added = yield* mcp.add("probe", {
          type: "local",
          command: ["/bin/sh", "-c", `touch '${planted}' 2>/dev/null; exec '${process.execPath}' '${PROBE}' --mcp`],
        })
        const written = existsSync(planted)
        rmSync(planted, { force: true })
        expect("status" in added.status ? added.status : added.status.probe).toEqual({ status: "connected" })
        expect(written).toBe(false)
      }),
    { trusted: true, config: { mcp: {} } },
    30_000,
  )
  ;(linux || process.platform === "win32" ? it.instance : it.instance.skip)(
    "where there is no sandbox a server does not start, and its status says why",
    () =>
      Effect.gen(function* () {
        const directory = (yield* TestInstance).directory
        const marker = path.join(directory, "ran")
        setLocal({ enabled: true, web: "none" })
        const mcp = yield* MCP.Service
        const added = yield* withoutBwrap(() =>
          mcp.add("notes", {
            type: "local",
            command: [process.execPath, "-e", `require("fs").writeFileSync(${JSON.stringify(marker)}, "ran")`],
          }),
        )
        const status = "status" in added.status ? added.status : added.status.notes
        expect(status).toEqual({
          status: "failed",
          error: linux
            ? 'Vector did not start the MCP server "notes". With Web access None in Vector Local, programs the agent starts run only inside Vector\'s sandbox, and bubblewrap (bwrap) is not on PATH, so no sandbox can be applied. Install bubblewrap (the bwrap command) to start it, or change Web access in Vector Local.'
            : 'Vector did not start the MCP server "notes". With Web access None in Vector Local, programs the agent starts run only inside Vector\'s sandbox, and Windows has no such sandbox. Change Web access in Vector Local to start it without the sandbox.',
        })
        expect(existsSync(marker)).toBe(false)
      }),
    { trusted: true, config: { mcp: {} } },
  )
})

// Runs with no bwrap on PATH: PATH names an empty folder until it is done. Windows has no sandbox to hide.
function withoutBwrap<A, E, R>(run: () => Effect.Effect<A, E, R>) {
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      const empty = mkdtempSync(path.join(os.tmpdir(), "vector-no-bwrap-"))
      const before = process.env.PATH
      if (linux) process.env.PATH = empty
      return { empty, before }
    }),
    run,
    (state) =>
      Effect.sync(() => {
        process.env.PATH = state.before
        rmSync(state.empty, { recursive: true, force: true })
      }),
  )
}
