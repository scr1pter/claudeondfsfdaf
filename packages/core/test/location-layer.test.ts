import fs from "fs/promises"
import path from "path"
import { describe, expect } from "bun:test"
import { DateTime, Effect, Equal, Exit, Fiber, Hash, MutableHashMap, Option, RcMap, Schema, Scope } from "effect"
import { TestClock } from "effect/testing"
import { Tool } from "@vectordevai/core/tool/tool"
import { define } from "@vectordevai/plugin/v2/effect"
import { AgentV2 } from "@vectordevai/core/agent"
import { Catalog } from "@vectordevai/core/catalog"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { LocationServiceMap } from "@vectordevai/core/location-services"
import { Location } from "@vectordevai/core/location"
import { PluginV2 } from "@vectordevai/core/plugin"
import { PluginInternal } from "@vectordevai/core/plugin/internal"
import { ModelV2 } from "@vectordevai/core/model"
import { ProjectV2 } from "@vectordevai/core/project"
import { ProviderV2 } from "@vectordevai/core/provider"
import { QuestionV2 } from "@vectordevai/core/question"
import { AbsolutePath } from "@vectordevai/core/schema"
import { SessionV2 } from "@vectordevai/core/session"
import { SessionRunnerModel } from "@vectordevai/core/session/runner/model"
import { tmpdir } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { toolDefinitions } from "./lib/tool"
import { FSUtil } from "../src/fs-util"
import { Credential } from "../src/credential"
import { Integration } from "../src/integration"
import { Database } from "../src/database/database"
import { EventV2 } from "../src/event"
import { Global } from "../src/global"
import { ModelCatalog } from "../src/model-catalog"
import { Npm } from "../src/npm"
import { Project } from "../src/project"
import { Reference } from "../src/reference"
import { ToolRegistry } from "../src/tool/registry"
import { ApplicationTools } from "../src/tool/application-tools"

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([ApplicationTools.node, Credential.node, Database.node, EventV2.node, LocationServiceMap.node]),
  ),
)

describe("LocationServiceMap", () => {
  it.live("reuses cached services for constructed and decoded location refs", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((dir) =>
        Effect.scoped(
          Effect.gen(function* () {
            const locations = yield* LocationServiceMap.Service
            const directory = AbsolutePath.make(dir.path)
            const constructed = Location.Ref.make({ directory })
            const decoded = Schema.decodeUnknownSync(Location.Ref)({ directory })

            expect(constructed).toEqual({ directory, workspaceID: undefined })
            expect(decoded).toEqual(constructed)
            expect(Equal.equals(constructed, decoded)).toBe(true)
            expect(Hash.hash(constructed)).toBe(Hash.hash(decoded))
            expect(yield* locations.contextEffect(constructed)).toBe(yield* locations.contextEffect(decoded))
          }),
        ),
      ),
    ),
  )

  it.live("a location replaced while in use closes with its last user, and the new one stays", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const locations = yield* LocationServiceMap.Service
          const ref = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const agent = yield* Scope.make()
          const closed = { value: false }
          // As settings saved while an agent works: its services go on without the map, and others open there.
          const earlier = yield* locations.contextEffect(ref).pipe(Scope.provide(agent))
          const entry = yield* Effect.fromOption(
            Option.fromNullishOr(locations.rcMap.state._tag === "Open" ? locations.rcMap.state.map : undefined).pipe(
              Option.flatMap(MutableHashMap.get(ref)),
            ),
          )
          yield* Scope.addFinalizer(
            entry.scope,
            Effect.sync(() => void (closed.value = true)),
          )
          yield* locations.invalidate(ref)
          const later = yield* Effect.scoped(locations.contextEffect(ref))
          expect(later).not.toBe(earlier)
          expect(closed.value).toBe(false)

          yield* Scope.close(agent, Exit.void)
          expect(closed.value).toBe(true)
          expect(yield* Effect.scoped(locations.contextEffect(ref))).toBe(later)
        }),
      ),
    ),
  )

  it.effect("an hour after its last user went, what replaced a location is still there", () =>
    Effect.gen(function* () {
      const opened: string[] = []
      const map = yield* RcMap.make({
        lookup: (folder: string) => Effect.sync(() => opened.push(folder)),
        idleTimeToLive: "60 minutes",
      })
      const agent = yield* Scope.make()
      yield* RcMap.get(map, "folder").pipe(Scope.provide(agent))
      yield* RcMap.invalidate(map, "folder")
      // In use from here on, as by the next agent.
      yield* RcMap.get(map, "folder")
      yield* Scope.close(agent, Exit.void)
      yield* TestClock.adjust("61 minutes")
      yield* RcMap.get(map, "folder")
      expect(opened).toEqual(["folder", "folder"])
    }),
  )

  it.live("what an agent asked before its folder's settings were saved is still shown and answered", () =>
    Effect.acquireRelease(
      Effect.promise(() => Promise.all([tmpdir(), tmpdir()])),
      (dirs) => Effect.promise(() => Promise.all(dirs.map((dir) => dir[Symbol.asyncDispose]()))),
    ).pipe(
      Effect.flatMap(([dir, elsewhere]) =>
        Effect.gen(function* () {
          const locations = yield* LocationServiceMap.Service
          const ref = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const other = Location.Ref.make({ directory: AbsolutePath.make(elsewhere.path) })
          const ask = Effect.gen(function* () {
            const service = yield* QuestionV2.Service
            return yield* service.ask({ sessionID: SessionV2.ID.make("ses_saved_while_asked"), questions: [] })
          }).pipe(Effect.provide(locations.get(ref)))
          const list = QuestionV2.Service.use((service) => service.list())
          const open = list.pipe(Effect.provide(locations.get(ref)))
          const asked = Effect.gen(function* () {
            while ((yield* open).length === 0) yield* Effect.sleep("10 millis")
            return (yield* open)[0]!
          })

          const answered = yield* ask.pipe(Effect.forkScoped)
          const request = yield* asked
          yield* locations.invalidate(ref)
          expect(yield* open).toEqual([request])
          expect(yield* list.pipe(Effect.provide(locations.get(other)))).toEqual([])
          yield* QuestionV2.Service.use((service) => service.reply({ requestID: request.id, answers: [["A"]] })).pipe(
            Effect.provide(locations.get(ref)),
          )
          expect(yield* Fiber.join(answered)).toEqual([["A"]])
          expect(yield* open).toEqual([])

          // The new services going away leave what an earlier one still asks.
          const stays = yield* ask.pipe(Effect.forkScoped)
          const waits = yield* asked
          yield* locations.invalidate(ref)
          yield* open
          yield* locations.invalidate(ref)
          expect(yield* open).toEqual([waits])
          yield* Fiber.interrupt(stays)
          expect(yield* open).toEqual([])
        }),
      ),
    ),
  )

  it.live("closes a location without announcing changes to the others", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const locations = yield* LocationServiceMap.Service
          const events = yield* EventV2.Service
          const ref = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          yield* PluginInternal.Service.use((plugins) => plugins.ready).pipe(
            Effect.provide(LocationServiceMap.Service.get(ref)),
          )

          // Every other open location rebuilds its model catalog when one of these arrives.
          const announced: string[] = []
          const unsubscribe = yield* events.listen((event) =>
            Effect.sync(() => {
              if (event.type === Integration.Event.Updated.type || event.type === Catalog.Event.Updated.type)
                announced.push(event.type)
            }),
          )
          yield* locations.invalidate(ref)
          yield* unsubscribe
          expect(announced).toEqual([])
        }),
      ),
    ),
  )

  it.live("opens a location without rebuilding the others' models, which follow a sign-in made in any of them", () =>
    Effect.acquireRelease(
      Effect.promise(() => Promise.all([tmpdir(), tmpdir()])),
      (dirs) => Effect.promise(() => Promise.all(dirs.map((dir) => dir[Symbol.asyncDispose]())).then(() => undefined)),
    ).pipe(
      Effect.flatMap(([first, second]) =>
        Effect.gen(function* () {
          const events = yield* EventV2.Service
          const open = (directory: string) =>
            PluginInternal.Service.use((plugins) => plugins.ready).pipe(
              Effect.provide(
                LocationServiceMap.Service.get(Location.Ref.make({ directory: AbsolutePath.make(directory) })),
              ),
            )
          yield* open(first.path)
          // The first one's own set-up settles.
          yield* Effect.sleep("300 millis")

          const rebuilt: string[] = []
          const unsubscribe = yield* events.listen((event) =>
            Effect.sync(() => {
              if (event.type === Catalog.Event.Updated.type) rebuilt.push(event.location?.directory ?? "unknown")
            }),
          )
          yield* open(second.path)
          yield* Effect.sleep("300 millis")
          expect(rebuilt).toContain(second.path)
          expect(rebuilt).not.toContain(first.path)
          expect(rebuilt).not.toContain("unknown")

          // A key belongs to every open folder.
          yield* Integration.Service.use((integration) =>
            integration.connection.key({ integrationID: Integration.ID.make("openrouter"), key: "test-key" }),
          ).pipe(
            Effect.provide(
              LocationServiceMap.Service.get(Location.Ref.make({ directory: AbsolutePath.make(second.path) })),
            ),
          )
          yield* Effect.sleep("300 millis")
          yield* unsubscribe
          expect(rebuilt).toContain(first.path)
        }),
      ),
    ),
  )

  it.live("isolates location state while sharing location policy with catalog", () =>
    Effect.acquireRelease(
      Effect.promise(() => Promise.all([tmpdir(), tmpdir()])),
      (dirs) => Effect.promise(() => Promise.all(dirs.map((dir) => dir[Symbol.asyncDispose]())).then(() => undefined)),
    ).pipe(
      Effect.flatMap(([blocked, allowed]) =>
        Effect.gen(function* () {
          yield* (yield* ApplicationTools.Service).register({
            application_context: Tool.make({
              description: "Read application context",
              input: Schema.Struct({}),
              output: Schema.Struct({ ok: Schema.Boolean }),
              execute: () => Effect.succeed({ ok: true }),
            }),
          })
          yield* Effect.promise(() =>
            fs.writeFile(
              path.join(blocked.path, "vector.json"),
              JSON.stringify({
                experimental: { policies: [{ effect: "deny", action: "provider.use", resource: "lmstudio" }] },
              }),
            ),
          )

          const update = (directory: string) =>
            Effect.gen(function* () {
              yield* Reference.Service
              const catalog = yield* Catalog.Service
              yield* catalog.transform((editor) => editor.provider.update(ProviderV2.ID.make("lmstudio"), () => {}))
              return {
                providers: yield* catalog.provider.all(),
                tools: yield* toolDefinitions(yield* ToolRegistry.Service),
              }
            }).pipe(
              Effect.scoped,
              Effect.provide(
                LocationServiceMap.Service.get(Location.Ref.make({ directory: AbsolutePath.make(directory) })),
              ),
            )

          const blockedState = yield* update(blocked.path)
          expect(blockedState.providers.some((provider) => provider.id === ProviderV2.ID.make("lmstudio"))).toBe(false)
          expect(blockedState.tools.map((tool) => tool.name).sort()).toEqual([
            "application_context",
            "apply_patch",
            "bash",
            "edit",
            "glob",
            "grep",
            "question",
            "read",
            // Deep research's tools are in every Location's registry; only the research agent is offered them.
            "research_note",
            "research_plan",
            "research_read",
            "research_report",
            "research_search",
            "send_teammate_message",
            "skill",
            "todowrite",
            "webfetch",
            "write",
          ])
          const allowedState = yield* update(allowed.path)
          expect(allowedState.providers.some((provider) => provider.id === ProviderV2.ID.make("lmstudio"))).toBe(true)
          expect(allowedState.tools.map((tool) => tool.name).sort()).toEqual([
            "application_context",
            "apply_patch",
            "bash",
            "edit",
            "glob",
            "grep",
            "question",
            "read",
            // Deep research's tools are in every Location's registry; only the research agent is offered them.
            "research_note",
            "research_plan",
            "research_read",
            "research_report",
            "research_search",
            "send_teammate_message",
            "skill",
            "todowrite",
            "webfetch",
            "write",
          ])
        }),
      ),
    ),
  )

  // Web search keys saved by an earlier version stay where they are, but no tool reads them: Vector searches the web
  // with its own browser now.
  it.live("registers no web search tool when an old search key is stored", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const credentials = yield* Credential.Service
          yield* Effect.acquireRelease(
            credentials.create({
              integrationID: Integration.ID.make("exa"),
              value: { type: "key", key: "location-test-key" },
            }),
            (created) => credentials.remove(created.id),
          )
          const tools = yield* Effect.gen(function* () {
            const registry = yield* ToolRegistry.Service
            return yield* toolDefinitions(registry)
          }).pipe(
            Effect.scoped,
            Effect.provide(
              LocationServiceMap.Service.get(Location.Ref.make({ directory: AbsolutePath.make(dir.path) })),
            ),
          )
          expect(tools.map((tool) => tool.name)).not.toContain("websearch")
          expect(yield* credentials.list(Integration.ID.make("exa"))).toHaveLength(1)
        }),
      ),
    ),
  )

  it.live("rejects an unavailable selected model during location model resolution", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          yield* Effect.promise(() =>
            fs.writeFile(
              path.join(dir.path, "vector.json"),
              JSON.stringify({
                providers: {
                  unavailable: {
                    name: "Unavailable",
                    api: { type: "native", settings: {} },
                    models: { chat: { disabled: true } },
                  },
                },
              }),
            ),
          )
          const failure = yield* SessionRunnerModel.Service.use((models) =>
            models.resolve(
              SessionV2.Info.make({
                id: SessionV2.ID.make("ses_unavailable_model"),
                projectID: ProjectV2.ID.global,
                title: "test",
                model: {
                  id: ModelV2.ID.make("chat"),
                  providerID: ProviderV2.ID.make("unavailable"),
                },
                cost: 0,
                tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
                time: { created: DateTime.makeUnsafe(0), updated: DateTime.makeUnsafe(0) },
                location,
              }),
            ),
          ).pipe(Effect.provide(LocationServiceMap.Service.get(location)), Effect.flip)

          expect(failure).toMatchObject({
            _tag: "SessionRunnerModel.ModelUnavailableError",
            providerID: "unavailable",
            modelID: "chat",
          })
        }),
      ),
    ),
  )

  it.live("is ready for a turn once its built-in plugins have added the agents", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          // The plugins load in the background as the location's services start; a drain waits for this first.
          const plugins = yield* PluginInternal.Service
          yield* plugins.ready
          const agents = yield* AgentV2.Service
          expect(yield* agents.get(AgentV2.ID.make("build"))).toBeDefined()
        }).pipe(
          Effect.provide(LocationServiceMap.Service.get(Location.Ref.make({ directory: AbsolutePath.make(dir.path) }))),
        ),
      ),
    ),
  )

  it.live("installs public plugins into a location", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const plugins = yield* PluginV2.Service
          const reviewer = define({
            id: "reviewer",
            effect: (ctx) =>
              ctx.agent
                .transform((agent) => {
                  agent.update("reviewer", (item) => {
                    item.description = "Reviews code"
                    item.mode = "subagent"
                  })
                })
                .pipe(Effect.asVoid),
          })
          yield* plugins.add(PluginV2.ID.make(reviewer.id), reviewer.effect)

          expect(yield* (yield* AgentV2.Service).get(AgentV2.ID.make("reviewer"))).toMatchObject({
            description: "Reviews code",
            mode: "subagent",
          })
        }).pipe(
          Effect.scoped,
          Effect.provide(LocationServiceMap.Service.get(Location.Ref.make({ directory: AbsolutePath.make(dir.path) }))),
        ),
      ),
    ),
  )
})
