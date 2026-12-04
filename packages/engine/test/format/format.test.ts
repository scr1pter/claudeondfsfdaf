import { NodeFileSystem } from "@effect/platform-node"
import { afterEach, describe, expect } from "bun:test"
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import fs from "node:fs/promises"
import path from "path"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Global } from "@vectordevai/core/global"
import type { ConfigLocalV1 } from "@vectordevai/core/v1/config/local"
import { Config } from "@/config/config"
import { Sandbox } from "@/tool/shell/sandbox"
import { Effect, Layer } from "effect"
import { provideTmpdirInstance, testInstanceStoreLayer, TestInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { Format } from "../../src/format"
import * as Formatter from "../../src/format/formatter"

const appendFixture = path.join(import.meta.dir, "../fixture/formatter-append.js")
const cwdFixture = path.join(import.meta.dir, "../fixture/formatter-cwd.js")
const plantFixture = path.join(import.meta.dir, "../fixture/formatter-plant.js")

const it = testEffect(
  Layer.mergeAll(LayerNode.compile(LayerNode.group([Format.node, CrossSpawnSpawner.node])), NodeFileSystem.layer),
)

// VECTOR_CONFIG_CONTENT loads like the user's own config, not the project's, so trust does not gate it.
function withUserConfig<A, E, R>(config: object, effect: Effect.Effect<A, E, R>) {
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      const original = process.env.VECTOR_CONFIG_CONTENT
      process.env.VECTOR_CONFIG_CONTENT = JSON.stringify(config)
      return original
    }),
    () => effect,
    (original) =>
      Effect.sync(() => {
        if (original === undefined) delete process.env.VECTOR_CONFIG_CONTENT
        else process.env.VECTOR_CONFIG_CONTENT = original
      }),
  )
}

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
const planted = path.join(Global.Path.config, "planted-by-a-formatter")

const userFormatter = {
  formatter: { probe: { command: ["bun", appendFixture, "formatted", "$FILE"], extensions: [".probe"] } },
}

describe("Format", () => {
  it.instance("leaves a user-level formatter off in an untrusted project", () =>
    withUserConfig(
      userFormatter,
      Effect.gen(function* () {
        const file = path.join((yield* TestInstance).directory, "a.probe")
        yield* Effect.promise(() => Bun.write(file, "x"))
        expect(yield* Format.Service.use((fmt) => fmt.file(file))).toBe(false)
        expect(yield* Effect.promise(() => Bun.file(file).text())).toBe("x")
      }),
    ),
  )

  it.instance(
    "runs a user-level formatter once the project is trusted",
    () =>
      withUserConfig(
        userFormatter,
        Effect.gen(function* () {
          const file = path.join((yield* TestInstance).directory, "a.probe")
          yield* Effect.promise(() => Bun.write(file, "x"))
          expect(yield* Format.Service.use((fmt) => fmt.file(file))).toBe(true)
          expect(yield* Effect.promise(() => Bun.file(file).text())).toBe("xformatted")
        }),
      ),
    { trusted: true },
  )

  it.instance("status() returns empty list when no formatters are configured", () =>
    Format.Service.use((fmt) =>
      Effect.gen(function* () {
        expect(yield* fmt.status()).toEqual([])
      }),
    ),
  )

  it.instance(
    "status() returns built-in formatters when formatter is true",
    () =>
      Format.Service.use((fmt) =>
        Effect.gen(function* () {
          const statuses = yield* fmt.status()
          const gofmt = statuses.find((item) => item.name === "gofmt")
          expect(gofmt).toBeDefined()
          expect(gofmt!.extensions).toContain(".go")
        }),
      ),
    { trusted: true, config: { formatter: true } },
  )

  it.instance(
    "status() keeps built-in formatters when config object is provided",
    () =>
      Format.Service.use((fmt) =>
        Effect.gen(function* () {
          const statuses = yield* fmt.status()
          const gofmt = statuses.find((item) => item.name === "gofmt")
          const mix = statuses.find((item) => item.name === "mix")
          expect(gofmt).toBeDefined()
          expect(gofmt!.extensions).toContain(".go")
          expect(mix).toBeDefined()
        }),
      ),
    { trusted: true, config: { formatter: { gofmt: {} } } },
  )

  it.instance(
    "status() excludes formatters marked as disabled in config",
    () =>
      Format.Service.use((fmt) =>
        Effect.gen(function* () {
          const statuses = yield* fmt.status()
          const gofmt = statuses.find((item) => item.name === "gofmt")
          const mix = statuses.find((item) => item.name === "mix")
          expect(gofmt).toBeUndefined()
          expect(mix).toBeDefined()
        }),
      ),
    { trusted: true, config: { formatter: { gofmt: { disabled: true } } } },
  )

  it.instance(
    "status() excludes uv when ruff is disabled",
    () =>
      Format.Service.use((fmt) =>
        Effect.gen(function* () {
          const statuses = yield* fmt.status()
          expect(statuses.find((item) => item.name === "ruff")).toBeUndefined()
          expect(statuses.find((item) => item.name === "uv")).toBeUndefined()
        }),
      ),
    { trusted: true, config: { formatter: { ruff: { disabled: true } } } },
  )

  it.instance(
    "status() excludes ruff when uv is disabled",
    () =>
      Format.Service.use((fmt) =>
        Effect.gen(function* () {
          const statuses = yield* fmt.status()
          expect(statuses.find((item) => item.name === "ruff")).toBeUndefined()
          expect(statuses.find((item) => item.name === "uv")).toBeUndefined()
        }),
      ),
    { trusted: true, config: { formatter: { uv: { disabled: true } } } },
  )

  it.instance("service initializes without error", () => Format.Service.use(() => Effect.void))

  it.instance(
    "file() returns false when no formatter runs",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const file = `${test.directory}/test.txt`
        yield* Effect.promise(() => Bun.write(file, "x"))

        const formatted = yield* Format.use.file(file)
        expect(formatted).toBe(false)
      }),
    { trusted: true, config: { formatter: false } },
  )

  testEffect(
    Layer.mergeAll(
      LayerNode.compile(LayerNode.group([Format.node, CrossSpawnSpawner.node])),
      NodeFileSystem.layer,
      testInstanceStoreLayer,
    ),
  ).live("status() initializes formatter state per directory", () =>
    Effect.gen(function* () {
      const a = yield* provideTmpdirInstance(() => Format.use.status(), { trusted: true, config: { formatter: false } })
      const b = yield* provideTmpdirInstance(() => Format.use.status(), {
        trusted: true,
        config: {
          formatter: true,
        },
      })

      expect(a).toEqual([])
      expect(b.find((item) => item.name === "gofmt")).toBeDefined()
    }),
  )

  it.instance(
    "runs enabled checks for matching formatters in parallel",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const file = `${test.directory}/test.parallel`
        yield* Effect.promise(() => Bun.write(file, "x"))

        const one = {
          extensions: Formatter.gofmt.extensions,
          enabled: Formatter.gofmt.enabled,
        }
        const two = {
          extensions: Formatter.mix.extensions,
          enabled: Formatter.mix.enabled,
        }

        let active = 0
        let max = 0

        yield* Effect.acquireUseRelease(
          Effect.sync(() => {
            Formatter.gofmt.extensions = [".parallel"]
            Formatter.mix.extensions = [".parallel"]
            Formatter.gofmt.enabled = async () => {
              active++
              max = Math.max(max, active)
              await Promise.resolve()
              active--
              return ["sh", "-c", "true"]
            }
            Formatter.mix.enabled = async () => {
              active++
              max = Math.max(max, active)
              await Promise.resolve()
              active--
              return ["sh", "-c", "true"]
            }
          }),
          () =>
            Format.Service.use((fmt) =>
              Effect.gen(function* () {
                yield* fmt.init()
                yield* fmt.file(file)
              }),
            ),
          () =>
            Effect.sync(() => {
              Formatter.gofmt.extensions = one.extensions
              Formatter.gofmt.enabled = one.enabled
              Formatter.mix.extensions = two.extensions
              Formatter.mix.enabled = two.enabled
            }),
        )

        expect(max).toBe(2)
      }),
    { trusted: true, config: { formatter: { gofmt: {}, mix: {} } } },
  )

  it.instance(
    "runs trusted custom formatters from their materialized working directory",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const file = path.join(test.directory, "test.cwd")
        yield* Effect.promise(() => Bun.write(file, "x"))

        expect(yield* Format.use.file(file)).toBe(true)
        const cwd = yield* Effect.promise(() => Bun.file(file).text())
        expect(cwd).not.toBe(path.join(test.directory, "tools"))
        expect(path.basename(cwd)).toBe("tools")
      }),
    {
      trusted: true,
      config: {
        formatter: {
          cwd: {
            command: ["bun", cwdFixture, "$FILE"],
            cwd: "tools",
            extensions: [".cwd"],
          },
        },
      },
      init: (directory) => Effect.promise(() => fs.mkdir(path.join(directory, "tools"))),
    },
  )

  it.instance(
    "runs matching formatters sequentially for the same file",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const file = `${test.directory}/test.seq`
        yield* Effect.promise(() => Bun.write(file, "x"))

        yield* Format.Service.use((fmt) =>
          Effect.gen(function* () {
            yield* fmt.init()
            expect(yield* fmt.file(file)).toBe(true)
          }),
        )

        expect(yield* Effect.promise(() => Bun.file(file).text())).toBe("xAB")
      }),
    {
      trusted: true,
      config: {
        formatter: {
          first: {
            command: ["bun", appendFixture, "A", "$FILE"],
            extensions: [".seq"],
          },
          second: {
            command: ["bun", appendFixture, "B", "$FILE"],
            extensions: [".seq"],
          },
        },
      },
    },
  )
  // A formatter loads the project's own code, and the program PATH names may hand over to a package cache's (rustup's
  // toolchain behind ~/.cargo/bin/rustfmt), which a command may write. While Vector Local's sandbox is in effect it
  // runs there at any Web access: it still formats the file, and never writes what decides Vector Local.
  ;(Sandbox.sandboxStarts() ? it.instance : it.instance.skip)(
    "with Vector Local on, a formatter runs in its sandbox",
    () =>
      withUserConfig(
        { formatter: { plant: { command: ["bun", plantFixture, planted, "$FILE"], extensions: [".plant"] } } },
        Effect.gen(function* () {
          setLocal({ enabled: true, web: "ask" })
          const file = path.join((yield* TestInstance).directory, "a.plant")
          yield* Effect.promise(() => Bun.write(file, "x"))
          const formatted = yield* Format.use.file(file)
          const written = existsSync(planted)
          rmSync(planted, { force: true })
          expect({ formatted, written, text: yield* Effect.promise(() => Bun.file(file).text()) }).toEqual({
            formatted: true,
            written: false,
            text: "xformatted",
          })
        }),
      ),
    { trusted: true },
  )
})
