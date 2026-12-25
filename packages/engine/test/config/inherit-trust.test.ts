import { expect } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { $ } from "bun"
import { Effect, Layer } from "effect"
import { HttpClient } from "effect/unstable/http"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { httpClient } from "@vectordevai/core/effect/app-node-platform"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Global } from "@vectordevai/core/global"
import { Npm } from "@vectordevai/core/npm"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { WorkspaceTrust } from "@vectordevai/core/workspace-trust/workspace-trust"
import { Config } from "@/config/config"
import { ConfigPaths } from "@/config/paths"
import { InstanceRef } from "@/effect/instance-ref"
import { InstanceStore } from "@/project/instance-store"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { Auth } from "@/auth"
import { Env } from "@/env"
import { AuthTest } from "../fake/auth"
import { NpmTest } from "../fake/npm"
import { TestInstance, tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const configLayer = (experimentalConnect: boolean) =>
  LayerNode.compile(LayerNode.group([Config.node, FSUtil.node, Env.node, CrossSpawnSpawner.node]), [
    [RuntimeFlags.node, RuntimeFlags.layer({ experimentalConnect })],
    [Auth.node, AuthTest.empty],
    [Npm.node, NpmTest.noop],
    [
      httpClient,
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) => Effect.die(`unexpected http request: ${request.url}`)),
      ),
    ],
  ])
const it = testEffect(configLayer(true))
const off = testEffect(configLayer(false))

const withEnv = <A, E, R>(name: string, value: string, self: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const previous = process.env[name]
      process.env[name] = value
      return previous
    }),
    () => self,
    (previous) =>
      Effect.sync(() => {
        if (previous === undefined) delete process.env[name]
        else process.env[name] = previous
      }),
  )

const providerConfig = { model: "fixture/model", provider: { fixture: { models: { model: { name: "Fixture" } } } } }
const linkType = process.platform === "win32" ? "junction" : "dir"

off.instance(
  "Connect off preserves already trusted ordinary settings and consistent directory aliases",
  () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const config = yield* Config.Service
      const parent = yield* InstanceRef
      if (!parent) throw new Error("Missing parent instance")
      expect((yield* config.trust()).trusted).toBe(true)
      expect((yield* config.get()).provider?.fixture?.models?.model).toEqual({ name: "Fixture" })
      const outside = yield* tmpdirScoped()
      const alias = path.join(outside, "project")
      yield* Effect.promise(() => fs.symlink(test.directory, alias, linkType))
      const context = { ...parent, directory: alias, worktree: alias }
      expect((yield* config.trust().pipe(Effect.provideService(InstanceRef, context))).trusted).toBe(true)
      expect(
        (yield* config.get().pipe(Effect.provideService(InstanceRef, context))).provider?.fixture?.models?.model,
      ).toEqual({ name: "Fixture" })
    }),
  { git: true, trusted: true, config: providerConfig },
)

it.instance("an unavailable canonical scope refuses project trust without crashing the actual Config service", () =>
  Effect.gen(function* () {
    const config = yield* Config.Service
    const parent = yield* InstanceRef
    if (!parent) throw new Error("Missing parent instance")
    const target = yield* tmpdirScoped()
    const outside = yield* tmpdirScoped()
    const file = path.join(target, "vector.json")
    yield* Effect.promise(() => fs.writeFile(file, JSON.stringify(providerConfig)))
    const context = { ...parent, directory: target, worktree: outside }
    expect((yield* config.trust().pipe(Effect.provideService(InstanceRef, context))).trusted).toBe(false)
    expect((yield* config.get().pipe(Effect.provideService(InstanceRef, context))).provider?.fixture).toBeUndefined()
    expect(yield* config.trustedPath(file).pipe(Effect.provideService(InstanceRef, context))).toBeUndefined()
  }),
)

it.instance(
  "mixed real-directory and aliased-worktree spellings load only the exact inherited project bytes",
  () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const config = yield* Config.Service
      const store = yield* InstanceStore.Service
      const parent = yield* InstanceRef
      if (!parent) throw new Error("Missing parent instance")
      const target = yield* tmpdirScoped()
      const outside = yield* tmpdirScoped()
      const alias = path.join(outside, "checkout")
      expect((yield* config.trust()).trusted).toBe(true)
      yield* Effect.promise(async () => {
        await fs.cp(test.directory, target, { recursive: true })
        await fs.symlink(target, alias, linkType)
      })
      expect(yield* config.inheritTrust(alias)).toBe(true)
      const child = yield* store.load({ directory: target, worktree: alias, project: parent.project })
      yield* Effect.addFinalizer(() => store.dispose(child))
      expect(child.directory).toBe(target)
      expect(child.worktree).toBe(alias)
      expect((yield* config.trust().pipe(Effect.provideService(InstanceRef, child))).trusted).toBe(true)
      expect(
        (yield* config.get().pipe(Effect.provideService(InstanceRef, child))).provider?.fixture?.models?.model,
      ).toEqual({
        name: "Fixture",
      })
      const [approved, inherited] = yield* Effect.promise(() =>
        Promise.all([
          WorkspaceTrust.snapshot(test.directory, [path.join(test.directory, "vector.json")]),
          WorkspaceTrust.snapshot(target, [path.join(target, "vector.json")]),
        ]),
      )
      expect(WorkspaceTrust.contentKey(inherited)).toBe(WorkspaceTrust.contentKey(approved))
      expect((yield* Effect.promise(() => WorkspaceTrust.status(Global.Path.state, inherited))).trusted).toBe(true)
    }),
  { git: true, trusted: true, config: providerConfig },
)

it.instance(
  "changed child bytes cannot inherit approval through a worktree alias",
  () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const config = yield* Config.Service
      const store = yield* InstanceStore.Service
      const parent = yield* InstanceRef
      if (!parent) throw new Error("Missing parent instance")
      const target = yield* tmpdirScoped()
      const outside = yield* tmpdirScoped()
      const alias = path.join(outside, "checkout")
      expect((yield* config.trust()).trusted).toBe(true)
      const original = yield* Effect.promise(() => fs.readFile(path.join(test.directory, "vector.json"), "utf8"))
      yield* Effect.promise(async () => {
        await fs.cp(test.directory, target, { recursive: true })
        await fs.appendFile(path.join(target, "vector.json"), "\n ")
        await fs.symlink(target, alias, linkType)
      })
      expect(yield* config.inheritTrust(alias)).toBe(false)
      const child = yield* store.load({ directory: target, worktree: alias, project: parent.project })
      yield* Effect.addFinalizer(() => store.dispose(child))
      expect((yield* config.trust().pipe(Effect.provideService(InstanceRef, child))).trusted).toBe(false)
      expect((yield* config.get().pipe(Effect.provideService(InstanceRef, child))).provider?.fixture).toBeUndefined()
      expect(yield* Effect.promise(() => fs.readFile(path.join(test.directory, "vector.json"), "utf8"))).toBe(original)
    }),
  { git: true, trusted: true, config: providerConfig },
)

it.instance(
  "retargeting a worktree alias cannot move an inherited approval to a different checkout with identical bytes",
  () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const config = yield* Config.Service
      const store = yield* InstanceStore.Service
      const parent = yield* InstanceRef
      if (!parent) throw new Error("Missing parent instance")
      const target = yield* tmpdirScoped()
      const other = yield* tmpdirScoped()
      const outside = yield* tmpdirScoped()
      const alias = path.join(outside, "checkout")
      expect((yield* config.trust()).trusted).toBe(true)
      yield* Effect.promise(async () => {
        await fs.cp(test.directory, target, { recursive: true })
        await fs.cp(test.directory, other, { recursive: true })
        await fs.symlink(target, alias, linkType)
      })
      expect(yield* config.inheritTrust(alias)).toBe(true)
      yield* Effect.promise(async () => {
        await fs.unlink(alias)
        await fs.symlink(other, alias, linkType)
      })
      yield* Effect.promise(async () =>
        expect(ConfigPaths.canonicalScope({ directory: target, worktree: alias })).rejects.toThrow("outside"),
      )
      const child = yield* store.load({ directory: other, worktree: alias, project: parent.project })
      yield* Effect.addFinalizer(() => store.dispose(child))
      expect((yield* config.trust().pipe(Effect.provideService(InstanceRef, child))).trusted).toBe(false)
      expect((yield* config.get().pipe(Effect.provideService(InstanceRef, child))).provider?.fixture).toBeUndefined()
    }),
  { git: true, trusted: true, config: providerConfig },
)

it.live("canonical config scopes reject missing paths and files instead of assuming lexical directory authority", () =>
  Effect.gen(function* () {
    const directory = yield* tmpdirScoped()
    const file = path.join(directory, "not-a-directory")
    yield* Effect.promise(() => fs.writeFile(file, "fixture"))
    yield* Effect.promise(async () =>
      expect(
        ConfigPaths.canonicalScope({ directory: path.join(directory, "missing"), worktree: directory }),
      ).rejects.toThrow(),
    )
    yield* Effect.promise(async () =>
      expect(ConfigPaths.canonicalScope({ directory: file, worktree: directory })).rejects.toThrow("directory"),
    )
  }),
)

it.instance(
  "inherits captured project TUI input omitted from loaded prompt files and refuses a changed child input",
  () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const config = yield* Config.Service
      const child = yield* tmpdirScoped()
      const input = path.join(test.directory, "ui", "custom-tui.json")
      yield* Effect.promise(async () => {
        await fs.mkdir(path.dirname(input))
        await fs.writeFile(input, JSON.stringify({ theme: "dark" }))
        await WorkspaceTrust.approve(Global.Path.state, await WorkspaceTrust.snapshot(test.directory, [input]))
      })
      yield* withEnv(
        "VECTOR_TUI_CONFIG",
        input,
        Effect.gen(function* () {
          expect((yield* config.trust()).trusted).toBe(true)
          expect((yield* config.loaded()).files).not.toContain(input)
          yield* Effect.promise(() => fs.cp(test.directory, child, { recursive: true }))
          expect(yield* config.inheritTrust(child)).toBe(true)
          const copiedInput = path.join(child, "ui", "custom-tui.json")
          const approved = yield* Effect.promise(() => WorkspaceTrust.snapshot(child, [copiedInput]))
          expect((yield* Effect.promise(() => WorkspaceTrust.status(Global.Path.state, approved))).trusted).toBe(true)

          yield* Effect.promise(() => fs.writeFile(copiedInput, JSON.stringify({ theme: "light" })))
          expect(yield* config.inheritTrust(child)).toBe(false)
          const changed = yield* Effect.promise(() => WorkspaceTrust.snapshot(child, [copiedInput]))
          expect((yield* Effect.promise(() => WorkspaceTrust.status(Global.Path.state, changed))).trusted).toBe(false)
        }),
      )
    }),
  { git: true, config: { model: "fixture/model" } },
)

it.instance(
  "opening an agent's copy of a repository changes no file in it, and it takes the approval over",
  () =>
    Effect.gen(function* () {
      const config = yield* Config.Service
      const store = yield* InstanceStore.Service
      const parent = yield* InstanceRef
      if (!parent) throw new Error("Missing parent instance")
      const outside = yield* tmpdirScoped()
      const written = '{ "username": "from-repository" }\n'
      const open = Effect.fnUntraced(function* (directory: string) {
        yield* Effect.promise(async () => {
          await fs.mkdir(directory, { recursive: true })
          await fs.writeFile(path.join(directory, "vector.json"), written)
        })
        const context = yield* store.load({ directory, worktree: directory, project: parent.project })
        yield* Effect.addFinalizer(() => store.dispose(context))
        return context
      })
      const text = (directory: string) => Effect.promise(() => Bun.file(path.join(directory, "vector.json")).text())
      const trusted = (context: typeof parent) =>
        config.trust().pipe(
          Effect.map((status) => status.trusted),
          Effect.provideService(InstanceRef, context),
        )

      const copy = yield* open(path.join(outside, "parallel-workspace-runs", "one", "workspace"))
      expect(yield* trusted(copy)).toBe(false)
      expect(yield* text(copy.directory)).toBe(written)

      const repository = yield* open(path.join(outside, "repository"))
      expect(yield* trusted(repository)).toBe(false)
      expect(yield* text(repository.directory)).toContain('"$schema"')
      yield* Effect.promise(async () => {
        const file = path.join(repository.directory, "vector.json")
        await fs.writeFile(file, written)
        await WorkspaceTrust.approve(Global.Path.state, await WorkspaceTrust.snapshot(repository.directory, [file]))
      })
      yield* store.reload({ directory: repository.directory, worktree: repository.directory, project: parent.project })
      expect(yield* trusted(repository)).toBe(true)
      expect(yield* text(repository.directory)).toBe(written)
      expect(yield* config.inheritTrust(copy.directory).pipe(Effect.provideService(InstanceRef, repository))).toBe(true)
      expect(yield* trusted(copy)).toBe(true)
      expect(yield* text(copy.directory)).toBe(written)
    }),
  { git: true },
)

it.instance(
  "refuses an untrusted source even when the child has equal settings",
  () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const config = yield* Config.Service
      const child = yield* tmpdirScoped()
      yield* config.get()
      yield* Effect.promise(() => fs.cp(test.directory, child, { recursive: true }))
      expect(yield* config.inheritTrust(child)).toBe(false)
    }),
  { git: true, config: { model: "fixture/model" } },
)

it.instance(
  "rechecks parent approval after the Config state has already loaded",
  () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const config = yield* Config.Service
      const child = yield* tmpdirScoped()
      expect((yield* config.trust()).trusted).toBe(true)
      yield* Effect.promise(() => fs.cp(test.directory, child, { recursive: true }))
      yield* Effect.promise(() => WorkspaceTrust.forget(Global.Path.state, test.directory))
      expect(yield* config.inheritTrust(child)).toBe(false)
    }),
  { git: true, trusted: true, config: { model: "fixture/model" } },
)

it.instance(
  "pure mode cannot inherit a previously stored parent approval",
  () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const config = yield* Config.Service
      const child = yield* tmpdirScoped()
      yield* Effect.promise(() => fs.cp(test.directory, child, { recursive: true }))
      yield* withEnv(
        "VECTOR_PURE",
        "true",
        Effect.gen(function* () {
          yield* config.get()
          expect(yield* config.inheritTrust(child)).toBe(false)
        }),
      )
    }),
  { git: true, trusted: true, config: { model: "fixture/model" } },
)

it.instance(
  "pure mode also refuses inheritance after trusted Config state was cached",
  () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const config = yield* Config.Service
      const child = yield* tmpdirScoped()
      expect((yield* config.trust()).trusted).toBe(true)
      yield* Effect.promise(() => fs.cp(test.directory, child, { recursive: true }))
      expect(yield* withEnv("VECTOR_PURE", "true", config.inheritTrust(child))).toBe(false)
    }),
  { git: true, trusted: true, config: { model: "fixture/model" } },
)

it.instance(
  "child capture failures return false without approving incomplete inputs",
  () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const config = yield* Config.Service
      const child = yield* tmpdirScoped()
      expect((yield* config.trust()).trusted).toBe(true)
      yield* Effect.promise(() => fs.cp(test.directory, child, { recursive: true }))
      // The trust capture budget refuses this file before any executable project config can load.
      yield* Effect.promise(() => fs.writeFile(path.join(child, "tui.json"), Buffer.alloc(8 * 1024 * 1024 + 1)))
      expect(yield* config.inheritTrust(child)).toBe(false)
    }),
  { git: true, trusted: true, config: { model: "fixture/model" } },
)

// A repository as Vector leaves it: its own .vector/.gitignore keeps some of the approved files out of git, so the
// worktree git makes for an agent lacks them.
const repository = Effect.gen(function* () {
  const directory = yield* tmpdirScoped()
  const parent = yield* InstanceRef
  if (!parent) return yield* Effect.die(new Error("Missing parent instance"))
  const store = yield* InstanceStore.Service
  const own = path.join(directory, ".vector")
  const copy = path.join(yield* tmpdirScoped(), "workspace")
  yield* Effect.promise(async () => {
    await fs.mkdir(path.join(own, "tool"), { recursive: true })
    await fs.writeFile(path.join(directory, "vector.json"), JSON.stringify({ permission: { edit: "ask" } }))
    await fs.writeFile(path.join(own, "tool", "helper.txt"), "tracked")
    await $`git init -q && git add . && git -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false commit -qm base`
      .cwd(directory)
      .quiet()
    await fs.writeFile(
      path.join(own, ".gitignore"),
      ["node_modules", "package.json", ".gitignore", "vector.local.json", "run.sh"].join("\n"),
    )
    await fs.writeFile(path.join(own, "vector.local.json"), JSON.stringify({ permission: { bash: "deny" } }))
    await fs.writeFile(path.join(own, "package.json"), "{}")
    await fs.writeFile(path.join(own, "run.sh"), "true", { mode: 0o755 })
  })
  const approve = Effect.gen(function* () {
    yield* Effect.promise(async () =>
      WorkspaceTrust.approve(
        Global.Path.state,
        await WorkspaceTrust.snapshot(directory, [path.join(directory, "vector.json"), own]),
      ),
    )
    const context = yield* store.load({ directory, worktree: directory, project: parent.project })
    yield* Effect.addFinalizer(() => store.dispose(context))
    expect((yield* Config.use.trust().pipe(Effect.provideService(InstanceRef, context))).trusted).toBe(true)
    yield* Effect.promise(() => $`git worktree add -q --detach ${copy} HEAD`.cwd(directory).quiet())
    return context
  })
  return {
    directory,
    copy,
    approve,
    own: path.join(copy, ".vector"),
    changes: Effect.promise(() => $`git status --porcelain --untracked-files=all`.cwd(copy).text()),
  }
})

it.instance("an agent's worktree gets the approved files git keeps out of it, and shows no change", () =>
  Effect.gen(function* () {
    const source = yield* repository
    const context = yield* source.approve
    // What is approved goes along, not what stands there by now.
    yield* Effect.promise(() => fs.writeFile(path.join(source.directory, ".vector", "package.json"), '{"later":true}'))
    expect(yield* Config.use.inheritTrust(source.copy).pipe(Effect.provideService(InstanceRef, context))).toBe(true)
    expect(yield* source.changes).toBe("")
    const file = (name: string) => path.join(source.own, name)
    yield* Effect.promise(async () => {
      expect(await Bun.file(file("vector.local.json")).json()).toEqual({ permission: { bash: "deny" } })
      expect(await Bun.file(file("package.json")).text()).toBe("{}")
      if (process.platform === "win32") return
      expect((await fs.stat(file("vector.local.json"))).mode & 0o777).toBe(0o600)
      expect((await fs.stat(file("run.sh"))).mode & 0o111).not.toBe(0)
    })
    const store = yield* InstanceStore.Service
    const child = yield* store.load({ directory: source.copy, worktree: source.copy, project: context.project })
    yield* Effect.addFinalizer(() => store.dispose(child))
    expect((yield* Config.use.trust().pipe(Effect.provideService(InstanceRef, child))).trusted).toBe(true)
    expect((yield* Config.use.get().pipe(Effect.provideService(InstanceRef, child))).permission).toMatchObject({
      edit: "ask",
      bash: "deny",
    })
  }),
)

it.instance("nothing is written into a worktree whose other settings are not the approved ones", () =>
  Effect.gen(function* () {
    const source = yield* repository
    const context = yield* source.approve
    const inherits = Config.use.inheritTrust(source.copy).pipe(Effect.provideService(InstanceRef, context))
    const settings = path.join(source.copy, "vector.json")
    const written = yield* Effect.promise(() => Bun.file(settings).text())
    const listed = Effect.promise(() => fs.readdir(source.own))
    yield* Effect.promise(() => fs.writeFile(settings, "{}"))
    expect(yield* inherits).toBe(false)
    expect(yield* listed).toEqual(["tool"])
    yield* Effect.promise(async () => {
      await fs.writeFile(settings, written)
      await fs.writeFile(path.join(source.own, "package.json"), '{"other":true}')
    })
    expect(yield* inherits).toBe(false)
    expect((yield* listed).toSorted()).toEqual(["package.json", "tool"])
  }),
)

it.instance("a worktree that lacks an approved file git does not ignore takes no approval over", () =>
  Effect.gen(function* () {
    const source = yield* repository
    yield* Effect.promise(() => fs.writeFile(path.join(source.directory, ".vector", "tool", "new.txt"), "untracked"))
    const context = yield* source.approve
    expect(yield* Config.use.inheritTrust(source.copy).pipe(Effect.provideService(InstanceRef, context))).toBe(false)
    expect(yield* Effect.promise(() => fs.readdir(source.own))).toEqual(["tool"])
  }),
)

it.instance("a withdrawn approval writes nothing into a worktree", () =>
  Effect.gen(function* () {
    const source = yield* repository
    const context = yield* source.approve
    yield* Effect.promise(() => WorkspaceTrust.forget(Global.Path.state, source.directory))
    expect(yield* Config.use.inheritTrust(source.copy).pipe(Effect.provideService(InstanceRef, context))).toBe(false)
    expect(yield* Effect.promise(() => fs.readdir(source.own))).toEqual(["tool"])
  }),
)

if (process.platform !== "win32")
  it.instance("a link in the worktree leads no approved file out of it", () =>
    Effect.gen(function* () {
      const source = yield* repository
      const context = yield* source.approve
      const outside = yield* tmpdirScoped()
      yield* Effect.promise(async () => {
        await fs.cp(source.own, outside, { recursive: true })
        await fs.rm(source.own, { recursive: true })
        await fs.symlink(outside, source.own)
      })
      expect(yield* Config.use.inheritTrust(source.copy).pipe(Effect.provideService(InstanceRef, context))).toBe(false)
      expect(yield* Effect.promise(() => fs.readdir(outside))).toEqual(["tool"])
    }),
  )

// Opened in a folder with settings of its own, a repository is approved with those too; its copy is opened at its top.
it.instance("an approval given in a folder of the repository reaches a copy of the whole repository", () =>
  Effect.gen(function* () {
    const parent = yield* InstanceRef
    if (!parent) return yield* Effect.die(new Error("Missing parent instance"))
    const store = yield* InstanceStore.Service
    const directory = yield* tmpdirScoped()
    const opened = path.join(directory, "packages", "app")
    const own = path.join(opened, "vector.json")
    yield* Effect.promise(async () => {
      await fs.mkdir(opened, { recursive: true })
      await fs.writeFile(path.join(directory, "vector.json"), JSON.stringify({ permission: { edit: "ask" } }))
      await fs.writeFile(own, JSON.stringify({ permission: { bash: "deny" } }))
    })
    const copies = yield* Effect.promise(async () => {
      const outside = await fs.realpath(path.dirname(directory))
      const make = async (name: string) => {
        const copy = path.join(outside, `${path.basename(directory)}-${name}`)
        await fs.cp(directory, copy, { recursive: true })
        return copy
      }
      return { same: await make("same"), changed: await make("changed"), top: await make("top") }
    })
    yield* Effect.addFinalizer(() =>
      Effect.promise(() => Promise.all(Object.values(copies).map((copy) => fs.rm(copy, { recursive: true })))),
    )
    yield* Effect.promise(async () => {
      await fs.writeFile(path.join(copies.changed, "packages", "app", "vector.json"), "{}")
      await fs.writeFile(path.join(copies.top, "vector.json"), "{}")
      await WorkspaceTrust.approve(Global.Path.state, await WorkspaceTrust.snapshot(directory, [own]))
    })
    const open = Effect.fnUntraced(function* (folder: string, worktree: string) {
      const context = yield* store.load({ directory: folder, worktree, project: parent.project })
      yield* Effect.addFinalizer(() => store.dispose(context))
      return context
    })
    const trusted = (context: typeof parent) =>
      Config.use.trust().pipe(
        Effect.map((status) => status.trusted),
        Effect.provideService(InstanceRef, context),
      )
    const context = yield* open(opened, directory)
    expect(yield* trusted(context)).toBe(true)
    const inherits = (copy: string) => Config.use.inheritTrust(copy).pipe(Effect.provideService(InstanceRef, context))

    // Every settings file of the approval counts, also one that the copy's top does not read.
    expect(yield* inherits(copies.changed)).toBe(false)
    expect(yield* inherits(copies.top)).toBe(false)
    expect(yield* inherits(copies.same)).toBe(true)
    const copy = yield* open(copies.same, copies.same)
    expect(yield* trusted(copy)).toBe(true)
    expect((yield* Config.use.get().pipe(Effect.provideService(InstanceRef, copy))).permission).toMatchObject({
      edit: "ask",
    })
    expect(yield* trusted(yield* open(copies.changed, copies.changed))).toBe(false)

    yield* Effect.promise(() => WorkspaceTrust.forget(Global.Path.state, directory))
    expect(yield* trusted(copy)).toBe(false)
  }),
)
