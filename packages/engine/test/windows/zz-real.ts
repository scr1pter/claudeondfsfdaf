// Temporary: where the time of a long line goes on a real Windows.
import { test } from "bun:test"
import { mkdtempSync, realpathSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { profile } from "bun:jsc"
import { Effect, References } from "effect"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { CommandScan } from "@vectordevai/core/tool/command-scan"
import { EngineCommandScan } from "../../src/tool/shell/command-scan"

const layer = LayerNode.compile(EngineCommandScan.node)
const cwd = realpathSync(mkdtempSync(path.join(os.tmpdir(), "zz-")))
const line = Array.from({ length: 300 }, (_, i) => `cd a${i} && cat ../b${i}/c.txt`).join("\n")
const run = (command: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const scan = yield* CommandScan.Service
      return yield* scan.read({ command, cwd, shell: "/bin/bash", directory: cwd, worktree: cwd, git: false, names: true })
    }).pipe(Effect.provide(layer), Effect.scoped, Effect.provideService(References.MinimumLogLevel, "None")) as never,
  )

test("cost", async () => {
  await run("cd src && cat a.ts")
  for (const _ of [1, 2, 3]) {
    const start = process.cpuUsage()
    const at = performance.now()
    await run(line)
    const spent = process.cpuUsage(start)
    console.log("COST real", Math.round(spent.user / 1000), "user", Math.round(spent.system / 1000), "system", Math.round(performance.now() - at), "clock")
  }
  const found = (await profile(() => run(line), 250)) as unknown as { stackTraces: { traces: { frames: { name: string; sourceURL?: string; line?: number }[] }[] } }
  const traces = found.stackTraces.traces
  const self = new Map<string, number>()
  const all = new Map<string, number>()
  for (const item of traces) {
    const names = item.frames.map((f) => `${f.name || "?"} ${(f.sourceURL ?? "").replaceAll("\\", "/").split("/").slice(-2).join("/")}`)
    if (names[0]) self.set(names[0], (self.get(names[0]) ?? 0) + 1)
    for (const name of new Set(names)) all.set(name, (all.get(name) ?? 0) + 1)
  }
  const top = (from: Map<string, number>, n: number) => [...from].sort((a, b) => b[1] - a[1]).slice(0, n)
  console.log("PROF samples", traces.length)
  for (const [name, count] of top(self, 25)) console.log("PROF self", count, name)
  for (const [name, count] of top(all, 45)) console.log("PROF all", count, name)
}, 120000)
