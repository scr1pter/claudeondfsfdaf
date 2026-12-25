import { $ } from "bun"
import { afterEach, describe, expect } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { Cause, Deferred, Effect, Exit, Fiber } from "effect"
import { GlobalBus, type GlobalEvent } from "../../src/bus/global"
import { Git } from "../../src/git"
import { InstanceBootstrap } from "../../src/project/bootstrap"
import { InstanceStore } from "../../src/project/instance-store"
import { Worktree } from "../../src/worktree"
import { trust } from "../../../core/test/fixture/git-programs"
import { disposeAllInstances, provideInstance, TestInstance, tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(
  LayerNode.compile(LayerNode.group([Worktree.node, FSUtil.node, Git.node, CrossSpawnSpawner.node]), [
    [InstanceStore.bootstrapNode, InstanceBootstrap.node],
  ]),
)
const wintest = process.platform !== "win32" ? it.instance : it.instance.skip

function normalize(input: string) {
  return input.replace(/\\/g, "/").toLowerCase()
}

const waitReady = Effect.fn("WorktreeTest.waitReady")(function* () {
  const ready = yield* Deferred.make<{ name: string; branch?: string }>()
  const on = (evt: GlobalEvent) => {
    if (evt.payload.type !== Worktree.Event.Ready.type) return
    Deferred.doneUnsafe(ready, Effect.succeed(evt.payload.properties))
  }

  GlobalBus.on("event", on)
  yield* Effect.addFinalizer(() => Effect.sync(() => GlobalBus.off("event", on)))

  return yield* Deferred.await(ready).pipe(
    Effect.timeoutOrElse({
      duration: "10 seconds",
      orElse: () => Effect.fail(new Error("timed out waiting for worktree.ready")),
    }),
  )
})

const removeCreatedWorktree = (directory: string) =>
  Effect.gen(function* () {
    const svc = yield* Worktree.Service
    const ok = yield* svc.remove({ directory })
    if (!ok) return yield* Effect.fail(new Error(`failed to remove worktree ${directory}`))
  })

const withCreatedWorktree = <A, E, R>(
  input: Parameters<Worktree.Interface["create"]>[0],
  use: (created: { info: Worktree.Info; ready: { name: string; branch?: string } }) => Effect.Effect<A, E, R>,
) =>
  Effect.acquireUseRelease(
    Effect.gen(function* () {
      const svc = yield* Worktree.Service
      const ready = yield* waitReady().pipe(Effect.forkScoped)
      const info = yield* svc.create(input)
      const props = yield* Fiber.join(ready)
      return { info, ready: props }
    }),
    use,
    ({ info }) => removeCreatedWorktree(info.directory),
  )

const git = Effect.fn("WorktreeTest.git")(function* (cwd: string, args: string[]) {
  const service = yield* Git.Service
  const result = yield* service.run(args, { cwd })
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString("utf8")}`)
  return result.text()
})

const gitResult = Effect.fn("WorktreeTest.gitResult")(function* (cwd: string, args: string[]) {
  const service = yield* Git.Service
  return yield* service.run(args, { cwd })
})

describe("Worktree", () => {
  afterEach(() => disposeAllInstances())

  describe("makeWorktreeInfo", () => {
    it.instance(
      "returns info with name, branch, and directory",
      () =>
        Effect.gen(function* () {
          const svc = yield* Worktree.Service
          const info = yield* svc.makeWorktreeInfo()

          expect(info.name).toBeDefined()
          expect(typeof info.name).toBe("string")
          expect(info.branch).toBe(`vector/${info.name}`)
          expect(info.directory).toContain(info.name)
        }),
      { git: true },
    )

    it.instance(
      "uses provided name as base",
      () =>
        Effect.gen(function* () {
          const svc = yield* Worktree.Service
          const info = yield* svc.makeWorktreeInfo({ name: "my-feature" })

          expect(info.name).toBe("my-feature")
          expect(info.branch).toBe("vector/my-feature")
        }),
      { git: true },
    )

    it.instance(
      "slugifies the provided name",
      () =>
        Effect.gen(function* () {
          const svc = yield* Worktree.Service
          const info = yield* svc.makeWorktreeInfo({ name: "My Feature Branch!" })

          expect(info.name).toBe("my-feature-branch")
        }),
      { git: true },
    )

    it.instance(
      "omits branch for detached info",
      () =>
        Effect.gen(function* () {
          const test = yield* TestInstance
          const svc = yield* Worktree.Service
          yield* git(test.directory, ["branch", "vector/my-feature"])

          const info = yield* svc.makeWorktreeInfo({ name: "my-feature", detached: true })

          expect(info.name).toBe("my-feature")
          expect(info.branch).toBeUndefined()
        }),
      { git: true },
    )

    it.instance("fails with NotGitError for non-git directories", () =>
      Effect.gen(function* () {
        const svc = yield* Worktree.Service
        const exit = yield* Effect.exit(svc.makeWorktreeInfo())

        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
          const error = Cause.squash(exit.cause)
          expect(error).toBeInstanceOf(Worktree.NotGitError)
          if (error instanceof Worktree.NotGitError) expect(error._tag).toBe("WorktreeNotGitError")
        }
      }),
    )

    wintest(
      "creates detached git worktree when info has no branch",
      () =>
        Effect.gen(function* () {
          const test = yield* TestInstance
          const svc = yield* Worktree.Service
          const info = yield* svc.makeWorktreeInfo({ name: "detached-test", detached: true })
          const ready = yield* waitReady().pipe(Effect.forkScoped)
          yield* svc.createFromInfo(info)

          const list = yield* git(test.directory, ["worktree", "list", "--porcelain"])
          const normalizedList = normalize(list)
          const normalizedDir = normalize(info.directory)
          expect(normalizedList).toContain(normalizedDir)

          const branch = yield* gitResult(info.directory, ["symbolic-ref", "-q", "--short", "HEAD"])
          expect(branch.exitCode).not.toBe(0)

          const props = yield* Fiber.join(ready)
          expect(props.name).toBe(info.name)
          expect(props.branch).toBeUndefined()

          yield* svc.remove({ directory: info.directory })
        }),
      { git: true },
    )
  })

  describe("create + remove lifecycle", () => {
    it.instance(
      "create returns worktree info and remove cleans up",
      () =>
        withCreatedWorktree(undefined, ({ info }) =>
          Effect.gen(function* () {
            expect(info.name).toBeDefined()
            expect(info.branch ?? "").toStartWith("vector/")
            expect(info.directory).toBeDefined()
          }),
        ),
      { git: true },
    )

    it.instance(
      "create returns after setup and fires Event.Ready after bootstrap",
      () =>
        withCreatedWorktree(undefined, ({ info, ready }) =>
          Effect.gen(function* () {
            const svc = yield* Worktree.Service

            expect(info.name).toBeDefined()
            expect(info.branch ?? "").toStartWith("vector/")

            expect(ready.name).toBe(info.name)
            expect(ready.branch).toBe(info.branch)

            const list = yield* svc.list()
            expect(list).toContainEqual(expect.objectContaining({ name: info.name, branch: info.branch }))
          }),
        ),
      { git: true },
    )

    it.instance(
      "lists the active linked worktree but not the project checkout",
      () =>
        withCreatedWorktree(undefined, ({ info }) =>
          Effect.gen(function* () {
            const test = yield* TestInstance
            const svc = yield* Worktree.Service
            const list = yield* svc.list().pipe(provideInstance(info.directory))

            expect(list.map((item) => item.name)).toContain(info.name)
            expect(list.map((item) => item.name)).not.toContain(path.basename(test.directory).toLowerCase())
          }),
        ),
      { git: true },
    )

    it.instance(
      "create with custom name",
      () =>
        withCreatedWorktree({ name: "test-workspace" }, ({ info }) =>
          Effect.gen(function* () {
            expect(info.name).toBe("test-workspace")
            expect(info.branch).toBe("vector/test-workspace")
          }),
        ),
      { git: true },
    )
  })

  describe("createFromInfo", () => {
    wintest(
      "creates git worktree and boots asynchronously",
      () =>
        Effect.gen(function* () {
          const test = yield* TestInstance
          const svc = yield* Worktree.Service
          const info = yield* svc.makeWorktreeInfo({ name: "from-info-test" })
          const ready = yield* waitReady().pipe(Effect.forkScoped)
          yield* svc.createFromInfo(info)

          const list = yield* git(test.directory, ["worktree", "list", "--porcelain"])
          const normalizedList = list.replace(/\\/g, "/")
          const normalizedDir = info.directory.replace(/\\/g, "/")
          expect(normalizedList).toContain(normalizedDir)

          yield* Fiber.join(ready)
          yield* removeCreatedWorktree(info.directory)
        }),
      { git: true },
    )
  })

  describe("list", () => {
    it.instance(
      "uses parent folder name when worktree basename matches the primary worktree",
      () =>
        Effect.gen(function* () {
          const test = yield* TestInstance
          const fs = yield* FSUtil.Service
          const svc = yield* Worktree.Service
          const parent = path.join(path.dirname(test.directory), `${path.basename(test.directory)}-parent`)
          const target = path.join(parent, path.basename(test.directory))
          const branch = `same-basename-list-${Date.now()}`

          yield* fs.ensureDir(parent)
          yield* git(test.directory, ["worktree", "add", "-b", branch, target])

          const list = yield* svc.list()
          const directory = yield* fs.realPath(target).pipe(Effect.catch(() => Effect.succeed(target)))

          expect(list.map((item) => ({ ...item, directory: normalize(item.directory) }))).toContainEqual({
            name: path.basename(parent),
            branch,
            directory: normalize(directory),
          })

          yield* svc.remove({ directory: target })
        }),
      { git: true },
    )
  })

  describe("reset", () => {
    afterEach(() => void Egress.configure(LocalPolicy.OFF))

    // The connection inventory (compliance/egress-inventory.test.ts) takes a file that names Vector Local's policy for one
    // that decides what it connects to. This is that the fetch here is decided.
    wintest(
      "reset() fetches nothing from a server Vector Local refuses",
      () =>
        Effect.gen(function* () {
          const root = (yield* TestInstance).directory
          yield* Effect.promise(async () => {
            await $`git remote add origin https://git.invalid/o/n.git`.cwd(root).quiet()
            await $`git update-ref refs/remotes/origin/main HEAD`.cwd(root).quiet()
            await $`git symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main`.cwd(root).quiet()
          })
          yield* withCreatedWorktree({ name: "fetch" }, ({ info }) =>
            Effect.gen(function* () {
              const svc = yield* Worktree.Service
              Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
              const refused = yield* svc.reset({ directory: info.directory }).pipe(Effect.flip)
              expect(refused.message).toContain("Vector Local")
              expect(refused.message).toContain("git.invalid")
              expect(refused.message).not.toContain("unable to access")
            }),
          )
        }),
      { git: true },
    )

    // The project holds the submodule `lib`, which holds the submodule `deep`, and one worktree has both checked out.
    const withSubmodules = <A, E, R>(
      use: (input: { root: string; lib: string; worktree: string }) => Effect.Effect<A, E, R>,
    ) =>
      Effect.gen(function* () {
        const root = (yield* TestInstance).directory
        const outside = yield* tmpdirScoped()
        const lib = path.join(outside, "lib")
        yield* Effect.promise(async () => {
          const allowed = { ...process.env, GIT_ALLOW_PROTOCOL: "file" }
          for (const name of ["deep", "lib"]) {
            const at = path.join(outside, name)
            await $`git init -q -b main ${at} && git -C ${at} config user.name T && git -C ${at} config user.email t`.quiet()
            await fs.writeFile(path.join(at, "f"), "0000\n")
            await $`git add f && git commit -qm ${name}`.cwd(at).quiet()
          }
          await $`git submodule --quiet add ${path.join(outside, "deep")} deep && git commit -qm deep`
            .cwd(lib)
            .env(allowed)
            .quiet()
          await $`git branch -M main && git submodule --quiet add ${lib} lib && git commit -qm lib`
            .cwd(root)
            .env(allowed)
            .quiet()
        })
        return yield* withCreatedWorktree({ name: "sub" }, ({ info }) =>
          Effect.gen(function* () {
            yield* Effect.promise(() =>
              $`git submodule --quiet update --init --recursive`
                .cwd(info.directory)
                .env({ ...process.env, GIT_ALLOW_PROTOCOL: "file" })
                .quiet(),
            )
            return yield* use({ root, lib, worktree: info.directory })
          }),
        )
      })
    const clean = (worktree: string) =>
      Effect.promise(async () => {
        const status =
          await $`git status --porcelain --ignored --ignore-submodules=none && git submodule foreach --recursive --quiet 'git status --porcelain --ignored && cat f'`
            .cwd(worktree)
            .quiet()
        return status.stdout.toString()
      })

    for (const enabled of [false, true])
      wintest(
        `reset() sets each submodule to its commit and drops its changes, with Vector Local ${enabled ? "on" : "off"}`,
        () =>
          withSubmodules(({ worktree }) =>
            Effect.gen(function* () {
              const nested = path.join(worktree, "lib")
              const commit = yield* git(nested, ["rev-parse", "HEAD"])
              yield* Effect.promise(async () => {
                await $`git -c user.name=T -c user.email=t commit -q --allow-empty -m next`.cwd(nested).quiet()
                for (const at of [worktree, nested, path.join(nested, "deep")])
                  await fs.writeFile(path.join(at, "untracked"), "x\n")
                for (const at of [nested, path.join(nested, "deep")]) await fs.writeFile(path.join(at, "f"), "1111\n")
              })
              if (enabled) Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
              expect(yield* (yield* Worktree.Service).reset({ directory: worktree })).toBe(true)
              Egress.configure(LocalPolicy.OFF)
              expect(yield* clean(worktree)).toBe("0000\n0000\n")
              expect(yield* git(nested, ["rev-parse", "HEAD"])).toBe(commit)
              // Nothing of what a reset without the submodule's settings needs is left in the submodule.
              expect(yield* git(nested, ["rev-parse", "--git-common-dir"])).toBe(
                yield* git(nested, ["rev-parse", "--git-dir"]),
              )
            }),
          ),
        { git: true },
      )

    wintest(
      "reset() under Vector Local runs nothing a submodule's settings name",
      () =>
        withSubmodules(({ root, lib, worktree }) =>
          Effect.gen(function* () {
            const marker = path.join(yield* tmpdirScoped(), "planted-ran")
            const nested = path.join(worktree, "lib")
            const planted = path.join(root, "planted")
            const ran = FSUtil.Service.use((files) => files.existsSafe(marker))
            const pointer = yield* Effect.promise(() => fs.readFile(path.join(nested, ".git"), "utf8"))
            // What a command can leave there: another repository with the same commits, whose filter git would run.
            const plant = (gitFolder: string) =>
              Effect.promise(async () => {
                await $`git config --file ${path.join(gitFolder, "config")} filter.x.smudge ${`touch '${marker}'; cat`}`.quiet()
                await fs.mkdir(path.join(gitFolder, "info"), { recursive: true })
                await fs.writeFile(path.join(gitFolder, "info", "attributes"), "* filter=x\n")
                await fs.writeFile(path.join(nested, "f"), "1111\n")
              })
            yield* Effect.promise(() => $`git clone -q ${lib} ${planted}`.quiet())
            yield* plant(path.join(planted, ".git"))
            yield* Effect.promise(() =>
              fs.writeFile(path.join(nested, ".git"), `gitdir: ${path.join(planted, ".git")}\n`),
            )
            const svc = yield* Worktree.Service
            Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
            const refused = yield* svc.reset({ directory: worktree }).pipe(Effect.flip)
            expect(refused.message).toContain(`${nested} is a repository of its own`)
            expect(yield* ran).toBe(false)

            yield* Effect.promise(() => fs.writeFile(path.join(nested, ".git"), pointer))
            yield* plant(path.resolve(nested, pointer.slice("gitdir: ".length).trim()))
            expect(yield* svc.reset({ directory: worktree })).toBe(true)
            expect(yield* ran).toBe(false)
            yield* Effect.promise(() => trust(root))
            // What this is about: git submodule reads those settings.
            Egress.configure(LocalPolicy.OFF)
            yield* Effect.promise(() => fs.writeFile(path.join(nested, "f"), "1111\n"))
            yield* svc.reset({ directory: worktree })
            expect(yield* ran).toBe(true)
          }),
        ),
      { git: true },
    )

    // As git-crypt sets a repository up: the filter is named by a committed file and defined in this clone alone.
    wintest(
      "reset() under Vector Local leaves a submodule alone whose files need a filter of its own",
      () =>
        withSubmodules(({ root, lib, worktree }) =>
          Effect.gen(function* () {
            const nested = path.join(worktree, "lib")
            const secret = Effect.promise(() => fs.readFile(path.join(nested, "secret"), "utf8"))
            const filter = (scope: string[]) =>
              Effect.promise(async () => {
                await $`git config ${scope} filter.crypt.clean "tr a-z b-za"`.cwd(nested).quiet()
                await $`git config ${scope} filter.crypt.smudge "tr b-za a-z"`.cwd(nested).quiet()
                await $`git config ${scope} filter.crypt.required true`.cwd(nested).quiet()
              })
            yield* Effect.promise(async () => {
              const id = ["-c", "user.name=T", "-c", "user.email=t"]
              const crypt = ["-c", "filter.crypt.clean=tr a-z b-za"]
              await fs.writeFile(path.join(lib, ".gitattributes"), "secret filter=crypt\n")
              await fs.writeFile(path.join(lib, "secret"), "abc\n")
              await $`git ${crypt} add -A && git ${id} ${crypt} commit -qm secret`.cwd(lib).quiet()
              await $`git -c protocol.file.allow=always pull -q`.cwd(path.join(root, "lib")).quiet()
              await $`git add lib && git ${id} commit -qm secret`.cwd(root).quiet()
              await $`git -c protocol.file.allow=always fetch -q`.cwd(nested).quiet()
            })
            yield* Effect.promise(() => trust(root))
            yield* filter([])
            const svc = yield* Worktree.Service
            yield* svc.reset({ directory: worktree })
            expect(yield* secret).toBe("abc\n")

            yield* Effect.promise(() => fs.writeFile(path.join(nested, "secret"), "changed\n"))
            Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
            const refused = yield* svc.reset({ directory: worktree }).pipe(Effect.flip)
            expect(refused.message).toContain(`Vector did not reset the submodule ${nested}.`)
            expect(refused.message).toContain("the filter crypt, which only that submodule's own settings define")
            expect(yield* secret).toBe("changed\n")

            // One the person's own config defines is no command's, so git runs it there as well.
            const config = path.join(yield* tmpdirScoped(), "gitconfig")
            const before = process.env.GIT_CONFIG_GLOBAL
            yield* Effect.acquireRelease(
              Effect.sync(() => void (process.env.GIT_CONFIG_GLOBAL = config)),
              () =>
                Effect.sync(() => {
                  if (before !== undefined) process.env.GIT_CONFIG_GLOBAL = before
                  if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL
                }),
            )
            yield* filter(["--file", config])
            expect(yield* svc.reset({ directory: worktree })).toBe(true)
            expect(yield* secret).toBe("abc\n")
          }),
        ),
      { git: true },
    )

    wintest(
      "reset() under Vector Local leaves a submodule that is not checked out, and says when its commit is missing",
      () =>
        withSubmodules(({ root, worktree }) =>
          Effect.gen(function* () {
            yield* Effect.promise(async () => {
              const nested = path.join(root, "lib")
              await $`git -c user.name=T -c user.email=t commit -q --allow-empty -m next`.cwd(nested).quiet()
              await $`git add lib && git commit -qm next`.cwd(root).quiet()
            })
            const svc = yield* Worktree.Service
            Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
            const refused = yield* svc.reset({ directory: worktree }).pipe(Effect.flip)
            expect(refused.message).toContain(`Vector could not reset the submodule ${path.join(worktree, "lib")}`)
            expect(refused.message).toContain("git submodule update --init --recursive")
            yield* withCreatedWorktree({ name: "empty" }, ({ info }) =>
              Effect.gen(function* () {
                expect(yield* svc.reset({ directory: info.directory })).toBe(true)
                expect(yield* Effect.promise(() => fs.readdir(path.join(info.directory, "lib")))).toEqual([])
              }),
            )
          }),
        ),
      { git: true },
    )
  })

  describe("remove edge cases", () => {
    it.instance(
      "remove non-existent directory succeeds silently",
      () =>
        Effect.gen(function* () {
          const test = yield* TestInstance
          const svc = yield* Worktree.Service
          const ok = yield* svc.remove({ directory: path.join(test.directory, "does-not-exist") })
          expect(ok).toBe(true)
        }),
      { git: true },
    )

    it.instance("fails with NotGitError for non-git directories", () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const svc = yield* Worktree.Service
        const exit = yield* Effect.exit(svc.remove({ directory: path.join(test.directory, "fake") }))

        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
          const error = Cause.squash(exit.cause)
          expect(error).toBeInstanceOf(Worktree.NotGitError)
          if (error instanceof Worktree.NotGitError) expect(error._tag).toBe("WorktreeNotGitError")
        }
      }),
    )
  })
})
