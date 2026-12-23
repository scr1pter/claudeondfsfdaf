import { afterEach, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readlinkSync, rmSync, writeFileSync } from "node:fs"
import fs from "fs/promises"
import os from "node:os"
import path from "path"
import { text } from "node:stream/consumers"
import { Global } from "@vectordevai/core/global"
import type { ConfigLocalV1 } from "@vectordevai/core/v1/config/local"
import { Config } from "@/config/config"
import { Sandbox } from "@/tool/shell/sandbox"
import { LSPClient } from "@/lsp/client"
import { LSPLaunch, spawn } from "../../src/lsp/launch"
import { tmpdir, withTestInstance } from "../fixture/fixture"
import { Effect } from "effect"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { JDTLS } from "@/lsp/server"

const PROBE = path.join(import.meta.dir, "../fixture/offline-probe.ts")
const FAKE_SERVER = path.join(import.meta.dir, "../fixture/lsp/fake-lsp-server.js")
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

describe("lsp.launch", () => {
  test("spawns cmd scripts with spaces on Windows", async () => {
    if (process.platform !== "win32") return

    await using tmp = await tmpdir()
    const dir = path.join(tmp.path, "with space")
    const file = path.join(dir, "echo cmd.cmd")

    await fs.mkdir(dir, { recursive: true })
    await Bun.write(file, "@echo off\r\nif %~1==--stdio exit /b 0\r\nexit /b 7\r\n")

    const proc = spawn(file, ["--stdio"])

    expect(await proc.exited).toBe(0)
  })
})

// Language servers under Vector Local's Web access None: they start in the shell tool's offline sandbox, and where
// there is none they do not start. The probe's address is TEST-NET-1, so nothing leaves this computer either way.
describe("language servers under Vector Local's Web access None", () => {
  const probe = async (web: "ask" | "none") => {
    await using tmp = await tmpdir()
    setLocal({ enabled: true, web })
    const proc = spawn(process.execPath, [PROBE], { cwd: tmp.path })
    const [output] = await Promise.all([text(proc.stdout), proc.exited])
    return JSON.parse(output) as { code: string; namespace?: string }
  }

  test.skipIf(!sandbox.supported)("a server runs in the offline sandbox", async () => {
    const seen = await probe("none")
    if (linux) expect(seen.namespace).not.toBe(readlinkSync("/proc/self/ns/net"))
    if (darwin) expect(seen.code).toBe("EPERM")
    expect(LSPLaunch.refusal()).toBeUndefined()
  })

  // vscode-languageserver looks for the process id it was given every 3 seconds, and stops once there is none.
  test.skipIf(!sandbox.supported)("a server is given no process id that is missing in its sandbox", async () => {
    await using tmp = await tmpdir()
    for (const web of ["ask", "none"] as const) {
      setLocal({ enabled: true, web })
      const server = { process: spawn(process.execPath, [FAKE_SERVER], { cwd: tmp.path }) }
      const client = await withTestInstance({
        directory: tmp.path,
        fn: (instance) => LSPClient.create({ serverID: "fake", server, root: tmp.path, directory: tmp.path, instance }),
      })
      const params = await client.connection.sendRequest<{ processId: number | null }>("test/get-initialize-params", {})
      await client.shutdown()
      expect(params.processId).toBe(web === "none" ? null : (server.process.pid ?? null))
    }
  })

  test.skipIf(!linux && !darwin)("with Web access Ask a server runs as before, outside the sandbox", async () => {
    const seen = await probe("ask")
    if (linux) expect(seen.namespace).toBe(readlinkSync("/proc/self/ns/net"))
    if (darwin) expect(seen.code).not.toBe("EPERM")
  })

  test.skipIf(!linux && process.platform !== "win32")("where there is no sandbox a server does not start", () => {
    setLocal({ enabled: true, web: "none" })
    const empty = mkdtempSync(path.join(os.tmpdir(), "vector-no-bwrap-"))
    const before = process.env.PATH
    if (linux) process.env.PATH = empty
    try {
      const why = linux
        ? "bubblewrap (bwrap) is not on PATH, so no sandbox can be applied. Install bubblewrap (the bwrap command) to start it, or change Web access in Vector Local."
        : "Windows has no such sandbox. Change Web access in Vector Local to start it without the sandbox."
      expect(() => spawn(process.execPath, ["--version"], { cwd: os.tmpdir() })).toThrow(
        `Vector did not start this language server. With Web access None in Vector Local, programs the agent starts run only inside Vector's sandbox, and ${why}`,
      )
      expect(LSPLaunch.refusal()).toBe(
        `Vector did not start a language server. With Web access None in Vector Local, programs the agent starts run only inside Vector's sandbox, and ${why}`,
      )
    } finally {
      process.env.PATH = before
      rmSync(empty, { recursive: true, force: true })
    }
  })
})

// Equinox locks and writes its configuration area on every start. JDTLS is installed in Vector's cache folder, which
// the sandbox keeps read-only, so a `java` that writes where it is told shows whether the server could start there.
describe("JDTLS under Vector Local's Web access None", () => {
  test.skipIf(!sandbox.supported)("writes its configuration area outside the read-only install", async () => {
    await using tmp = await tmpdir()
    const install = path.join(Global.Path.bin, "jdtls")
    const shared = path.join(install, darwin ? "config_mac" : "config_linux")
    await fs.mkdir(path.join(install, "plugins"), { recursive: true })
    await fs.mkdir(shared, { recursive: true })
    await Bun.write(path.join(install, "plugins", "org.eclipse.equinox.launcher_1.0.0.jar"), "")
    const tools = path.join(tmp.path, "tools")
    await fs.mkdir(tools)
    await Bun.write(
      path.join(tools, "java"),
      [
        "#!/bin/sh",
        `if [ "$1" = -version ]; then echo 'openjdk version "21.0.1" 2023-10-17' >&2; exit 0; fi`,
        'while [ "$#" -gt 0 ]; do',
        '  case "$1" in',
        '    -Dosgi.sharedConfiguration.area=*) echo "shared ${1#*=}" ;;',
        '    -configuration) touch "$2/.lock" 2>/dev/null && echo "writable $2" || echo "read-only $2" ;;',
        '    -data) echo "data $2" ;;',
        "  esac",
        "  shift",
        "done",
        "",
      ].join("\n"),
    )
    await fs.chmod(path.join(tools, "java"), 0o755)
    const flags = await Effect.runPromise(RuntimeFlags.Service.pipe(Effect.provide(RuntimeFlags.layer())))
    const before = process.env.PATH
    process.env.PATH = [tools, before].join(path.delimiter)
    setLocal({ enabled: true, web: "none" })
    try {
      const started = await JDTLS.spawn(tmp.path, {} as never, flags)
      expect(started).toBeDefined()
      if (!started) return
      const lines = (await text(started.process.stdout)).trim().split("\n")
      const written = lines.find((line) => line.startsWith("writable ") || line.startsWith("read-only "))
      await Promise.all(
        lines
          .filter((line) => line.startsWith("writable ") || line.startsWith("data "))
          .map((line) => fs.rm(line.slice(line.indexOf(" ") + 1), { recursive: true, force: true })),
      )
      expect(lines).toContain(`shared ${shared}`)
      expect(written).toStartWith("writable ")
      expect(written?.slice("writable ".length).startsWith(Global.Path.cache)).toBe(false)
    } finally {
      process.env.PATH = before
      await fs.rm(install, { recursive: true, force: true })
    }
  })
})
