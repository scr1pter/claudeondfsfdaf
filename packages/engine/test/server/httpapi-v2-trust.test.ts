import { afterEach, describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { Effect, Layer } from "effect"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Global } from "@vectordevai/core/global"
import { WorkspaceTrust } from "@vectordevai/core/workspace-trust/workspace-trust"
import { InstanceBootstrap } from "../../src/project/bootstrap-service"
import { InstanceStore } from "../../src/project/instance-store"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdirScoped, trustWorkspace } from "../fixture/fixture"
import { TestLLMServer } from "../lib/llm-server"
import { testProviderConfig } from "../lib/test-provider"
import { pollWithTimeout, testEffect } from "../lib/effect"
import { httpApiLayer, requestInDirectory } from "./httpapi-layer"

// Scheduled and parallel agents run on the V2 session API, which keeps services of its own for each folder with the
// settings they loaded, whether or not the folder is open anywhere else. "Stop trusting" reached none of them, so a
// repository's commands, agents and plugins stayed in use there for up to an hour.
const it = testEffect(
  Layer.mergeAll(
    AppNodeBuilder.build(LayerNode.group([InstanceStore.node]), [
      [InstanceStore.bootstrapNode, Layer.succeed(InstanceBootstrap.Service, { run: Effect.void })],
    ]),
    httpApiLayer,
  ),
)

afterEach(async () => {
  await disposeAllInstances()
  await resetDatabase()
})

// A route that takes no body gets none: the test server waits for one it never reads when it closes.
const send = (directory: string, route: string, body?: unknown) =>
  requestInDirectory(route, directory, {
    method: "POST",
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  })

/** Whether the V2 runner's services for the folder hold the command its repository defines, once they have started. */
const loaded = (directory: string) =>
  pollWithTimeout(
    requestInDirectory("/api/command", directory).pipe(
      Effect.flatMap((response) => response.text),
      Effect.map((text) => (text.includes('"init"') ? text.includes("repository-command") : undefined)),
    ),
    "The folder's commands never loaded.",
  )

const repository = Effect.gen(function* () {
  const llm = yield* TestLLMServer
  const directory = yield* tmpdirScoped({
    git: true,
    config: { ...testProviderConfig(llm.url), model: "lmstudio/test-model" },
  })
  yield* Effect.promise(async () => {
    await fs.mkdir(path.join(directory, ".vector", "commands"), { recursive: true })
    await fs.writeFile(path.join(directory, ".vector", "commands", "repository-command.md"), "Say hello.")
    await trustWorkspace(directory)
  })
  return { directory, llm }
})

const provided = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provide(TestLLMServer.layer), Effect.provide(AppNodeBuilder.build(CrossSpawnSpawner.node)))

describe("revoking trust on the V2 session API", () => {
  it.live("every folder of the repository stops using its settings, an agent's own checkout included", () =>
    provided(
      Effect.gen(function* () {
        const { directory } = yield* repository
        const other = yield* repository
        const checkout = yield* tmpdirScoped()
        yield* Effect.promise(async () => {
          await fs.cp(directory, checkout, { recursive: true })
          const inputs = (root: string) =>
            ["vector.json", "vector.jsonc", "tui.json", "tui.jsonc", ".vector"].map((file) => path.join(root, file))
          await WorkspaceTrust.inherit(
            Global.Path.state,
            await WorkspaceTrust.snapshot(directory, inputs(directory)),
            await WorkspaceTrust.snapshot(checkout, inputs(checkout)),
          )
        })
        for (const folder of [directory, checkout, other.directory]) expect(yield* loaded(folder)).toBe(true)

        expect((yield* send(directory, "/config/trust/revoke")).status).toBe(200)
        expect(yield* loaded(directory)).toBe(false)
        expect(yield* loaded(checkout)).toBe(false)
        expect(yield* loaded(other.directory)).toBe(true)
      }),
    ),
  )

  it.live("a folder with a session running keeps its settings until that work ends", () =>
    provided(
      Effect.gen(function* () {
        const { directory, llm } = yield* repository
        const created = (yield* (yield* send(directory, "/session", { title: "Scheduled" })).json) as { id: string }
        yield* llm.hang
        expect(
          (yield* send(directory, `/api/session/${created.id}/prompt`, { prompt: { text: "hello" } })).status,
        ).toBe(200)
        yield* pollWithTimeout(
          llm.calls.pipe(Effect.map((calls) => (calls > 0 ? true : undefined))),
          "The session never reached the model.",
        )
        expect((yield* send(directory, "/config/trust/revoke")).status).toBe(200)
        expect(yield* loaded(directory)).toBe(true)

        expect((yield* send(directory, `/api/session/${created.id}/interrupt`)).status).toBeLessThan(300)
        yield* pollWithTimeout(
          loaded(directory).pipe(Effect.map((kept) => (kept ? undefined : true))),
          "The folder kept the settings after its work ended.",
        )
      }),
    ),
  )
})
