// Saves that arrive together: each reads its file, merges and writes it back, so they must take turns. Two switches
// flipped in Settings are two saves at once.
import { expect } from "bun:test"
import { httpClient } from "@vectordevai/core/effect/app-node-platform"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Global } from "@vectordevai/core/global"
import { Npm } from "@vectordevai/core/npm"
import { Deferred, Effect, Exit, Fiber, Layer } from "effect"
import { HttpClient } from "effect/unstable/http"
import path from "path"
import { Config } from "@/config/config"
import { Auth } from "../../src/auth"
import { AuthTest } from "../fake/auth"
import { NpmTest } from "../fake/npm"
import { TestInstance, tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const noHttp = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) => Effect.die(`unexpected http request: ${request.url}`)),
)
const configWith = (filesystem?: Layer.Layer<FSUtil.Service>) =>
  LayerNode.compile(LayerNode.group([Config.node, FSUtil.node, CrossSpawnSpawner.node]), [
    [Auth.node, AuthTest.empty],
    [Npm.node, NpmTest.noop],
    [httpClient, noHttp],
    ...(filesystem ? [[FSUtil.node, filesystem] as const] : []),
  ])
const it = testEffect(configWith())

const names = Array.from({ length: 20 }, (_, index) => `helper-${index}`)
const all = Object.fromEntries(names.map((name) => [name, { disable: true }]))
const off = (name: string) => ({ agent: { [name]: { disable: true } } })

/**
 * A disk that takes a moment to write `file`. The settings import before a global save has a lock of its own whose
 * retries spread the saves out, so on a fast disk they rarely meet and a test would pass without any turns.
 */
const slowDisk = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    return Layer.succeed(FSUtil.Service, {
      ...fs,
      writeFileString: (target, data, options) =>
        fs.writeFileString(target, data, options).pipe(target === file ? Effect.delay("60 millis") : (write) => write),
    } satisfies FSUtil.Interface)
  })

/** Points the global config at an empty folder that holds `text` as `name`, and puts it back afterwards. */
const inGlobalFolder = <A, E, R>(name: string, text: string, run: (file: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const directory = yield* tmpdirScoped()
    const file = path.join(directory, name)
    yield* FSUtil.use.writeWithDirs(file, text)
    const paths = Global.Path as { config: string }
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        const previous = paths.config
        paths.config = directory
        return previous
      }),
      () => run(file),
      (previous) =>
        Effect.gen(function* () {
          paths.config = previous
          yield* Config.use.invalidate()
        }),
    )
  })

for (const name of ["vector.json", "vector.jsonc"])
  it.live(`20 global saves at once are all in ${name} afterwards`, () =>
    inGlobalFolder(name, '{ "model": "test/model" }', (file) =>
      Effect.gen(function* () {
        const disk = yield* slowDisk(file)
        yield* Effect.gen(function* () {
          yield* Effect.forEach(names, (item) => Config.use.updateGlobal(off(item)), { concurrency: "unbounded" })
          expect(yield* Config.use.getGlobal()).toMatchObject({ model: "test/model", agent: all })
        }).pipe(Effect.provide(Layer.fresh(configWith(disk))))
        expect(yield* FSUtil.use.readFileString(file)).toContain("helper-19")
      }),
    ),
  )

it.live("two Config services in one process take turns too", () =>
  inGlobalFolder("vector.json", "{}", (file) =>
    Effect.gen(function* () {
      const disk = yield* slowDisk(file)
      const save = (items: string[]) =>
        Effect.forEach(items, (item) => Config.use.updateGlobal(off(item)), { concurrency: "unbounded" }).pipe(
          Effect.provide(Layer.fresh(configWith(disk))),
        )
      yield* Effect.all([save(names.slice(0, 10)), save(names.slice(10))], { concurrency: "unbounded" })
      expect(yield* FSUtil.use.readJson(file)).toMatchObject({ agent: all })
    }),
  ),
)

it.instance("20 saves of a repository's settings at once are all there afterwards", () =>
  Effect.gen(function* () {
    const test = yield* TestInstance
    yield* Effect.forEach(names, (item) => Config.use.update(off(item)), { concurrency: "unbounded" })
    expect(yield* FSUtil.use.readJson(path.join(test.directory, "vector.json"))).toMatchObject({ agent: all })
  }),
)

it.instance(
  "servers switched, added and removed in Connections at once are all in the integration store afterwards",
  () =>
    Effect.gen(function* () {
      const store = Config.integrationStore((yield* TestInstance).directory)
      yield* Config.use.updateMcpLocal("gone", { type: "local", command: ["gone"] })
      yield* Effect.all(
        [
          ...names.map((name) => Config.use.updateMcpLocal(name, { enabled: false })),
          Config.use.removeMcpLocal("gone"),
          Config.use.updateMcpLocal("docs", { type: "local", command: ["docs"] }),
        ],
        { concurrency: "unbounded" },
      )
      expect(yield* FSUtil.use.readJson(store)).toMatchObject({
        mcp: {
          ...Object.fromEntries(names.map((name) => [name, { enabled: false }])),
          docs: { type: "local", command: ["docs"] },
        },
      })
      expect(yield* FSUtil.use.readFileString(store)).not.toContain("gone")
    }),
)

it.live("a save that fails does not block or undo the others", () =>
  inGlobalFolder("vector.json", "{}", (file) =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const failing = Layer.succeed(FSUtil.Service, {
        ...fs,
        writeFileString: (target, data, options) =>
          data.includes("helper-3") ? Effect.die(new Error("disk full")) : fs.writeFileString(target, data, options),
      } satisfies FSUtil.Interface)
      yield* Effect.gen(function* () {
        const exits = yield* Effect.forEach(
          names.slice(0, 6),
          (item) => Config.use.updateGlobal(off(item)).pipe(Effect.exit),
          { concurrency: "unbounded" },
        )
        expect(exits.map(Exit.isSuccess)).toEqual([true, true, true, false, true, true])
      }).pipe(Effect.provide(Layer.fresh(configWith(failing))))
      const saved = yield* FSUtil.use.readJson(file)
      expect(Object.keys((saved as { agent: object }).agent).toSorted()).toEqual(
        names.slice(0, 6).filter((item) => item !== "helper-3"),
      )
    }),
  ),
)

it.live("a save interrupted while it writes or waits leaves a whole file and lets the next one in", () =>
  inGlobalFolder("vector.json", "{}", (file) =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const writing = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let writes = 0
      const slow = Layer.succeed(FSUtil.Service, {
        ...fs,
        writeFileString: (target, data, options) =>
          target !== file
            ? fs.writeFileString(target, data, options)
            : Effect.sync(() => writes++).pipe(
                Effect.andThen(Deferred.succeed(writing, undefined)),
                Effect.andThen(Deferred.await(release)),
                Effect.andThen(fs.writeFileString(target, data, options)),
              ),
      } satisfies FSUtil.Interface)
      yield* Effect.gen(function* () {
        const config = yield* Config.Service
        const first = yield* config.updateGlobal(off("helper-0")).pipe(Effect.forkChild)
        yield* Deferred.await(writing)
        const waiting = yield* config.updateGlobal(off("helper-1")).pipe(Effect.forkChild({ startImmediately: true }))
        // Time to reach the queue. It stops at once, while the first still holds the turn.
        yield* Effect.sleep("200 millis")
        expect(writes).toBe(1)
        yield* Fiber.interrupt(waiting)
        const stop = yield* Fiber.interrupt(first).pipe(Effect.forkChild({ startImmediately: true }))
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(stop)
        yield* config.updateGlobal(off("helper-2"))
      }).pipe(Effect.provide(Layer.fresh(configWith(slow))))
      expect((yield* FSUtil.use.readJson(file)) as object).toMatchObject({
        agent: { "helper-0": { disable: true }, "helper-2": { disable: true } },
      })
      expect(yield* FSUtil.use.readFileString(file)).not.toContain("helper-1")
    }),
  ),
)
