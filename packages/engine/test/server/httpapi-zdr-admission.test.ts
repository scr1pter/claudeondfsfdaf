import { afterAll, afterEach, describe, expect } from "bun:test"
import { rm } from "node:fs/promises"
import path from "node:path"
import { Effect, Layer } from "effect"
import { eq } from "drizzle-orm"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { Database } from "@vectordevai/core/database/database"
import { Global } from "@vectordevai/core/global"
import { Ripgrep } from "@vectordevai/core/ripgrep"
import { MessageTable } from "@vectordevai/core/session/sql"
import { SpendGuard } from "@vectordevai/core/spend-guard"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import { InstanceBootstrap as InstanceBootstrapService } from "../../src/project/bootstrap-service"
import { InstanceStore } from "../../src/project/instance-store"
import { Project } from "../../src/project/project"
import { AppRuntime } from "../../src/effect/app-runtime"
import { Config } from "../../src/config/config"
import { Workspace } from "../../src/control-plane/workspace"
import { Session } from "@/session/session"
import { SessionID } from "../../src/session/schema"
import { ZdrState } from "../../src/zdr/state"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdirScoped } from "../fixture/fixture"
import { TestLLMServer } from "../lib/llm-server"
import { testProviderConfig } from "../lib/test-provider"
import { testEffect } from "../lib/effect"
import { setZdr } from "../lib/zdr"
import { httpApiLayer, request } from "./httpapi-layer"

// Zero data retention's admission on the V1 session routes: while it is on, a prompt, a prompt sent without waiting and a
// command to a model it does not allow are refused with 400, kind "ZeroDataRetention", before any message is saved, and
// the first prompt it lets through marks the session. The fake model server is on this computer, a route zero data
// retention allows without an agreement; `acme` is a provider on the internet that nothing attests. Zero data retention
// and the user config files it is set in are process-global, so both are put back once the file is done.

const noopBootstrapLayer = Layer.succeed(
  InstanceBootstrapService.Service,
  InstanceBootstrapService.Service.of({ run: Effect.void }),
)
const appLayer = AppNodeBuilder.build(
  LayerNode.group([
    InstanceStore.node,
    Project.node,
    Session.node,
    Workspace.node,
    Database.node,
    Ripgrep.node,
    SpendGuard.node,
  ]),
  [[InstanceStore.bootstrapNode, noopBootstrapLayer]],
)
const it = testEffect(Layer.mergeAll(appLayer, httpApiLayer))

const globalFiles = ["vector.jsonc", "vector.json", "config.json"].map((name) => path.join(Global.Path.config, name))
const readGlobalFiles = () =>
  Promise.all(
    globalFiles.map(async (file) => ((await Bun.file(file).exists()) ? await Bun.file(file).text() : undefined)),
  )
const originals = await readGlobalFiles()
afterEach(async () => {
  setZdr()
  await disposeAllInstances()
  await resetDatabase()
})
afterAll(async () => {
  await Promise.all(
    globalFiles.map((file, index) => {
      const original = originals[index]
      return original === undefined ? rm(file, { force: true }) : Bun.write(file, original)
    }),
  )
  ZdrState.refresh()
  await AppRuntime.runPromise(Config.use.invalidate())
  expect(await readGlobalFiles()).toEqual(originals)
  expect(ZdrState.current().enabled).toBe(false)
})

const ACME = {
  name: "Acme",
  id: "acme",
  env: [],
  npm: "@ai-sdk/openai-compatible",
  models: {
    coder: {
      id: "coder",
      name: "Coder",
      attachment: false,
      reasoning: false,
      temperature: false,
      tool_call: true,
      release_date: "2025-01-01",
      limit: { context: 100_000, output: 10_000 },
      cost: { input: 1, output: 2 },
      options: {},
    },
  },
  options: { apiKey: "test-key", baseURL: "https://models.invalid/v1" },
}

const send = (route: string, body: unknown) =>
  request(route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

describe("zero data retention's admission on the session routes", () => {
  it.live("a prompt, a prompt without waiting and a command to a model it refuses answer 400 and save nothing", () =>
    Effect.gen(function* () {
      const llm = yield* TestLLMServer
      const base = testProviderConfig(llm.url)
      const directory = yield* tmpdirScoped({
        trusted: true,
        git: true,
        config: {
          ...base,
          model: "lmstudio/test-model",
          provider: { ...base.provider, acme: ACME },
          command: { recheck: { template: "Look again." } },
        },
      })
      const at = (route: string) => `${route}?directory=${encodeURIComponent(directory)}`
      setZdr({ enabled: true })
      yield* Effect.promise(() => disposeAllInstances())
      yield* llm.reset

      const created = yield* send(at("/session"), { title: "Held" })
      expect(created.status).toBe(200)
      const id = SessionID.make(((yield* created.json) as { id: string }).id)
      const parts = [{ type: "text", text: "hello" }]
      const acme = { providerID: "acme", modelID: "coder" }
      const answers = [
        yield* send(at(`/session/${id}/message`), { model: acme, parts }),
        yield* send(at(`/session/${id}/prompt_async`), { model: acme, parts }),
        yield* send(at(`/session/${id}/command`), { command: "recheck", arguments: "", model: "acme/coder" }),
      ]
      for (const answer of answers) {
        expect(answer.status).toBe(400)
        const body = (yield* answer.json) as Record<string, unknown>
        expect(body).toMatchObject({ _tag: "InvalidRequestError", kind: "ZeroDataRetention", field: "model" })
        // The provider as configured names it ("Acme"), not its ID.
        expect(body.message).toBe(
          "Not sent: zero data retention is on, and Vector has no record that your agreement with Acme covers zero data retention. Nothing left this computer. Add it in Settings › Zero data retention, or pick a model marked Ready.",
        )
      }
      const database = yield* Database.Service
      const rows = yield* database.db.select().from(MessageTable).where(eq(MessageTable.session_id, id)).all()
      expect(rows).toEqual([])
      expect(yield* llm.calls).toBe(0)

      // The model on this computer is let through, and the session is marked as one that sent under it.
      yield* llm.text("ok", { usage: { input: 1, output: 1 } })
      const allowed = yield* send(at(`/session/${id}/message`), {
        model: { providerID: "lmstudio", modelID: "test-model" },
        parts,
      })
      expect(allowed.status).toBe(200)
      const session = (yield* (yield* request(at(`/session/${id}`))).json) as { metadata?: Record<string, unknown> }
      expect(session.metadata?.[ZdrState.METADATA]).toEqual({ since: expect.any(Number) })
    }).pipe(Effect.provide(TestLLMServer.layer), Effect.provide(AppNodeBuilder.build(CrossSpawnSpawner.node))),
  )
})
