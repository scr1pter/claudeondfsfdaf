import { describe, expect } from "bun:test"
import { Effect, Exit, Layer, Logger, Scope } from "effect"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { AbsolutePath } from "@vectordevai/core/schema"
import { Global } from "@vectordevai/core/global"
import { Reference } from "@vectordevai/core/reference"
import { Repository } from "@vectordevai/core/repository"
import { RepositoryCache } from "@vectordevai/core/repository-cache"
import { it } from "./lib/effect"

const cache = Layer.mock(RepositoryCache.Service, {
  ensure: () => Effect.die("unexpected Git materialization"),
})
const referenceLayer = AppNodeBuilder.build(Reference.node, [[RepositoryCache.node, cache]])

describe("Reference", () => {
  it.effect("registers normalized sources for the owning scope", () =>
    Effect.gen(function* () {
      const references = yield* Reference.Service
      const scope = yield* Scope.make()
      const path = AbsolutePath.make("/docs")
      const source = Reference.LocalSource.make({
        type: "local",
        path,
        description: "Use for API documentation",
        hidden: true,
      })
      yield* references.transform((editor) => editor.add("docs", source)).pipe(Scope.provide(scope))

      expect(yield* references.list()).toEqual([
        new Reference.Info({ name: "docs", path, description: "Use for API documentation", hidden: true, source }),
      ])

      yield* Scope.close(scope, Exit.void)
      expect(yield* references.list()).toEqual([])
    }).pipe(Effect.provide(referenceLayer)),
  )

  it.effect("derives Git paths without exposing cache operations", () =>
    Effect.gen(function* () {
      const references = yield* Reference.Service
      const repository = Repository.parseRemote("owner/repo")
      const source = Reference.GitSource.make({ type: "git", repository: "owner/repo", branch: "main" })
      yield* references.transform((editor) => editor.add("sdk", source))

      expect(yield* references.list()).toEqual([
        new Reference.Info({
          name: "sdk",
          path: AbsolutePath.make(Repository.cachePath(Global.Path.repos, repository)),
          source,
        }),
      ])
    }).pipe(Effect.scoped, Effect.provide(referenceLayer)),
  )

  it.effect("preserves configured Git descriptions", () =>
    Effect.gen(function* () {
      const references = yield* Reference.Service
      const repository = Repository.parseRemote("owner/repo")
      const source = Reference.GitSource.make({
        type: "git",
        repository: "owner/repo",
        description: "Use for SDK implementation details",
      })
      yield* references.transform((editor) => editor.add("sdk", source))

      expect(yield* references.list()).toEqual([
        new Reference.Info({
          name: "sdk",
          path: AbsolutePath.make(Repository.cachePath(Global.Path.repos, repository)),
          description: "Use for SDK implementation details",
          source,
        }),
      ])
    }).pipe(Effect.scoped, Effect.provide(referenceLayer)),
  )

  it.effect("keeps the intranet and SSH references the user configured", () =>
    Effect.gen(function* () {
      const references = yield* Reference.Service
      const configured = {
        intranet: "https://git.corp.internal/owner/repo.git",
        lan: "http://192.168.1.20/owner/repo.git",
        ssh: "ssh://git@github.com/owner/private.git",
        scp: "git@github.com:owner/other.git",
      }
      for (const [name, repository] of Object.entries(configured)) {
        yield* references.transform((editor) => editor.add(name, Reference.GitSource.make({ type: "git", repository })))
      }

      expect((yield* references.list()).map((item) => item.name).toSorted()).toEqual(Object.keys(configured).toSorted())
    }).pipe(Effect.scoped, Effect.provide(referenceLayer)),
  )

  it.live("names a repository without the user part of its address, listed and in the log", () =>
    Effect.gen(function* () {
      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("", { status: 404 }) }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      )
      const lines: string[] = []
      const failed = Promise.withResolvers<void>()
      const references = yield* Reference.Service
      const add = (name: string, repository: string) =>
        references.transform((editor) => editor.add(name, Reference.GitSource.make({ type: "git", repository })))
      yield* Effect.gen(function* () {
        yield* add("private", `http://someone:in-the-address@127.0.0.1:${server.port}/owner/repo.git`)
        yield* Effect.promise(() => failed.promise)
      }).pipe(
        Effect.provide(
          Logger.layer([
            Logger.map(Logger.formatLogFmt, (line) => {
              lines.push(line)
              if (line.includes("failed to materialize reference")) failed.resolve()
            }),
          ]),
        ),
      )

      expect((yield* references.list()).map((item) => item.source)).toEqual([
        { type: "git", repository: `http://127.0.0.1:${server.port}/owner/repo.git` },
      ])
      expect(lines.join("\n")).toContain(`127.0.0.1:${server.port}/owner/repo`)
      expect(lines.join("\n")).not.toContain("in-the-address")
    }).pipe(Effect.scoped, Effect.provide(AppNodeBuilder.build(Reference.node))),
  )
})
