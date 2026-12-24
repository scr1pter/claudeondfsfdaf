import { afterAll, afterEach, describe, expect } from "bun:test"
import { appendFile, rm } from "node:fs/promises"
import path from "node:path"
import { Effect, Layer } from "effect"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { Database } from "@vectordevai/core/database/database"
import { Global } from "@vectordevai/core/global"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { Ripgrep } from "@vectordevai/core/ripgrep"
import { SpendGuard } from "@vectordevai/core/spend-guard"
import type { LocalMode } from "@vectordevai/schema/local-mode"
import { InstanceBootstrap as InstanceBootstrapService } from "../../src/project/bootstrap-service"
import { InstanceStore } from "../../src/project/instance-store"
import { Project } from "../../src/project/project"
import { AppRuntime } from "../../src/effect/app-runtime"
import { Config } from "../../src/config/config"
import { Workspace } from "../../src/control-plane/workspace"
import { Session } from "@/session/session"
import { ZdrState } from "../../src/zdr/state"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdirScoped } from "../fixture/fixture"
import { TestLLMServer } from "../lib/llm-server"
import { testProviderConfig } from "../lib/test-provider"
import { testEffect } from "../lib/effect"
import { setZdr } from "../lib/zdr"
import { httpApiLayer, request } from "./httpapi-layer"

// The network log over the engine's routes while zero data retention is on: a prompt it lets through and one it
// refuses, a share link and the V2 session API each leave their line, GET /local/egress lists them for the setting
// asked about, the CSV export names it, and GET /zdr says where the log is kept. Zero data retention and the user config
// files it is set in are process-global, so both are put back once the file is done.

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
  Egress.configure(LocalPolicy.OFF)
  setZdr()
  await Egress.erase()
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

describe("the network log while zero data retention is on", () => {
  it.live(
    "lists what was sent and refused, for the setting asked about, and says where it is kept",
    () =>
      Effect.gen(function* () {
        const llm = yield* TestLLMServer
        const base = testProviderConfig(llm.url)
        const directory = yield* tmpdirScoped({
          trusted: true,
          git: true,
          config: {
            ...base,
            model: "lmstudio/test-model",
            share: "disabled",
            provider: { ...base.provider, acme: ACME },
            command: { recheck: { template: "Look again." } },
          },
        })
        const at = (route: string) =>
          `${route}${route.includes("?") ? "&" : "?"}directory=${encodeURIComponent(directory)}`
        const log = (query = "") =>
          request(at(`/local/egress${query}`)).pipe(
            Effect.flatMap((response) => response.json),
            Effect.map((events) => events as unknown as LocalMode.Event[]),
          )
        setZdr({ enabled: true })
        yield* Effect.promise(() => disposeAllInstances())
        yield* llm.reset
        const created = yield* send(at("/session"), { title: "Held" })
        const id = ((yield* created.json) as { id: string }).id
        const mine = (events: readonly LocalMode.Event[]) => events.filter((event) => event.session_id === id)
        // Other files of this run share the log, and theirs may have left lines of Vector Local's.
        const others = yield* log("?setting=local")
        const parts = [{ type: "text", text: "hello from the log test" }]

        // Refused before anything is saved or sent: a prompt and a command, each one line, going where it would have.
        const acme = { providerID: "acme", modelID: "coder" }
        yield* send(at(`/session/${id}/message`), { model: acme, parts })
        yield* send(at(`/session/${id}/command`), { command: "recheck", arguments: "", model: "acme/coder" })
        expect(mine(yield* log())).toMatchObject(
          Array.from({ length: 2 }, () => ({
            purpose: "inference",
            origin: "https://models.invalid",
            provider: "Acme",
            decision: "block",
            rule: "zero-data-retention",
            reason: "Vector has no record that your agreement with Acme covers zero data retention.",
            zdr: { decision: "block", rule: "refused", refusal: "unattested-provider" },
          })),
        )

        // Let through: the model server on this computer, and the reads that asked it whether it passes the model on.
        yield* llm.text("ok", { usage: { input: 1, output: 1 } })
        const allowed = yield* send(at(`/session/${id}/message`), {
          model: { providerID: "lmstudio", modelID: "test-model" },
          parts,
        })
        expect(allowed.status).toBe(200)
        const passed = mine(yield* log("?blocked=false"))
        expect(passed.filter((event) => event.source === "local-server-check").length).toBeGreaterThan(0)
        expect(new Set(passed.map((event) => event.origin))).toEqual(new Set([new URL(llm.url).origin]))
        expect(passed.filter((event) => event.source !== "local-server-check")).toMatchObject([
          {
            decision: "allow",
            agent: "build",
            zdr: { decision: "allow", rule: "this-computer" },
            settings: ["zdr"],
          },
        ])

        // Sharing and the V2 session API, which are refused outright.
        const publish = { consent: { version: 1, public: true, updates: true }, expiresAt: Date.now() + 60_000 }
        yield* send(at(`/session/${id}/share`), publish)
        yield* send(at(`/api/session/${id}/share`), publish)
        yield* send(at(`/api/session/${id}/prompt`), { prompt: { text: "hello" }, resume: false })
        expect(mine(yield* log("?blocked=true")).slice(2)).toMatchObject([
          { source: "share", origin: "https://vectordev.ai", zdr: { rule: "refused" } },
          { source: "share", origin: "https://vectordev.ai", zdr: { rule: "refused" } },
          { source: "cloud-inference", origin: "unknown", zdr: { rule: "refused" } },
        ])

        // One log for both settings, read for either: nothing here is Vector Local's.
        expect(yield* log("?setting=local")).toEqual(others)
        expect(mine(yield* log("?setting=zdr"))).toEqual(mine(yield* log()))
        expect(JSON.stringify(yield* log())).not.toMatch(/hello from the log test|\/v1/)
        expect((yield* request(at("/local/egress?setting=other"))).status).toBe(400)

        const csv = (yield* (yield* request(at("/local/egress/export?format=csv&setting=zdr"))).text).split("\n")
        expect(csv[0]).toEndWith(
          ",repository,decided_by,provider,agent,zdr_decision,zdr_rule,zdr_reason,zdr_refusal,zdr_agreement",
        )
        expect(csv.find((line) => line.includes("models.invalid"))).toContain(",zdr,Acme,")

        const status = (yield* (yield* request(at("/zdr"))).json) as { log: unknown }
        expect(status.log).toEqual({ directory: path.join(Global.Path.data, "local"), retain_days: 30 })

        // Other tests of this run write to the same files.
        yield* Effect.promise(() => Egress.exported())
        const local = yield* log("?kept=true&setting=local")

        // A line from before this Vector started is on disk alone, and is listed with this run's when asked for.
        const older = { ...mine(yield* log("?blocked=false"))[0]!, id: "older", time: Date.now() - 1_000 }
        yield* Effect.promise(async () => {
          await Egress.exported()
          const day = new Date().toISOString().slice(0, 10)
          await appendFile(path.join(Global.Path.data, "local", `egress-${day}.jsonl`), `${JSON.stringify(older)}\n`)
        })
        const listed = (events: readonly LocalMode.Event[]) => events.map((event) => event.id).toSorted()
        const run = listed(yield* log())
        expect(run).not.toContain("older")
        expect(listed(yield* log("?kept=true"))).toEqual([...run, "older"].toSorted())
        expect(listed(yield* log(`?kept=true&setting=zdr&session=${id}`))).toEqual(
          [...listed(mine(yield* log())), "older"].toSorted(),
        )
        expect(yield* log("?kept=true&setting=local")).toEqual(local)

        // Off, nothing more is listed; what was stays until it is erased.
        const kept = (yield* log()).length
        setZdr({ enabled: false })
        yield* llm.text("ok", { usage: { input: 1, output: 1 } })
        const other = ((yield* (yield* send(at("/session"), { title: "Plain" })).json) as { id: string }).id
        yield* send(at(`/session/${other}/message`), {
          model: { providerID: "lmstudio", modelID: "test-model" },
          parts,
        })
        expect(yield* log()).toHaveLength(kept)
        expect((yield* request(at("/local/egress"), { method: "DELETE" })).status).toBe(200)
        expect(yield* log("?kept=true")).toEqual([])
      }).pipe(Effect.provide(TestLLMServer.layer), Effect.provide(AppNodeBuilder.build(CrossSpawnSpawner.node))),
    60_000,
  )
})
