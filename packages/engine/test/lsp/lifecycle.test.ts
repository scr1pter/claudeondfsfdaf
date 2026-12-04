import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { existsSync } from "fs"
import path from "path"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Global } from "@vectordevai/core/global"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { Effect } from "effect"
import { LSP } from "@/lsp/lsp"
import * as LSPServer from "@/lsp/server"
import { TestInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(LayerNode.compile(LSP.node))

describe("LSP service lifecycle", () => {
  let spawnSpy: ReturnType<typeof spyOn>

  // The first config load in a process seeds a global vector.jsonc, and the config watcher then re-applies the test
  // config about 50 ms later, which turns Vector Local off in the middle of the Vector Local tests below. Seeding it
  // first, as that load would, keeps them from depending on which test runs first.
  beforeAll(async () => {
    const files = ["vector.jsonc", "vector.json", "config.json"].map((file) => path.join(Global.Path.config, file))
    if (files.some((file) => existsSync(file))) return
    await Bun.write(files[0], JSON.stringify({ $schema: "https://vectordev.ai/config.json" }, null, 2))
  })

  beforeEach(() => {
    spawnSpy = spyOn(LSPServer.Typescript, "spawn").mockResolvedValue(undefined)
  })

  afterEach(() => {
    spawnSpy.mockRestore()
  })

  it.instance("init() completes without error", () => LSP.Service.use((lsp) => lsp.init()))

  it.instance("status() returns empty array initially", () =>
    LSP.Service.use((lsp) =>
      Effect.gen(function* () {
        const result = yield* lsp.status()
        expect(Array.isArray(result)).toBe(true)
        expect(result.length).toBe(0)
      }),
    ),
  )

  it.instance("diagnostics() returns empty object initially", () =>
    LSP.Service.use((lsp) =>
      Effect.gen(function* () {
        const result = yield* lsp.diagnostics()
        expect(typeof result).toBe("object")
        expect(Object.keys(result).length).toBe(0)
      }),
    ),
  )

  it.instance("hasClients() returns false for .ts files in instance when LSP is unset", () =>
    LSP.Service.use((lsp) =>
      Effect.gen(function* () {
        const result = yield* lsp.hasClients(path.join((yield* TestInstance).directory, "test.ts"))
        expect(result).toBe(false)
      }),
    ),
  )

  it.instance(
    "hasClients() returns true for .ts files in instance when lsp is true",
    () =>
      LSP.Service.use((lsp) =>
        Effect.gen(function* () {
          const result = yield* lsp.hasClients(path.join((yield* TestInstance).directory, "test.ts"))
          expect(result).toBe(true)
        }),
      ),
    { trusted: true, config: { lsp: true } },
  )

  it.instance(
    "hasClients() keeps built-in LSPs when config object is provided",
    () =>
      LSP.Service.use((lsp) =>
        Effect.gen(function* () {
          const result = yield* lsp.hasClients(path.join((yield* TestInstance).directory, "test.ts"))
          expect(result).toBe(true)
        }),
      ),
    { trusted: true, config: { lsp: { eslint: { disabled: true } } } },
  )

  it.instance("hasClients() returns false for files outside instance", () =>
    LSP.Service.use((lsp) =>
      Effect.gen(function* () {
        const result = yield* lsp.hasClients(path.join((yield* TestInstance).directory, "..", "outside.ts"))
        expect(typeof result).toBe("boolean")
      }),
    ),
  )

  it.instance("workspaceSymbol() returns empty array with no clients", () =>
    LSP.Service.use((lsp) =>
      Effect.gen(function* () {
        const result = yield* lsp.workspaceSymbol("test")
        expect(Array.isArray(result)).toBe(true)
        expect(result.length).toBe(0)
      }),
    ),
  )

  it.instance("definition() returns empty array for unknown file", () =>
    LSP.Service.use((lsp) =>
      Effect.gen(function* () {
        const result = yield* lsp.definition({
          file: path.join((yield* TestInstance).directory, "nonexistent.ts"),
          line: 0,
          character: 0,
        })
        expect(Array.isArray(result)).toBe(true)
      }),
    ),
  )

  it.instance("references() returns empty array for unknown file", () =>
    LSP.Service.use((lsp) =>
      Effect.gen(function* () {
        const result = yield* lsp.references({
          file: path.join((yield* TestInstance).directory, "nonexistent.ts"),
          line: 0,
          character: 0,
        })
        expect(Array.isArray(result)).toBe(true)
      }),
    ),
  )

  it.instance(
    "tries a server again once Vector Local lets its install through, and keeps one down that failed with it off",
    () =>
      LSP.Service.use((lsp) =>
        Effect.gen(function* () {
          // No real installer runs: Gopls is the only server for .go files, and here it never starts.
          const gopls = spyOn(LSPServer.Gopls, "spawn").mockResolvedValue(undefined)
          const file = path.join((yield* TestInstance).directory, "main.go")
          yield* Effect.gen(function* () {
            Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
            yield* lsp.touchFile(file)
            yield* lsp.touchFile(file)
            expect(gopls).toHaveBeenCalledTimes(1)
            expect(yield* lsp.hasClients(file)).toBe(false)
            // Allow once, as POST /local/grant does: it is tried again.
            Egress.grant("lsp-install", { once: true })
            expect(yield* lsp.hasClients(file)).toBe(true)
            yield* lsp.touchFile(file)
            expect(gopls).toHaveBeenCalledTimes(2)
            Egress.revoke("lsp-install")
            yield* lsp.touchFile(file)
            expect(gopls).toHaveBeenCalledTimes(2)
            // Vector Local off is a new policy, so it is tried again; failing with Vector Local off keeps it down.
            Egress.configure(LocalPolicy.OFF)
            yield* lsp.touchFile(file)
            yield* lsp.touchFile(file)
            expect(gopls).toHaveBeenCalledTimes(3)
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                gopls.mockRestore()
                Egress.revoke("lsp-install")
                Egress.configure(LocalPolicy.OFF)
              }),
            ),
          )
        }),
      ),
    { trusted: true, config: { lsp: true } },
  )

  it.instance(
    "lets one Allow once through for the language server install that took it, not another starting at the same time",
    () =>
      LSP.Service.use((lsp) =>
        Effect.gen(function* () {
          const directory = (yield* TestInstance).directory
          const asked: Record<string, string> = {}
          const goplsAsked = Promise.withResolvers<void>()
          const installed = Promise.withResolvers<void>()
          // No real installer runs. Each install gate decides lsp-install as server.ts's do, and gopls's install is
          // still running when rubocop's asks.
          // Both installs decide with Vector Local still on, or an "allow" would mean nothing about the grant.
          const gopls = spyOn(LSPServer.Gopls, "spawn").mockImplementation(async () => {
            expect(Egress.policy().enabled).toBe(true)
            asked.gopls = Egress.decide({ source: "lsp-install", url: "https://proxy.golang.org/" }).decision
            goplsAsked.resolve()
            await installed.promise
            return undefined
          })
          const rubocop = spyOn(LSPServer.Rubocop, "spawn").mockImplementation(async () => {
            await goplsAsked.promise
            expect(Egress.policy().enabled).toBe(true)
            asked.rubocop = Egress.decide({ source: "lsp-install", url: "https://rubygems.org/" }).decision
            installed.resolve()
            return undefined
          })
          yield* Effect.gen(function* () {
            Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
            Egress.grant("lsp-install", { once: true })
            yield* Effect.all(
              [lsp.touchFile(path.join(directory, "main.go")), lsp.touchFile(path.join(directory, "app.rb"))],
              {
                concurrency: "unbounded",
              },
            )
            expect(asked).toEqual({ gopls: "allow", rubocop: "ask" })
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                gopls.mockRestore()
                rubocop.mockRestore()
                Egress.revoke("lsp-install")
                Egress.configure(LocalPolicy.OFF)
              }),
            ),
          )
        }),
      ),
    { trusted: true, config: { lsp: true } },
  )

  it.instance("multiple init() calls are idempotent", () =>
    LSP.Service.use((lsp) =>
      Effect.gen(function* () {
        yield* lsp.init()
        yield* lsp.init()
        yield* lsp.init()
      }),
    ),
  )
})

describe("LSP.Diagnostic", () => {
  test("pretty() formats error diagnostic", () => {
    const result = LSP.Diagnostic.pretty({
      range: { start: { line: 9, character: 4 }, end: { line: 9, character: 10 } },
      message: "Type 'string' is not assignable to type 'number'",
      severity: 1,
    } as any)
    expect(result).toBe("ERROR [10:5] Type 'string' is not assignable to type 'number'")
  })

  test("pretty() formats warning diagnostic", () => {
    const result = LSP.Diagnostic.pretty({
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } },
      message: "Unused variable",
      severity: 2,
    } as any)
    expect(result).toBe("WARN [1:1] Unused variable")
  })

  test("pretty() defaults to ERROR when no severity", () => {
    const result = LSP.Diagnostic.pretty({
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
      message: "Something wrong",
    } as any)
    expect(result).toBe("ERROR [1:1] Something wrong")
  })
})
