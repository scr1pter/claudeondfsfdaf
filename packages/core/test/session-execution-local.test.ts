import fs from "fs/promises"
import os from "os"
import path from "path"
import { afterAll, describe, expect } from "bun:test"
import { Deferred, Effect, Fiber, Layer, Option } from "effect"
import { Config } from "@vectordevai/core/config"
import { Database } from "@vectordevai/core/database/database"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { EventV2 } from "@vectordevai/core/event"
import { Global } from "@vectordevai/core/global"
import { Location } from "@vectordevai/core/location"
import { LocationServiceMap } from "@vectordevai/core/location-service-map"
import { PluginInternal } from "@vectordevai/core/plugin/internal"
import { ProjectV2 } from "@vectordevai/core/project"
import { ProviderV2 } from "@vectordevai/core/provider"
import { AbsolutePath } from "@vectordevai/core/schema"
import { SessionV2 } from "@vectordevai/core/session"
import { SessionExecution } from "@vectordevai/core/session/execution"
import { SessionExecutionLocal } from "@vectordevai/core/session/execution/local"
import { SessionProjector } from "@vectordevai/core/session/projector"
import { SessionRunner } from "@vectordevai/core/session/runner"
import { node } from "@vectordevai/core/session/runner/llm"
import { SessionRunnerModel } from "@vectordevai/core/session/runner/model"
import { SessionStore } from "@vectordevai/core/session/store"
import { WorkspaceTrust } from "@vectordevai/core/workspace-trust/workspace-trust"
import { Credential } from "../src/credential"
import { ApplicationTools } from "../src/tool/application-tools"
import { tmpdir } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

// The session's location keeps loading its plugins until the test lets them finish, and its runner records whether
// they had finished when it was asked to run.
const waiting = Deferred.makeUnsafe<void>()
const loaded = Deferred.makeUnsafe<void>()
const runs: boolean[] = []
let instead: SessionRunner.Interface["run"] | undefined
const plugins = Layer.succeed(
  PluginInternal.Service,
  PluginInternal.Service.of({
    ready: Deferred.succeed(waiting, undefined).pipe(Effect.andThen(Deferred.await(loaded))),
  }),
)
let opened = 0
let opening: Effect.Effect<void> = Effect.void
const runner = Layer.effect(
  SessionRunner.Service,
  Effect.suspend(() => opening).pipe(
    Effect.map(() => {
      opened++
      return SessionRunner.Service.of({
        run: (input) =>
          instead?.(input) ??
          Deferred.isDone(loaded).pipe(
            Effect.map((done) => {
              runs.push(done)
            }),
          ),
      })
    }),
  ),
)
const projects = Layer.succeed(
  ProjectV2.Service,
  ProjectV2.Service.of({
    resolve: (directory) => Effect.succeed({ id: ProjectV2.ID.global, directory }),
    directories: () => Effect.succeed([]),
    commit: () => Effect.void,
  }),
)
// The person's own folders, where an approval is stored.
const own = await fs.mkdtemp(path.join(os.tmpdir(), "vector-session-execution-"))
afterAll(() => fs.rm(own, { recursive: true, force: true }))
const state = path.join(own, "state")
const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      ApplicationTools.node,
      Credential.node,
      Database.node,
      EventV2.node,
      SessionProjector.node,
      SessionStore.node,
      SessionV2.node,
      SessionExecution.node,
      LocationServiceMap.node,
    ]),
    [
      [ProjectV2.node, projects],
      [SessionExecution.node, SessionExecutionLocal.node],
      [PluginInternal.node, plugins],
      [node, runner],
      [Global.node, Global.layerWith({ state, config: path.join(own, "config"), home: path.join(own, "home") })],
    ],
  ),
)

describe("SessionExecutionLocal", () => {
  it.live("runs a session only once its location's plugins have loaded the agents and models a turn reads", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          const sessions = yield* SessionV2.Service
          const execution = yield* SessionExecution.Service
          const session = yield* sessions.create({
            location: Location.Ref.make({ directory: AbsolutePath.make(dir.path) }),
          })
          const drain = yield* execution.resume(session.id).pipe(Effect.forkChild)
          // A drain that did not wait finishes first, having run the session before the plugins loaded.
          yield* Effect.raceFirst(Deferred.await(waiting), Fiber.join(drain))
          expect(runs).toEqual([])

          yield* Deferred.succeed(loaded, undefined)
          yield* Fiber.join(drain)
          expect(runs).toEqual([true])
        }),
      ),
    ),
  )

  it.live("a folder two sessions find outdated opens anew once for both", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          yield* Deferred.succeed(loaded, undefined)
          const sessions = yield* SessionV2.Service
          const execution = yield* SessionExecution.Service
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const [quick, slow] = [yield* sessions.create({ location }), yield* sessions.create({ location })]
          const started = yield* Deferred.make<void>()
          const anew = yield* Deferred.make<void>()
          const before = opened
          const again: { id: string; began: boolean }[] = []
          instead = (input) =>
            Effect.gen(function* () {
              if (input.reopened) return void again.push({ id: input.sessionID, began: input.reopened.began })
              if (input.sessionID === slow.id) {
                yield* Deferred.succeed(started, undefined)
                yield* Deferred.await(anew)
              }
              return yield* new SessionRunner.OutdatedError({ began: input.sessionID === slow.id })
            })
          yield* Effect.addFinalizer(() => Effect.sync(() => (instead = undefined)))
          const waits = yield* execution.resume(slow.id).pipe(Effect.forkScoped)
          yield* Deferred.await(started)
          yield* execution.resume(quick.id)
          expect(opened - before).toBe(2)

          yield* Deferred.succeed(anew, undefined)
          yield* Fiber.join(waits)
          expect(opened - before).toBe(2)
          expect(again).toEqual([
            { id: quick.id, began: false },
            { id: slow.id, began: true },
          ])
        }),
      ),
    ),
  )

  it.live("a run that ends on changed settings does not wait until another run has opened the folder", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          yield* Deferred.succeed(loaded, undefined)
          const sessions = yield* SessionV2.Service
          const execution = yield* SessionExecution.Service
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const [goes, ends] = [yield* sessions.create({ location }), yield* sessions.create({ location })]
          const started = yield* Deferred.make<void>()
          const opens = yield* Deferred.make<void>()
          const open = yield* Deferred.make<void>()
          instead = (input) =>
            Effect.gen(function* () {
              if (input.reopened) return
              if (input.sessionID === goes.id) return yield* new SessionRunner.OutdatedError({ began: false })
              yield* Deferred.succeed(started, undefined)
              yield* Deferred.await(opens)
              return yield* new SessionRunnerModel.SettingsChangedError({
                providerID: ProviderV2.ID.make("own"),
                name: "Own",
              })
            })
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              instead = undefined
              opening = Effect.void
            }),
          )
          const ending = yield* execution.resume(ends.id).pipe(Effect.flip, Effect.forkScoped)
          yield* Deferred.await(started)
          opening = Deferred.succeed(opens, undefined).pipe(Effect.andThen(Deferred.await(open)))
          const going = yield* execution.resume(goes.id).pipe(Effect.forkScoped)

          // The folder stays half open until the run that ends has ended.
          const ended = yield* Fiber.join(ending).pipe(Effect.timeoutOption("5 seconds"))
          yield* Deferred.succeed(open, undefined)
          yield* Fiber.join(going)
          expect(Option.getOrUndefined(ended)).toMatchObject({ _tag: "SessionRunnerModel.SettingsChangedError" })
        }),
      ),
    ),
  )

  it.live("a run does not go on in a folder opened anew under an approval that was withdrawn since", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((dir) =>
        Effect.gen(function* () {
          yield* Deferred.succeed(loaded, undefined)
          yield* Effect.promise(() => fs.writeFile(path.join(dir.path, "vector.json"), `{ "model": "test/model" }`))
          const sessions = yield* SessionV2.Service
          const execution = yield* SessionExecution.Service
          const locations = yield* LocationServiceMap.Service
          const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
          const [quick, slow] = [yield* sessions.create({ location }), yield* sessions.create({ location })]
          const trusted = Config.Service.use((config) =>
            config.entries().pipe(Effect.map((all) => all.every((entry) => config.executable?.(entry)))),
          ).pipe(Effect.provide(locations.get(slow.location)), Effect.orDie)
          const started = yield* Deferred.make<void>()
          const withdrawn = yield* Deferred.make<void>()
          const again: { id: string; trusted: boolean }[] = []
          instead = (input) =>
            Effect.gen(function* () {
              if (input.reopened) return void again.push({ id: input.sessionID, trusted: yield* trusted })
              if (input.sessionID === slow.id) {
                yield* Deferred.succeed(started, undefined)
                yield* Deferred.await(withdrawn)
              }
              return yield* new SessionRunner.OutdatedError({ began: false })
            })
          yield* Effect.addFinalizer(() => Effect.sync(() => (instead = undefined)))
          const waits = yield* execution.resume(slow.id).pipe(Effect.forkScoped)
          yield* Deferred.await(started)
          yield* Config.Service.use((config) => config.approve?.() ?? Effect.void).pipe(
            Effect.provide(locations.get(slow.location)),
          )
          yield* execution.resume(quick.id)
          yield* Effect.promise(() => WorkspaceTrust.forget(state, dir.path))

          yield* Deferred.succeed(withdrawn, undefined)
          yield* Fiber.join(waits)
          expect(again).toEqual([
            { id: quick.id, trusted: true },
            { id: slow.id, trusted: false },
          ])
        }),
      ),
    ),
  )
})
