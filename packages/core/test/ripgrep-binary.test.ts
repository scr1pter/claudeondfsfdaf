import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Cause, Deferred, Effect, Exit, Fiber, Layer } from "effect"
import { FetchHttpClient } from "effect/unstable/http"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { OpenFolders } from "@vectordevai/core/open-folders"
import { RipgrepBinary } from "@vectordevai/core/ripgrep/binary"

test("ripgrep preparation retries after its first caller is interrupted", async () => {
  const entered = Deferred.makeUnsafe<void>()
  const state = { calls: 0, path: "" }
  const filesystem = withFileLookup((path) =>
    Effect.gen(function* () {
      state.calls++
      state.path = path
      if (state.calls === 1) {
        yield* Deferred.succeed(entered, undefined)
        yield* Effect.never
      }
      return true
    }),
  )

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const binary = yield* RipgrepBinary.Service
        const first = yield* binary.filepath.pipe(Effect.forkChild)
        yield* Deferred.await(entered)
        const waiting = yield* binary.filepath.pipe(Effect.forkChild)
        yield* Fiber.interrupt(first)
        const interrupted = yield* Fiber.await(first)
        expect(Exit.isFailure(interrupted) && Cause.hasInterrupts(interrupted.cause)).toBe(true)

        const retry = yield* Fiber.await(waiting)
        expect(Exit.isSuccess(retry)).toBe(true)
        if (Exit.isSuccess(retry)) expect(retry.value).toBe(state.path)
        expect(yield* binary.filepath).toBe(state.path)
        expect(state.calls).toBe(2)
      }),
    ).pipe(
      Effect.provide(LayerNode.compile(RipgrepBinary.node, [[FSUtil.node, filesystem]])),
      Effect.timeout("3 seconds"),
    ),
  )
})

test("ripgrep preparation deduplicates success while a waiting caller cancels", async () => {
  const entered = Deferred.makeUnsafe<void>()
  const release = Deferred.makeUnsafe<void>()
  const state = { calls: 0, path: "" }
  const filesystem = withFileLookup((path) =>
    Effect.gen(function* () {
      state.calls++
      state.path = path
      yield* Deferred.succeed(entered, undefined)
      yield* Deferred.await(release)
      return true
    }),
  )

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const binary = yield* RipgrepBinary.Service
        const first = yield* binary.filepath.pipe(Effect.forkChild)
        yield* Deferred.await(entered)
        const canceled = yield* binary.filepath.pipe(Effect.forkChild)
        const waiting = yield* binary.filepath.pipe(Effect.forkChild)
        yield* Fiber.interrupt(canceled)
        const interrupted = yield* Fiber.await(canceled)
        expect(Exit.isFailure(interrupted) && Cause.hasInterrupts(interrupted.cause)).toBe(true)
        yield* Deferred.succeed(release, undefined)

        expect(yield* Fiber.join(first)).toBe(state.path)
        expect(yield* Fiber.join(waiting)).toBe(state.path)
        expect(yield* binary.filepath).toBe(state.path)
        expect(state.calls).toBe(1)
      }),
    ).pipe(
      Effect.provide(LayerNode.compile(RipgrepBinary.node, [[FSUtil.node, filesystem]])),
      Effect.timeout("3 seconds"),
    ),
  )
})

test("with Vector Local on, one Allow once lets the release and GitHub's redirect to its asset host through", async () => {
  const sent: string[] = []
  const written: (string | Uint8Array)[] = []
  // GitHub, answered here: the release redirects to its asset host, which sends the archive.
  const fetch: typeof globalThis.fetch = Object.assign(
    async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      sent.push(url.host)
      if (url.host === "github.com")
        return new Response(null, {
          status: 302,
          headers: { location: `https://release-assets.githubusercontent.com${url.pathname}` },
        })
      return new Response("archive")
    },
    { preconnect: () => {} },
  )
  // No ripgrep on this computer, and writing the archive ends the preparation: the download is what is checked.
  const stop = new Error("the archive was written")
  const filesystem = Layer.effect(
    FSUtil.Service,
    Effect.map(FSUtil.Service, (fs) =>
      FSUtil.Service.of({
        ...fs,
        isFile: () => Effect.succeed(false),
        ensureDir: () => Effect.void,
        writeWithDirs: (_path, content) =>
          Effect.sync(() => written.push(content)).pipe(Effect.andThen(Effect.die(stop))),
      }),
    ),
  ).pipe(Layer.provide(LayerNode.compile(FSUtil.node)))
  Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
  try {
    Egress.grant("ripgrep-download", { once: true })
    const exit = await Effect.runPromise(
      Effect.gen(function* () {
        const binary = yield* RipgrepBinary.Service
        return yield* Effect.exit(binary.filepath)
      }).pipe(
        Effect.provideService(FetchHttpClient.Fetch, fetch),
        Effect.provide(LayerNode.compile(RipgrepBinary.node, [[FSUtil.node, filesystem]])),
        Effect.timeout("3 seconds"),
      ),
    )
    expect(sent).toEqual(["github.com", "release-assets.githubusercontent.com"])
    expect(written.map((content) => new TextDecoder().decode(content as Uint8Array))).toEqual(["archive"])
    expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBe(stop)
  } finally {
    Egress.configure(LocalPolicy.OFF)
    await Egress.erase()
  }
})

// Searches run outside any sandbox, in the repository Vector serves from here, where node_modules/.bin stays the
// project's to write under Vector Local's sandbox. An rg a command left there is never the one searches run, though it
// comes first on PATH.
test.skipIf(process.platform === "win32")("ripgrep never comes from a PATH folder in the repository", async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "vector-rg-")))
  const repo = path.join(root, "repo")
  const bin = path.join(repo, "node_modules", ".bin")
  await fs.mkdir(path.join(repo, ".git"), { recursive: true })
  await fs.mkdir(bin, { recursive: true })
  await fs.writeFile(path.join(bin, "rg"), "#!/bin/sh\necho planted\n", { mode: 0o755 })
  const before = { cwd: process.cwd(), PATH: process.env.PATH }
  process.chdir(repo)
  process.env.PATH = [bin, before.PATH].join(path.delimiter)
  const found = await Effect.runPromise(
    Effect.scoped(Effect.flatMap(RipgrepBinary.Service, (binary) => binary.filepath)).pipe(
      Effect.provide(
        LayerNode.compile(RipgrepBinary.node, [[FSUtil.node, withFileLookup(() => Effect.succeed(true))]]),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          process.chdir(before.cwd)
          process.env.PATH = before.PATH
        }),
      ),
    ),
  )
  await fs.rm(root, { recursive: true, force: true })
  expect(found.startsWith(repo)).toBe(false)
})

// The lookup is kept for the life of the process, and a folder opened after it may be the one that holds the rg it found.
test.skipIf(process.platform === "win32")(
  "ripgrep is looked up again once its folder is a project Vector has open",
  async () => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "vector-rg-")))
    const [project, tools] = ["project", "tools"].map((name) => path.join(root, name))
    const bin = path.join(project, "node_modules", ".bin")
    for (const dir of [bin, tools]) {
      await fs.mkdir(dir, { recursive: true })
      await fs.writeFile(path.join(dir, "rg"), "#!/bin/sh\n", { mode: 0o755 })
    }
    const before = process.env.PATH
    process.env.PATH = [bin, tools].join(path.delimiter)
    const found = await Effect.runPromise(
      Effect.gen(function* () {
        const binary = yield* RipgrepBinary.Service
        const first = yield* binary.filepath
        OpenFolders.add(project)
        return [first, yield* binary.filepath, yield* binary.filepath]
      }).pipe(
        Effect.provide(LayerNode.compile(RipgrepBinary.node)),
        Effect.ensuring(Effect.sync(() => (process.env.PATH = before))),
      ),
    )
    await fs.rm(root, { recursive: true, force: true })
    expect(found).toEqual([bin, tools, tools].map((dir) => path.join(dir, "rg")))
  },
)

function withFileLookup(isFile: FSUtil.Interface["isFile"]) {
  return Layer.effect(
    FSUtil.Service,
    Effect.map(FSUtil.Service, (fs) => FSUtil.Service.of({ ...fs, isFile })),
  ).pipe(Layer.provide(LayerNode.compile(FSUtil.node)))
}
