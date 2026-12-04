import { describe, expect, beforeAll, beforeEach, afterAll } from "bun:test"
import { Deferred, Effect, Exit, Fiber, Layer, Logger, References, Ref, Schedule } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/unstable/http"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNodePlatform } from "@vectordevai/core/effect/app-node-platform"
import { Flag } from "@vectordevai/core/flag/flag"
import { Global } from "@vectordevai/core/global"
import { FSUtil } from "@vectordevai/core/fs-util"
import { ModelCatalog } from "@vectordevai/core/model-catalog"
import { InstallationChannel, InstallationVersion } from "@vectordevai/core/installation/version"
import { Hash } from "@vectordevai/core/util/hash"
import { it } from "./lib/effect"
import { readFile, rm, stat, writeFile, utimes, mkdir, mkdtemp } from "fs/promises"
import path from "path"
import os from "os"

// test/preload.ts pins VECTOR_MODELS_PATH to a fixture so other tests can
// resolve providers without network. These tests need to drive the on-disk
// cache themselves and silence the eager refresh fork. Save/restore around
// the suite — never leak the mutation to subsequent test files in the same
// bun process.
const ORIGINAL_MODELS_PATH = Flag.VECTOR_MODELS_PATH
const ORIGINAL_DISABLE_FETCH = Flag.VECTOR_DISABLE_MODELS_FETCH
const ORIGINAL_MODELS_URL = Flag.VECTOR_MODELS_URL
const ORIGINAL_CACHE = Global.Path.cache
const directory = await mkdtemp(path.join(os.tmpdir(), "vector-catalog-test-"))
const mirror = "https://vectordev.ai/models"
beforeAll(() => {
  Flag.VECTOR_MODELS_PATH = undefined
  Flag.VECTOR_DISABLE_MODELS_FETCH = true
  Flag.VECTOR_MODELS_URL = undefined
  Global.Path.cache = directory
})
afterAll(() => {
  Flag.VECTOR_MODELS_PATH = ORIGINAL_MODELS_PATH
  Flag.VECTOR_DISABLE_MODELS_FETCH = ORIGINAL_DISABLE_FETCH
  Flag.VECTOR_MODELS_URL = ORIGINAL_MODELS_URL
  Global.Path.cache = ORIGINAL_CACHE
})

const cacheFile = () =>
  path.join(directory, `models-${Hash.fast(ModelCatalog.mirrorURL(Flag.VECTOR_MODELS_URL)!)}.json`)

const fixture: Record<string, ModelCatalog.Provider> = {
  lmstudio: {
    id: "lmstudio",
    name: "Acme",
    env: ["ACME_API_KEY"],
    models: {
      "lmstudio-1": {
        id: "lmstudio-1",
        name: "Acme One",
        release_date: "2026-01-01",
        attachment: false,
        reasoning: false,
        temperature: true,
        tool_call: true,
        limit: { context: 128000, output: 8192 },
      },
    },
  },
}

const fixture2: Record<string, ModelCatalog.Provider> = {
  cerebras: {
    id: "cerebras",
    name: "Beta",
    env: ["BETA_API_KEY"],
    models: {
      "cerebras-1": {
        id: "cerebras-1",
        name: "Beta One",
        release_date: "2026-02-01",
        attachment: false,
        reasoning: true,
        temperature: false,
        tool_call: false,
        limit: { context: 64000, output: 4096 },
      },
    },
  },
}

interface MockState {
  body: string
  status: number
  calls: Array<{ url: string; userAgent: string | null }>
}

const makeMockClient = (state: Ref.Ref<MockState>) =>
  HttpClient.make((request) =>
    Effect.gen(function* () {
      yield* Ref.update(state, (s) => ({
        ...s,
        calls: [...s.calls, { url: request.url, userAgent: request.headers["user-agent"] ?? null }],
      }))
      const s = yield* Ref.get(state)
      return HttpClientResponse.fromWeb(request, new Response(s.body, { status: s.status }))
    }),
  )

const buildLayer = (state: Ref.Ref<MockState>) =>
  // Layer.fresh is required because the ModelCatalog implementation is a module-level Layer constant,
  // and Effect.provide uses a process-global MemoMap by default — without fresh,
  // every test would reuse the cachedInvalidateWithTTL state from the first run.
  Layer.fresh(
    AppNodeBuilder.build(ModelCatalog.node, [
      [LayerNodePlatform.httpClient, Layer.succeed(HttpClient.HttpClient, makeMockClient(state))],
    ]),
  )

const writeCacheText = (text: string, mtimeMs?: number) =>
  Effect.promise(async () => {
    await mkdir(Global.Path.cache, { recursive: true })
    await writeFile(cacheFile(), text)
    if (mtimeMs !== undefined) {
      const t = mtimeMs / 1000
      await utimes(cacheFile(), t, t)
    }
  })

const writeCache = (data: object, mtimeMs?: number) => writeCacheText(JSON.stringify(data), mtimeMs)

const provided = <A, E>(state: Ref.Ref<MockState>, eff: Effect.Effect<A, E, ModelCatalog.Service>, fetch = false) =>
  Effect.gen(function* () {
    // Build with refresh disabled to exercise requests explicitly, without an eager background fork.
    const context = yield* Layer.build(buildLayer(state))
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        Flag.VECTOR_DISABLE_MODELS_FETCH = !fetch
      }),
      () => eff.pipe(Effect.provide(context)),
      () =>
        Effect.sync(() => {
          Flag.VECTOR_DISABLE_MODELS_FETCH = true
        }),
    )
  })

beforeEach(async () => {
  Flag.VECTOR_MODELS_URL = undefined
  Flag.VECTOR_MODELS_PATH = undefined
  Flag.VECTOR_DISABLE_MODELS_FETCH = true
  await rm(directory, { recursive: true, force: true })
})

afterAll(async () => {
  await rm(directory, { recursive: true, force: true })
})

const initialState: MockState = {
  body: JSON.stringify(fixture),
  status: 200,
  calls: [],
}

describe("ModelCatalog Service", () => {
  it.live("an interrupted initial load publishes its successful cache before cancellation", () =>
    Effect.gen(function* () {
      yield* writeCache(fixture)
      const started = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      let reads = 0
      const filesystem = Layer.effect(
        FSUtil.Service,
        Effect.gen(function* () {
          const fs = yield* FSUtil.Service
          return FSUtil.Service.of({
            ...fs,
            readJson: (file) =>
              Effect.gen(function* () {
                reads++
                yield* Deferred.succeed(started, undefined)
                yield* Deferred.await(release)
                return yield* fs.readJson(file)
              }),
          })
        }),
      ).pipe(Layer.provide(AppNodeBuilder.build(FSUtil.node)))
      yield* Effect.gen(function* () {
        const catalog = yield* ModelCatalog.Service
        const first = yield* catalog.get().pipe(Effect.forkChild)
        yield* Deferred.await(started)
        const cancellation = yield* Fiber.interrupt(first).pipe(Effect.forkChild({ startImmediately: true }))
        yield* Deferred.succeed(release, undefined)
        yield* Fiber.join(cancellation)
        expect(Exit.hasInterrupts(yield* Fiber.await(first))).toBe(true)

        const loaded = yield* catalog.get().pipe(Effect.exit)
        expect(Exit.isSuccess(loaded)).toBe(true)
        if (Exit.isSuccess(loaded)) expect(loaded.value).toEqual(fixture)
        expect(yield* catalog.get()).toEqual(fixture)
        expect(reads).toBe(1)
      }).pipe(Effect.provide(Layer.fresh(AppNodeBuilder.build(ModelCatalog.node, [[FSUtil.node, filesystem]]))))
    }),
  )

  it.live("get() returns providers from disk when cache file exists", () =>
    Effect.gen(function* () {
      yield* writeCache(fixture)
      const state = yield* Ref.make(initialState)
      const result = yield* provided(
        state,
        ModelCatalog.Service.use((s) => s.get()),
      )
      expect(result).toEqual(fixture)
      const final = yield* Ref.get(state)
      expect(final.calls).toEqual([])
    }),
  )

  it.live("get() returns empty catalog when disk empty, fetch disabled, and no bundled snapshot is injected", () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(initialState)
      const result = yield* provided(
        state,
        ModelCatalog.Service.use((s) => s.get()),
      )
      expect(result).toEqual({})
      const final = yield* Ref.get(state)
      expect(final.calls).toEqual([])
    }),
  )

  it.live("get() recovers from a corrupted mirror cache by fetching the explicitly configured source", () =>
    Effect.gen(function* () {
      Flag.VECTOR_MODELS_URL = mirror
      yield* writeCacheText("{")
      const state = yield* Ref.make({ ...initialState, body: JSON.stringify(fixture2) })
      const result = yield* provided(
        state,
        ModelCatalog.Service.use((s) => s.get()),
        true,
      )
      expect(result).toEqual(fixture2)
      expect(JSON.parse(yield* Effect.promise(() => readFile(cacheFile(), "utf8")))).toEqual(fixture2)
      const final = yield* Ref.get(state)
      expect(final.calls.length).toBe(1)
      expect(final.calls[0].url).toBe(`${mirror}/api.json`)
    }),
  )

  it.live("get() is single-flight under concurrent calls", () =>
    Effect.gen(function* () {
      yield* writeCache(fixture)
      const state = yield* Ref.make(initialState)
      const results = yield* provided(
        state,
        Effect.gen(function* () {
          const svc = yield* ModelCatalog.Service
          return yield* Effect.all([svc.get(), svc.get(), svc.get(), svc.get(), svc.get()], {
            concurrency: "unbounded",
          })
        }),
      )
      for (const result of results) expect(result).toEqual(fixture)
    }),
  )

  it.live("get() caches across calls (later disk writes are ignored until invalidate)", () =>
    Effect.gen(function* () {
      yield* writeCache(fixture)
      const state = yield* Ref.make(initialState)
      const first = yield* provided(
        state,
        Effect.gen(function* () {
          const svc = yield* ModelCatalog.Service
          const a = yield* svc.get()
          // mutate disk between calls — cache should mask the change
          yield* writeCache(fixture2)
          const b = yield* svc.get()
          return { a, b }
        }),
      )
      expect(first.a).toEqual(fixture)
      expect(first.b).toEqual(fixture)
    }),
  )

  it.live("refresh(true) fetches via HttpClient and updates the cache", () =>
    Effect.gen(function* () {
      Flag.VECTOR_MODELS_URL = mirror
      yield* writeCache(fixture)
      const state = yield* Ref.make({ ...initialState, body: JSON.stringify(fixture2) })
      const result = yield* provided(
        state,
        Effect.gen(function* () {
          const svc = yield* ModelCatalog.Service
          const before = yield* svc.get()
          yield* svc.refresh(true)
          const after = yield* svc.get()
          return { before, after }
        }),
        true,
      )
      expect(result.before).toEqual(fixture)
      expect(result.after).toEqual(fixture2)
      const final = yield* Ref.get(state)
      expect(final.calls.length).toBe(1)
      expect(final.calls[0].url).toBe(`${mirror}/api.json`)
      expect(final.calls[0].userAgent).toBe(`vector/${InstallationVersion} (${InstallationChannel}; cli)`)
    }),
  )

  it.live("refresh(false) skips fetch when on-disk file is fresh", () =>
    Effect.gen(function* () {
      Flag.VECTOR_MODELS_URL = mirror
      // Fresh: mtime within the 5-minute TTL.
      yield* writeCache(fixture, Date.now() - 1000)
      const state = yield* Ref.make({ ...initialState, body: JSON.stringify(fixture2) })
      yield* provided(
        state,
        ModelCatalog.Service.use((s) => s.refresh(false)),
        true,
      )
      const final = yield* Ref.get(state)
      expect(final.calls).toEqual([])
    }),
  )

  it.live("refresh(false) fetches when on-disk file is stale", () =>
    Effect.gen(function* () {
      Flag.VECTOR_MODELS_URL = mirror
      // Stale: mtime 10 minutes ago, beyond the 5-minute TTL.
      yield* writeCache(fixture, Date.now() - 10 * 60 * 1000)
      const state = yield* Ref.make({ ...initialState, body: JSON.stringify(fixture2) })
      const after = yield* provided(
        state,
        Effect.gen(function* () {
          const svc = yield* ModelCatalog.Service
          yield* svc.refresh(false)
          return yield* svc.get()
        }),
        true,
      )
      const final = yield* Ref.get(state)
      expect(final.calls.length).toBe(1)
      expect(after).toEqual(fixture2)
    }),
  )

  it.live("a refresh that fetches the cached text renews the cache file and keeps the loaded catalog", () =>
    Effect.gen(function* () {
      Flag.VECTOR_MODELS_URL = mirror
      const text = JSON.stringify(fixture)
      yield* writeCacheText(text, Date.now() - 10 * 60 * 1000)
      const state = yield* Ref.make({ ...initialState, body: text })
      const result = yield* provided(
        state,
        Effect.gen(function* () {
          const svc = yield* ModelCatalog.Service
          const before = yield* svc.get()
          yield* svc.refresh(false)
          const after = yield* svc.get()
          // Renewed: within the TTL again, so this one sends nothing.
          yield* svc.refresh(false)
          return { before, after }
        }),
        true,
      )
      expect(result.after).toBe(result.before)
      expect(result.after).toEqual(fixture)
      expect((yield* Ref.get(state)).calls.length).toBe(1)
      expect(yield* Effect.promise(() => readFile(cacheFile(), "utf8"))).toBe(text)
    }),
  )

  it.live("a refresh before the first load leaves an unchanged cache file for that load", () =>
    Effect.gen(function* () {
      Flag.VECTOR_MODELS_URL = mirror
      const text = JSON.stringify(fixture)
      yield* writeCacheText(text, Date.now() - 10 * 60 * 1000)
      const inode = (yield* Effect.promise(() => stat(cacheFile()))).ino
      const state = yield* Ref.make({ ...initialState, body: text })
      const result = yield* provided(
        state,
        Effect.gen(function* () {
          const svc = yield* ModelCatalog.Service
          yield* svc.refresh(false)
          const loaded = yield* svc.get()
          yield* svc.refresh(false)
          return loaded
        }),
        true,
      )
      expect(result).toEqual(fixture)
      expect((yield* Ref.get(state)).calls.length).toBe(1)
      // Renewed in place rather than rewritten.
      const after = yield* Effect.promise(() => stat(cacheFile()))
      expect(after.ino).toBe(inode)
      expect(Date.now() - after.mtimeMs).toBeLessThan(60_000)
    }),
  )

  it.live("a cache with no usable providers is reported once, though a refresh before the load kept it", () =>
    Effect.gen(function* () {
      Flag.VECTOR_MODELS_URL = mirror
      // Saved by a build that bundles this SDK; this build skips the only provider.
      const text = JSON.stringify({ lmstudio: { ...fixture.lmstudio, npm: "unreviewed-catalog-sdk" } })
      yield* writeCacheText(text, Date.now() - 10 * 60 * 1000)
      const messages: Array<{ level: string; message: unknown }> = []
      const state = yield* Ref.make({ ...initialState, body: text })
      const result = yield* provided(
        state,
        Effect.gen(function* () {
          const svc = yield* ModelCatalog.Service
          const warnings = () =>
            messages.filter(
              (entry) =>
                entry.level === "Warn" && JSON.stringify(entry.message).includes("model catalog is unavailable"),
            )
          yield* svc.refresh(false)
          const loaded = yield* svc.get()
          // Renewed by the first refresh, so this one sends nothing; only the load can report the cache.
          yield* svc.refresh(false)
          const reported = warnings()
          // A forced refresh fails the same way and stays quiet about it.
          yield* svc.refresh(true)
          return { loaded, reported, after: warnings() }
        }),
        true,
      ).pipe(
        Effect.provide(
          Logger.layer([
            Logger.make((options) => messages.push({ level: options.logLevel, message: options.message })),
          ]),
        ),
      )
      expect(result.loaded).toEqual({})
      expect((yield* Ref.get(state)).calls).toHaveLength(2)
      expect(result.reported).toHaveLength(1)
      expect(Bun.inspect(result.reported[0].message)).toContain("The model catalog mirror has no usable providers")
      expect(result.after).toHaveLength(1)
    }),
  )

  it.live("the startup refresh waits for the first load and keeps it when the mirror is unchanged", () =>
    Effect.gen(function* () {
      Flag.VECTOR_MODELS_URL = mirror
      const text = JSON.stringify(fixture)
      yield* writeCacheText(text, Date.now() - 10 * 60 * 1000)
      const inode = (yield* Effect.promise(() => stat(cacheFile()))).ino
      const state = yield* Ref.make({ ...initialState, body: text })
      // Built with fetching on, so the layer forks its startup refresh.
      Flag.VECTOR_DISABLE_MODELS_FETCH = false
      const result = yield* Effect.gen(function* () {
        const context = yield* Layer.build(buildLayer(state))
        return yield* Effect.gen(function* () {
          const svc = yield* ModelCatalog.Service
          yield* Effect.sleep("200 millis")
          const beforeLoad = (yield* Ref.get(state)).calls.length
          const first = yield* svc.get()
          const renewed = yield* Effect.promise(() => stat(cacheFile())).pipe(
            Effect.repeat({
              schedule: Schedule.spaced("20 millis"),
              until: (info) => Date.now() - info.mtimeMs < 60_000,
            }),
            Effect.timeout("5 seconds"),
          )
          return { beforeLoad, first, second: yield* svc.get(), renewed }
        }).pipe(Effect.provide(context))
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            Flag.VECTOR_DISABLE_MODELS_FETCH = true
          }),
        ),
      )
      expect(result.beforeLoad).toBe(0)
      expect((yield* Ref.get(state)).calls.length).toBe(1)
      expect(result.second).toBe(result.first)
      expect(result.renewed.ino).toBe(inode)
    }),
  )

  it.live("a refresh reloads when the cache file changed after the catalog was read", () =>
    Effect.gen(function* () {
      Flag.VECTOR_MODELS_URL = mirror
      yield* writeCache(fixture, Date.now() - 10 * 60 * 1000)
      // The mirror serves the text this process read, but another process has since replaced the file.
      const state = yield* Ref.make({ ...initialState, body: JSON.stringify(fixture) })
      const result = yield* provided(
        state,
        Effect.gen(function* () {
          const svc = yield* ModelCatalog.Service
          const before = yield* svc.get()
          yield* writeCache(fixture2, Date.now() - 10 * 60 * 1000)
          yield* svc.refresh(false)
          const after = yield* svc.get()
          return { before, after }
        }),
        true,
      )
      expect(result.before).toEqual(fixture)
      expect(result.after).toEqual(fixture)
      expect(result.after).not.toBe(result.before)
      expect(JSON.parse(yield* Effect.promise(() => readFile(cacheFile(), "utf8")))).toEqual(fixture)
    }),
  )

  it.live("refresh swallows HTTP errors and leaves cache intact", () =>
    Effect.gen(function* () {
      Flag.VECTOR_MODELS_URL = mirror
      yield* writeCache(fixture)
      const state = yield* Ref.make({ ...initialState, status: 500, body: "boom" })
      const result = yield* provided(
        state,
        Effect.gen(function* () {
          const svc = yield* ModelCatalog.Service
          yield* svc.refresh(true)
          return yield* svc.get()
        }),
        true,
      )
      expect(result).toEqual(fixture)
      // Transient HTTP failures are retried before preserving the current cache.
      const final = yield* Ref.get(state)
      expect(final.calls.length).toBeGreaterThanOrEqual(1)
    }),
  )

  it.live("without an override forced refresh fetches the default Vector mirror", () =>
    Effect.gen(function* () {
      const state = yield* Ref.make(initialState)
      const result = yield* provided(
        state,
        Effect.gen(function* () {
          const service = yield* ModelCatalog.Service
          yield* service.refresh(true)
          return yield* service.get()
        }),
        true,
      )
      expect(result).toEqual(fixture)
      expect((yield* Ref.get(state)).calls).toEqual([
        { url: `${mirror}/api.json`, userAgent: expect.stringContaining("vector/") },
      ])
    }),
  )

  it.live("a configured mirror does not read the bundled cache or another mirror's cache", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => Bun.write(path.join(directory, "models-bundled.json"), JSON.stringify(fixture)))
      Flag.VECTOR_MODELS_URL = "https://42qryducihx01gl0.public.blob.vercel-storage.com/releases/vector-v1.2.3"
      yield* writeCache(fixture2)
      Flag.VECTOR_MODELS_URL = mirror
      const state = yield* Ref.make(initialState)
      const result = yield* provided(
        state,
        ModelCatalog.Service.use((service) => service.get()),
      )
      expect(result).toEqual({})
      expect((yield* Ref.get(state)).calls).toEqual([])
    }),
  )

  it.live("an explicit local snapshot takes precedence over the cache", () =>
    Effect.gen(function* () {
      yield* writeCache(fixture)
      Flag.VECTOR_MODELS_PATH = path.join(directory, "explicit.json")
      yield* Effect.promise(() => Bun.write(Flag.VECTOR_MODELS_PATH!, JSON.stringify(fixture2)))
      const state = yield* Ref.make(initialState)
      const result = yield* provided(
        state,
        ModelCatalog.Service.use((service) => Effect.andThen(service.refresh(true), service.get())),
        true,
      )
      expect(result).toEqual(fixture2)
      expect((yield* Ref.get(state)).calls).toEqual([])
    }),
  )

  it.live("the catalog file a company's policy names is read in place of the cache and the mirror", () =>
    Effect.gen(function* () {
      yield* writeCache(fixture)
      const file = path.join(directory, "company-models.json")
      yield* Effect.promise(() => Bun.write(file, JSON.stringify(fixture2)))
      // It wins over VECTOR_MODELS_PATH too: the company's policy says which catalog Vector uses.
      Flag.VECTOR_MODELS_PATH = path.join(directory, "explicit.json")
      yield* Effect.promise(() => Bun.write(Flag.VECTOR_MODELS_PATH!, JSON.stringify(fixture)))
      ModelCatalog.useManagedCatalog(file)
      const state = yield* Ref.make(initialState)
      const result = yield* provided(
        state,
        ModelCatalog.Service.use((service) => Effect.andThen(service.refresh(true), service.get())),
        true,
      ).pipe(Effect.ensuring(Effect.sync(() => ModelCatalog.useManagedCatalog(undefined))))
      expect(result).toEqual(fixture2)
      expect((yield* Ref.get(state)).calls).toEqual([])
      expect(ModelCatalog.managedCatalog()).toBeUndefined()
    }),
  )

  it.live("a catalog file the company's policy names that cannot be read fetches nothing in its place", () =>
    Effect.gen(function* () {
      ModelCatalog.useManagedCatalog(path.join(directory, "missing.json"))
      const state = yield* Ref.make(initialState)
      const result = yield* provided(
        state,
        ModelCatalog.Service.use((service) => Effect.andThen(service.refresh(true), service.get())),
        true,
      ).pipe(Effect.ensuring(Effect.sync(() => ModelCatalog.useManagedCatalog(undefined))))
      // No bundled snapshot is injected here, so nothing is left to load.
      expect(result).toEqual({})
      expect((yield* Ref.get(state)).calls).toEqual([])
    }),
  )

  it.live("says which catalog files it can load, as the first load reads them", () =>
    Effect.gen(function* () {
      const file = path.join(directory, "readable-models.json")
      yield* Effect.promise(() => Bun.write(file, JSON.stringify(fixture)))
      expect(ModelCatalog.readable(file)).toBe(true)
      // Not JSON, JSON that is not a catalog, a provider filed under another id, no file and a folder: each one the
      // load falls back from.
      for (const text of ["not json", "[1]", JSON.stringify({ other: fixture.lmstudio })]) {
        yield* Effect.promise(() => Bun.write(file, text))
        expect(ModelCatalog.readable(file)).toBe(false)
      }
      yield* Effect.promise(() => rm(file))
      expect(ModelCatalog.readable(file)).toBe(false)
      yield* Effect.promise(() => mkdir(file))
      expect(ModelCatalog.readable(file)).toBe(false)
      yield* Effect.promise(() => rm(file, { recursive: true }))
      // A file fixed in place is read again.
      yield* Effect.promise(() => Bun.write(file, "{}"))
      expect(ModelCatalog.readable(file)).toBe(true)
    }),
  )

  it.live("cached snapshots exclude unsupported provider IDs", () =>
    Effect.gen(function* () {
      yield* writeCache({ ...fixture, "unsupported-fixture": { ...fixture.lmstudio, id: "unsupported-fixture" } })
      const state = yield* Ref.make(initialState)
      const result = yield* provided(
        state,
        ModelCatalog.Service.use((service) => service.get()),
      )
      expect(result).toEqual(fixture)
      expect((yield* Ref.get(state)).calls).toEqual([])
    }),
  )
})

it.live("an explicit enterprise mirror works and emits an operator-source warning", () =>
  Effect.gen(function* () {
    Flag.VECTOR_MODELS_URL = "http://catalog.enterprise.test:8123/reviewed"
    const messages: unknown[] = []
    const state = yield* Ref.make(initialState)
    const result = yield* provided(
      state,
      ModelCatalog.Service.use((service) => service.get()),
      true,
    ).pipe(Effect.provide(Logger.layer([Logger.make((options) => messages.push(options.message))])))
    expect(result).toEqual(fixture)
    expect((yield* Ref.get(state)).calls.map((call) => call.url)).toEqual([
      "http://catalog.enterprise.test:8123/reviewed/api.json",
    ])
    expect(JSON.stringify(messages)).toContain("operator-supplied model catalog mirror")
    expect(JSON.stringify(messages)).toContain('"encrypted":false')
  }),
)

for (const body of [
  "{",
  JSON.stringify({ lmstudio: { ...fixture.lmstudio, name: 42 } }),
  JSON.stringify({ lmstudio: { ...fixture.lmstudio, id: "different" } }),
  JSON.stringify({ lmstudio: { ...fixture.lmstudio, npm: "unreviewed-catalog-sdk" } }),
  JSON.stringify({}),
]) {
  it.live(`invalid mirror data preserves the last valid cache: ${body.slice(0, 100)}`, () =>
    Effect.gen(function* () {
      Flag.VECTOR_MODELS_URL = mirror
      yield* writeCache(fixture)
      const state = yield* Ref.make({ ...initialState, body })
      const result = yield* provided(
        state,
        Effect.gen(function* () {
          const service = yield* ModelCatalog.Service
          const before = yield* service.get()
          yield* service.refresh(true)
          return { before, after: yield* service.get() }
        }),
        true,
      )
      expect(result.before).toEqual(fixture)
      expect(result.after).toEqual(fixture)
      expect(yield* Effect.promise(() => readFile(cacheFile(), "utf8"))).toBe(JSON.stringify(fixture))
      expect((yield* Ref.get(state)).calls).toHaveLength(1)
    }),
  )
}

it.live("a mirror entry needing an unbundled SDK is skipped once while the rest of the catalog refreshes", () =>
  Effect.gen(function* () {
    Flag.VECTOR_MODELS_URL = mirror
    yield* writeCache(fixture)
    const messages: unknown[] = []
    const lmstudio = fixture.lmstudio.models["lmstudio-1"]
    const body = JSON.stringify({
      lmstudio: {
        ...fixture.lmstudio,
        name: "Acme Refreshed",
        models: { ...fixture.lmstudio.models, later: { ...lmstudio, id: "later", provider: { npm: "later-sdk" } } },
      },
      cerebras: { ...fixture2.cerebras, npm: "later-provider-sdk" },
    })
    const state = yield* Ref.make({ ...initialState, body: body })
    const result = yield* provided(
      state,
      Effect.gen(function* () {
        const service = yield* ModelCatalog.Service
        yield* service.refresh(true)
        yield* service.refresh(true)
        return yield* service.get()
      }),
      true,
    ).pipe(Effect.provide(Logger.layer([Logger.make((options) => messages.push(options.message))])))
    expect(result).toEqual({ lmstudio: { ...fixture.lmstudio, name: "Acme Refreshed" } })
    expect((yield* Ref.get(state)).calls).toHaveLength(2)
    const skipped = messages.map((message) => JSON.stringify(message)).filter((text) => text.includes("Skipping"))
    expect(skipped).toHaveLength(2)
    expect(skipped.join()).toContain("lmstudio/later requires the unbundled SDK later-sdk")
    expect(skipped.join()).toContain("cerebras requires the unbundled SDK later-provider-sdk")
  }),
)

it.live("the shared cache keeps the entries this build skips so a newer build still sees them", () =>
  Effect.gen(function* () {
    Flag.VECTOR_MODELS_URL = mirror
    const later = { ...fixture2.cerebras, npm: "later-provider-sdk" }
    yield* writeCache({ ...fixture, cerebras: later })
    const body = JSON.stringify({ lmstudio: { ...fixture.lmstudio, name: "Acme Refreshed" }, cerebras: later })
    const state = yield* Ref.make({ ...initialState, body: body })
    const result = yield* provided(
      state,
      Effect.gen(function* () {
        const service = yield* ModelCatalog.Service
        expect(yield* service.get()).toEqual(fixture)
        yield* service.refresh(true)
        return yield* service.get()
      }),
      true,
    )
    expect(result).toEqual({ lmstudio: { ...fixture.lmstudio, name: "Acme Refreshed" } })
    expect((yield* Ref.get(state)).calls).toHaveLength(1)
    expect(yield* Effect.promise(() => readFile(cacheFile(), "utf8"))).toBe(body)
  }),
)

it.live("a cache file that cannot be saved still returns the fetched catalog", () =>
  Effect.gen(function* () {
    Flag.VECTOR_MODELS_URL = mirror
    // A non-empty directory at the cache path makes the final rename fail.
    yield* Effect.promise(() => mkdir(path.join(cacheFile(), "occupied"), { recursive: true }))
    const messages: string[] = []
    const state = yield* Ref.make({ ...initialState, body: JSON.stringify(fixture2) })
    const result = yield* provided(
      state,
      ModelCatalog.Service.use((service) => service.get()),
      true,
    ).pipe(Effect.provide(Logger.layer([Logger.make((options) => messages.push(JSON.stringify(options.message)))])))
    expect(result).toEqual(fixture2)
    expect(messages.join()).toContain("Could not save the Vector model catalog cache")
    expect(messages.join()).not.toContain("model catalog is unavailable")
  }),
)

it.live("a missing default mirror degrades to an empty catalog with one warning", () =>
  Effect.gen(function* () {
    const messages: Array<{ level: string; message: string }> = []
    const state = yield* Ref.make({ ...initialState, status: 404, body: "Not Found" })
    const result = yield* provided(
      state,
      Effect.gen(function* () {
        const service = yield* ModelCatalog.Service
        const first = yield* service.get()
        yield* service.refresh(true)
        yield* service.refresh(true)
        return first
      }),
      true,
    ).pipe(
      Effect.provide(
        Logger.layer([
          Logger.make((options) =>
            messages.push({ level: options.logLevel, message: JSON.stringify(options.message) }),
          ),
        ]),
      ),
      Effect.provide(Layer.succeed(References.MinimumLogLevel, "Debug")),
    )
    expect(result).toEqual({})
    expect((yield* Ref.get(state)).calls.map((call) => call.url)).toContain(`${mirror}/api.json`)
    const unavailable = messages.filter((entry) => entry.message.includes("model catalog is"))
    expect(unavailable.filter((entry) => entry.level === "Warn")).toHaveLength(1)
    expect(unavailable.filter((entry) => entry.level === "Error")).toEqual([])
    expect(unavailable.length).toBeGreaterThan(1)
  }),
)

it.live("unbundled SDK names in a disk snapshot never enter the runtime catalog", () =>
  Effect.gen(function* () {
    yield* writeCache({ lmstudio: { ...fixture.lmstudio, npm: "unreviewed-catalog-sdk" } })
    const state = yield* Ref.make(initialState)
    const result = yield* provided(
      state,
      ModelCatalog.Service.use((service) => service.get()),
    )
    expect(result).toEqual({})
    expect((yield* Ref.get(state)).calls).toEqual([])
  }),
)

it.live("a rejected mirror path makes no HTTP requests", () =>
  Effect.gen(function* () {
    Flag.VECTOR_MODELS_URL = "https://operator.example.test/catalog?credential=not-allowed"
    const state = yield* Ref.make(initialState)
    yield* provided(
      state,
      Effect.gen(function* () {
        const service = yield* ModelCatalog.Service
        yield* service.refresh(true)
        expect(yield* service.get()).toEqual({})
      }),
      true,
    )
    expect((yield* Ref.get(state)).calls).toEqual([])
  }),
)

it.live("the real HTTP client refuses mirror redirects before following their target", () =>
  Effect.gen(function* () {
    Flag.VECTOR_MODELS_URL = mirror
    yield* writeCache(fixture)
    const paths: string[] = []
    const server = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch(request) {
            const url = new URL(request.url)
            paths.push(url.pathname)
            if (url.pathname === "/redirect-target") return new Response(JSON.stringify(fixture2))
            return new Response(null, { status: 302, headers: { location: new URL("/redirect-target", url).href } })
          },
        }),
      ),
      (server) => Effect.promise(() => server.stop(true)),
    )
    const localHttp = Layer.effect(
      HttpClient.HttpClient,
      Effect.gen(function* () {
        const client = yield* HttpClient.HttpClient
        return HttpClient.mapRequest(client, (request) =>
          HttpClientRequest.setUrl(request, new URL(new URL(request.url).pathname, server.url)),
        )
      }),
    ).pipe(Layer.provide(FetchHttpClient.layer))
    const context = yield* Layer.build(
      Layer.fresh(AppNodeBuilder.build(ModelCatalog.node, [[LayerNodePlatform.httpClient, localHttp]])),
    )
    yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        Flag.VECTOR_DISABLE_MODELS_FETCH = false
      }),
      () =>
        Effect.gen(function* () {
          const service = yield* ModelCatalog.Service
          yield* service.refresh(true)
          expect(yield* service.get()).toEqual(fixture)
        }).pipe(Effect.provide(context)),
      () =>
        Effect.sync(() => {
          Flag.VECTOR_DISABLE_MODELS_FETCH = true
        }),
    )
    expect(paths.length).toBeGreaterThan(0)
    expect(paths).not.toContain("/redirect-target")
    expect(yield* Effect.promise(() => readFile(cacheFile(), "utf8"))).toBe(JSON.stringify(fixture))
  }),
)
