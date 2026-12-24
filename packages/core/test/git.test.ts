import { describe, expect } from "bun:test"
import { $ } from "bun"
import { existsSync } from "fs"
import fs from "fs/promises"
import path from "path"
import { Effect, Layer } from "effect"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Git } from "@vectordevai/core/git"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { AppProcess } from "@vectordevai/core/process"
import { AbsolutePath, RelativePath } from "@vectordevai/core/schema"
import { branch, commit, gitRemote } from "./fixture/git"
import { tmpdir } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const it = testEffect(LayerNode.compile(Git.node))

describe("Git", () => {
  it.live("clones a remote and reads checkout metadata", () =>
    withRemote((fixture) =>
      Effect.gen(function* () {
        const git = yield* Git.Service
        const target = AbsolutePath.make(path.join(fixture.root, "checkout"))
        const repository = yield* git.repo.clone({ remote: fixture.remote, directory: target })

        expect(yield* git.remote.get(repository)).toBe(fixture.remote)
        expect(yield* git.history.head(repository)).toBeString()
        expect(yield* git.history.branch(repository)).toBe("main")
        expect(yield* git.history.defaultRemoteBranch(repository)).toBe("main")
        expect(repository.worktree).toBe(target)
        expect(repository.gitDirectory).toBe(AbsolutePath.make(path.join(target, ".git")))
        expect(repository.commonDirectory).toBe(repository.gitDirectory)
        expect(yield* read(path.join(target, "README.md"))).toBe("one\n")
      }),
    ),
  )

  it.live("fetches, checks out, and resets remote changes", () =>
    withRemote((fixture) =>
      Effect.gen(function* () {
        const git = yield* Git.Service
        const target = AbsolutePath.make(path.join(fixture.root, "checkout"))
        const repository = yield* git.repo.clone({ remote: fixture.remote, directory: target })

        yield* Effect.promise(() => commit(fixture.source, "two\n", "second"))
        yield* git.sync.fetchRemotes(repository)
        yield* git.sync.resetHard(repository, "origin/main")
        expect(yield* read(path.join(target, "README.md"))).toBe("two\n")

        yield* Effect.promise(() => branch(fixture.source, "feature/docs", "feature\n"))
        yield* git.sync.fetchBranch(repository, { branch: "feature/docs" })
        yield* git.sync.checkoutRemoteBranch(repository, { branch: "feature/docs" })
        yield* git.sync.resetHard(repository, "origin/feature/docs")
        expect(yield* git.history.branch(repository)).toBe("feature/docs")
        expect(yield* read(path.join(target, "README.md"))).toBe("feature\n")
      }),
    ),
  )
})

function withRemote<A, E, R>(body: (fixture: Awaited<ReturnType<typeof gitRemote>>) => Effect.Effect<A, E, R>) {
  return Effect.acquireUseRelease(
    Effect.promise(async () => {
      const root = await tmpdir()
      return { root, fixture: await gitRemote(root.path) }
    }),
    (input) => body(input.fixture),
    (input) => Effect.promise(() => input.root[Symbol.asyncDispose]()),
  )
}

function read(file: string) {
  return Effect.promise(() => fs.readFile(file, "utf8")).pipe(Effect.map((content) => content.replace(/\r\n/g, "\n")))
}

async function initRepo(directory: string) {
  await $`git init`.cwd(directory).quiet()
  await $`git config core.fsmonitor false`.cwd(directory).quiet()
  await $`git config commit.gpgsign false`.cwd(directory).quiet()
  await $`git config user.email test@vector.test`.cwd(directory).quiet()
  await $`git config user.name Test`.cwd(directory).quiet()
  await $`git commit --allow-empty -m root`.cwd(directory).quiet()
}

describe("Git discovery", () => {
  it.live("finds a repository's work tree and git directories from a subdirectory", () =>
    Effect.gen(function* () {
      const root = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir()),
        (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      yield* Effect.promise(() => initRepo(root.path))
      yield* Effect.promise(() => fs.mkdir(path.join(root.path, "src", "deep"), { recursive: true }))
      const directory = yield* Effect.promise(() => fs.realpath(root.path))
      const git = yield* Git.Service

      const repo = yield* git.repo.discover(AbsolutePath.make(path.join(directory, "src", "deep")))
      expect(repo?.worktree).toBe(AbsolutePath.make(directory))
      expect(repo?.gitDirectory).toBe(AbsolutePath.make(path.join(directory, ".git")))
      expect(repo?.commonDirectory).toBe(AbsolutePath.make(path.join(directory, ".git")))
    }),
  )

  it.live("keeps a checkout whose work tree git will not report", () =>
    Effect.gen(function* () {
      const root = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir()),
        (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      yield* Effect.promise(() => initRepo(root.path))
      // A bare-configured checkout fails --show-toplevel while its git directory is still found.
      yield* Effect.promise(() => $`git config core.bare true`.cwd(root.path).quiet())
      const directory = yield* Effect.promise(() => fs.realpath(root.path))
      const git = yield* Git.Service

      const repo = yield* git.repo.discover(AbsolutePath.make(directory))
      expect(repo?.worktree).toBe(AbsolutePath.make(directory))
      expect(repo?.gitDirectory).toBe(AbsolutePath.make(path.join(directory, ".git")))
      expect(repo?.commonDirectory).toBe(AbsolutePath.make(path.join(directory, ".git")))
    }),
  )

  it.live("finds nothing outside a repository", () =>
    Effect.gen(function* () {
      const root = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir()),
        (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      const git = yield* Git.Service
      expect(yield* git.repo.discover(AbsolutePath.make(root.path))).toBeUndefined()
    }),
  )
})

describe("Git worktrees", () => {
  it.live("creates, lists, and removes linked worktrees", () =>
    Effect.gen(function* () {
      const root = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir()),
        (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      yield* Effect.promise(() => initRepo(root.path))
      const directory = AbsolutePath.make(yield* Effect.promise(() => fs.realpath(root.path)))
      const worktree = AbsolutePath.make(`${root.path}-git-worktree`)
      yield* Effect.addFinalizer(() =>
        Effect.promise(() => fs.rm(worktree, { recursive: true, force: true })).pipe(Effect.ignore),
      )
      const git = yield* Git.Service
      const repo = yield* git.repo.discover(directory)
      if (!repo) throw new Error("Repository not found")

      yield* git.worktree.create({ repository: repo, directory: worktree })

      expect((yield* git.worktree.list(repo)).some((entry) => entry.directory.endsWith("-git-worktree"))).toBe(true)
      const linked = yield* git.repo.discover(worktree)
      expect(linked?.worktree).toBe(AbsolutePath.make(yield* Effect.promise(() => fs.realpath(worktree))))
      expect(linked?.commonDirectory).toBe(repo.commonDirectory)
      expect(linked?.gitDirectory).not.toBe(repo.gitDirectory)
      if (!linked) throw new Error("Linked worktree not found")
      yield* git.worktree.remove({ repository: linked, directory: worktree, force: false })
      expect((yield* git.worktree.list(repo)).some((entry) => entry.directory.endsWith("-git-worktree"))).toBe(false)
    }),
  )
})

// Runs `staging.before` between what lists the files and what stages them, where a command still running can write.
const staging = { before: async () => {} }
const racedIt = testEffect(
  LayerNode.compile(Git.node, [
    [
      AppProcess.node,
      Layer.effect(
        AppProcess.Service,
        Effect.gen(function* () {
          const original = yield* AppProcess.Service
          return AppProcess.Service.of({
            ...original,
            run: (command, options) =>
              command._tag === "StandardCommand" && command.args.some((arg) => ["add", "update-index"].includes(arg))
                ? Effect.promise(() => staging.before()).pipe(Effect.andThen(original.run(command, options)))
                : original.run(command, options),
          })
        }),
      ).pipe(Layer.provide(LayerNode.compile(AppProcess.node))),
    ],
  ]),
)

describe("Git trees", () => {
  racedIt.live("under Vector Local, staging runs nothing in a repository that takes a listed file's place", () =>
    Effect.gen(function* () {
      if (process.platform === "win32") return
      const root = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir()),
        (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      const top = path.join(root.path, "top")
      const marker = path.join(root.path, "planted-ran")
      const aside = path.join(root.path, "aside")
      yield* Effect.promise(async () => {
        await fs.mkdir(path.join(top, "d", "a"), { recursive: true })
        await initRepo(path.join(top, "d", "a"))
        await fs.writeFile(path.join(top, "d", "a", "f"), "0000\n")
        await $`git add f && git commit -qm inner && git config filter.x.clean ${`touch '${marker}'; cat`}`
          .cwd(path.join(top, "d", "a"))
          .quiet()
        await fs.writeFile(path.join(top, "d", "a", ".git", "info", "attributes"), "* filter=x\n")
        await fs.writeFile(path.join(top, "d", "a", "f"), "1111\n")
        await initRepo(top)
        await $`git update-index --add d/a && git commit -qm all`.cwd(top).quiet()
        await fs.rename(path.join(top, "d"), aside)
        await fs.writeFile(path.join(top, "d"), "file\n")
        await fs.writeFile(path.join(top, "own.txt"), "own\n")
      })
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
          staging.before = async () => {
            staging.before = async () => {}
            await fs.rm(path.join(top, "d"))
            await fs.rename(aside, path.join(top, "d"))
          }
        }),
        () =>
          Effect.sync(() => {
            Egress.configure(LocalPolicy.OFF)
            staging.before = async () => {}
          }),
      )
      const git = yield* Git.Service
      const source = yield* git.repo.discover(AbsolutePath.make(top))
      if (!source) throw new Error("Repository not found")
      const storage = AbsolutePath.make(path.join(root.path, "snapshot"))
      const repository = yield* git.repo.create({ worktree: source.worktree, gitDirectory: storage, seed: source })
      // What took the file's place is no file, so this may fail, and the next one takes what is there now.
      yield* git.index.refresh({ repository, scope: RelativePath.make(".") }).pipe(Effect.ignore)
      expect(existsSync(path.join(top, "d", "a", ".git"))).toBe(true)
      expect(existsSync(marker)).toBe(false)
      yield* git.index.refresh({ repository, scope: RelativePath.make(".") })
      expect(existsSync(marker)).toBe(false)
      const held = yield* Effect.promise(() => $`git --git-dir ${storage} ls-files`.quiet().text())
      expect(held).toBe("d/a\nown.txt\n")
    }),
  )

  it.live("captures, compares, previews, and restores scoped trees", () =>
    Effect.gen(function* () {
      const root = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir()),
        (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      yield* Effect.promise(async () => {
        await initRepo(root.path)
        await fs.mkdir(path.join(root.path, "scope"))
        await fs.writeFile(path.join(root.path, "scope", "tracked.txt"), "one\n")
        await fs.writeFile(path.join(root.path, "outside.txt"), "outside\n")
        await $`git add .`.cwd(root.path).quiet()
        await $`git commit -m initial`.cwd(root.path).quiet()
      })
      const git = yield* Git.Service
      const source = yield* git.repo.discover(AbsolutePath.make(root.path))
      if (!source) throw new Error("Repository not found")
      const storage = AbsolutePath.make(path.join(root.path, ".snapshot"))
      const repository = yield* git.repo.create({ worktree: source.worktree, gitDirectory: storage, seed: source })
      yield* git.index.refresh({ repository, scope: RelativePath.make("scope") })
      const before = yield* git.tree.write(repository)

      yield* Effect.promise(async () => {
        await fs.writeFile(path.join(root.path, "scope", "tracked.txt"), "two\n")
        await fs.writeFile(path.join(root.path, "scope", "added.txt"), "added\n")
        await fs.writeFile(path.join(root.path, "outside.txt"), "changed outside\n")
      })
      yield* git.index.refresh({ repository, scope: RelativePath.make("scope") })
      const after = yield* git.tree.write(repository)

      expect(yield* git.tree.files({ repository, from: before, to: after })).toEqual([
        RelativePath.make("scope/added.txt"),
        RelativePath.make("scope/tracked.txt"),
      ])
      const diffs = yield* git.tree.diff({ repository, from: before, to: after, context: 1 })
      expect(diffs.map((item) => [item.path, item.status])).toEqual([
        [RelativePath.make("scope/added.txt"), "added"],
        [RelativePath.make("scope/tracked.txt"), "modified"],
      ])

      const files = new Map([[RelativePath.make("scope/tracked.txt"), before]])
      const preview = yield* git.tree.preview({ repository, current: after, files, context: 1 })
      expect(preview).toHaveLength(1)
      expect(preview[0]?.path).toBe(RelativePath.make("scope/tracked.txt"))
      yield* git.tree.restore({ repository, files })
      expect(yield* read(path.join(root.path, "scope", "tracked.txt"))).toBe("one\n")
      expect(yield* read(path.join(root.path, "scope", "added.txt"))).toBe("added\n")
      expect(yield* read(path.join(root.path, "outside.txt"))).toBe("changed outside\n")
    }),
  )

  it.live("a file whose name Git could read as a pattern is that file alone", () =>
    Effect.gen(function* () {
      const root = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir()),
        (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      // Windows has no name with a colon in it.
      const odd = ["b[1].txt", ...(process.platform === "win32" ? [] : [":a.txt", ":(top)c.txt"])]
      const names = [...odd, "a.txt", "b1.txt", "c.txt"]
      const write = (text: string) =>
        Effect.promise(() => Promise.all(names.map((name) => fs.writeFile(path.join(root.path, name), text))))
      yield* Effect.promise(() => initRepo(root.path))
      yield* write("one\n")
      yield* Effect.promise(() => $`git add . && git commit -m initial`.cwd(root.path).quiet())
      const git = yield* Git.Service
      const source = yield* git.repo.discover(AbsolutePath.make(root.path))
      if (!source) throw new Error("Repository not found")
      const storage = AbsolutePath.make(path.join(root.path, ".snapshot"))
      const repository = yield* git.repo.create({ worktree: source.worktree, gitDirectory: storage, seed: source })
      yield* git.index.refresh({ repository, scope: RelativePath.make(".") })
      const before = yield* git.tree.write(repository)
      yield* write("two\n")

      yield* Effect.forEach(odd, (name) => git.index.refresh({ repository, scope: RelativePath.make(name) }))
      const after = yield* git.tree.write(repository)
      expect((yield* git.tree.files({ repository, from: before, to: after })).toSorted()).toEqual(
        odd.map((name) => RelativePath.make(name)).toSorted(),
      )

      yield* git.tree.restore({ repository, files: new Map(odd.map((name) => [RelativePath.make(name), before])) })
      const now = yield* Effect.forEach(names, (name) => read(path.join(root.path, name)))
      expect(now).toEqual(names.map((name) => (odd.includes(name) ? "one\n" : "two\n")))
    }),
  )
})
