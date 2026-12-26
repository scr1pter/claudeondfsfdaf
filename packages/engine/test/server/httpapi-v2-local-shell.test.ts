import { afterEach, describe, expect } from "bun:test"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { Effect } from "effect"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { Global } from "@vectordevai/core/global"
import type { ConfigLocalV1 } from "@vectordevai/core/v1/config/local"
import { Config } from "../../src/config/config"
import { Sandbox } from "../../src/tool/shell/sandbox"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdirScoped } from "../fixture/fixture"
import { TestLLMServer } from "../lib/llm-server"
import { testProviderConfig } from "../lib/test-provider"
import { testEffect } from "../lib/effect"
import { httpApiLayer, requestInDirectory } from "./httpapi-layer"

// Scheduled and parallel agents run on the V2 session API, whose shell commands core's own bash tool runs. While Vector
// Local is on they run in the sandbox of the engine's shell tool, or not at all, as the engine's own do
// (test/tool/shell-sandbox-local.test.ts). Each test goes through the server's routes, with a fake model asking for the
// command, so it also shows that the server gives core that sandbox.
const it = testEffect(httpApiLayer)

const sandbox = Sandbox.sandboxAvailability()
const starts = Sandbox.sandboxStarts()
const mechanism = sandbox.mechanism as "seatbelt" | "bubblewrap"

// Vector Local as the owner sets it, in their own config.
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

afterEach(async () => {
  setLocal()
  Config.localConfirmedFiles().forEach((copy) => rmSync(copy, { force: true }))
  await disposeAllInstances()
  await resetDatabase()
})

const planted = path.join(Global.Path.state, "planted-by-v2")

/** Runs a session whose model asks for `command`, and gives what the model was told of it. */
const run = (directory: string, command: string) =>
  Effect.gen(function* () {
    const llm = yield* TestLLMServer
    const send = (route: string, body: unknown) =>
      requestInDirectory(route, directory, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
    yield* llm.reset
    const session = (yield* (yield* send("/session", { title: "Scheduled" })).json) as { id: string }
    yield* llm.tool("bash", { command })
    yield* llm.text("done")
    expect((yield* send(`/api/session/${session.id}/prompt`, { prompt: { text: "Go" } })).status).toBe(200)
    yield* llm.wait(2)
    return JSON.stringify((yield* llm.inputs).at(-1))
  })

const project = Effect.gen(function* () {
  rmSync(planted, { force: true })
  const llm = yield* TestLLMServer
  return yield* tmpdirScoped({
    trusted: true,
    git: true,
    config: { ...testProviderConfig(llm.url), model: "lmstudio/test-model" },
  })
})

const provided = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provide(TestLLMServer.layer), Effect.provide(AppNodeBuilder.build(CrossSpawnSpawner.node)))

const liveUnless = (skip: boolean) => (skip ? it.live.skip : it.live)

describe("shell commands on the V2 session API under Vector Local", () => {
  for (const web of ["ask", "none"] as const) {
    liveUnless(!starts)(`with Web access ${web} a command runs in the sandbox`, () =>
      provided(
        Effect.gen(function* () {
          const directory = yield* project
          const server = yield* Effect.acquireRelease(
            Effect.sync(() => Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("served") })),
            (server) => Effect.sync(() => void server.stop(true)),
          )
          setLocal({ enabled: true, web, endpoints: [new URL((yield* TestLLMServer).url).origin] })
          const config = path.join(Global.Path.config, "vector.json")
          // A repository script looks local, so nothing about the network is asked first.
          writeFileSync(
            path.join(directory, "script.sh"),
            [
              "echo kept > kept",
              `touch '${planted}'`,
              `echo '{}' > '${config}'`,
              `curl -sS --noproxy '*' --max-time 8 http://127.0.0.1:${server.port}/ > reached`,
              "true",
            ].join("\n"),
          )
          const told = yield* run(directory, "sh script.sh")
          expect(readFileSync(path.join(directory, "kept"), "utf8")).toBe("kept\n")
          expect(existsSync(planted)).toBe(false)
          expect(JSON.parse(readFileSync(config, "utf8"))).toMatchObject({ local: { enabled: true, web } })
          // Bubblewrap's own network has nothing listening on it; seatbelt leaves this computer's servers reachable.
          expect(readFileSync(path.join(directory, "reached"), "utf8")).toBe(
            web === "none" && mechanism === "bubblewrap" ? "" : "served",
          )
          expect(told).toContain(web === "none" ? Sandbox.OFFLINE_NOTICE[mechanism] : Sandbox.LOCAL_NOTICE[mechanism])
        }),
      ),
    )
  }

  liveUnless(sandbox.supported)("with Web access none and no sandbox here a command is refused, with the reason", () =>
    provided(
      Effect.gen(function* () {
        const directory = yield* project
        setLocal({ enabled: true, web: "none", endpoints: [new URL((yield* TestLLMServer).url).origin] })
        const told = yield* run(directory, "echo ran > ran")
        expect(existsSync(path.join(directory, "ran"))).toBe(false)
        expect(told).toContain(JSON.stringify(Sandbox.offlineRefusal()).slice(1, -1))
      }),
    ),
  )

  it.live("with Vector Local off a command runs as before", () =>
    provided(
      Effect.gen(function* () {
        const directory = yield* project
        // In words of every shell this may be: on Windows it is cmd.exe.
        const told = yield* run(directory, `echo planted > "${planted}" && echo ran > ran`)
        expect(existsSync(path.join(directory, "ran"))).toBe(true)
        expect(existsSync(planted)).toBe(true)
        expect(told).not.toContain("Vector Local")
      }),
    ),
  )
})
