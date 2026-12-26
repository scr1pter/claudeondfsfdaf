import { afterEach, expect } from "bun:test"
import { $ } from "bun"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { FSUtil } from "@vectordevai/core/fs-util"
import fs from "fs/promises"
import path from "path"
import { Effect, Fiber, Layer } from "effect"
import { Global } from "@vectordevai/core/global"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { AppProcess } from "@vectordevai/core/process"
import { Hash } from "@vectordevai/core/util/hash"
import { Snapshot } from "../../src/snapshot"
import {
  disposeAllInstances,
  disposeAllInstancesEffect,
  provideInstance,
  testInstanceStoreLayer,
  TestInstance,
  tmpdirScoped,
} from "../fixture/fixture"
import { git, repository } from "../../../core/test/fixture/git-programs"
import { testEffect } from "../lib/effect"

const it = testEffect(
  Layer.mergeAll(LayerNode.compile(LayerNode.group([Snapshot.node, FSUtil.node])), testInstanceStoreLayer),
)

// Runs `staging.before` between what lists the files and what stages them, where a command still running can write.
const staging = { before: async () => {} }
const racedIt = testEffect(
  Layer.mergeAll(
    LayerNode.compile(LayerNode.group([Snapshot.node, FSUtil.node]), [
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
    testInstanceStoreLayer,
  ),
)

// Windows forbids both * and : in directory names.
const nonWindowsIt = process.platform === "win32" ? it.live.skip : it.live

// Git always outputs /-separated paths internally. Snapshot.patch() joins them
// with path.join (which produces \ on Windows) then normalizes back to /.
// This helper does the same for expected values so assertions match cross-platform.
const fwd = (...parts: string[]) => path.join(...parts).replaceAll("\\", "/")
const SNAPSHOT_BATCH_BOUNDARY = 100
const OVER_BATCH_COUNT = SNAPSHOT_BATCH_BOUNDARY + 1
const MIXED_BATCH_GROUP_COUNT = Math.ceil(OVER_BATCH_COUNT / 4)

afterEach(async () => {
  await disposeAllInstances()
})

const exec = (cwd: string, command: string[]) =>
  Effect.promise(async () => {
    const proc = Bun.spawn(command, { cwd, stdout: "ignore", stderr: "pipe" })
    const code = await proc.exited
    if (code !== 0) throw new Error(`${command.join(" ")} failed: ${await new Response(proc.stderr).text()}`)
  })

const write = (file: string, content: string | Uint8Array) =>
  FSUtil.Service.use((fs) => fs.writeWithDirs(file, content))
const readText = (file: string) => FSUtil.Service.use((fs) => fs.readFileString(file))
const exists = (file: string) => FSUtil.Service.use((fs) => fs.existsSafe(file))
const mkdirp = (dir: string) => FSUtil.Service.use((fs) => fs.ensureDir(dir))
const rm = (file: string) =>
  FSUtil.Service.use((fs) => fs.remove(file, { recursive: true, force: true }).pipe(Effect.ignore))

const initialize = Effect.fn("SnapshotTest.initialize")(function* (dir: string) {
  const unique = Math.random().toString(36).slice(2)
  const aContent = `A${unique}`
  const bContent = `B${unique}`
  yield* write(`${dir}/a.txt`, aContent)
  yield* write(`${dir}/b.txt`, bContent)
  return { aContent, bContent }
})

type Bootstrapped = { path: string; extra: { aContent: string; bContent: string } }

const bootstrap = Effect.fn("SnapshotTest.bootstrap")(function* () {
  const tmp = yield* TestInstance
  return { path: tmp.directory, extra: yield* initialize(tmp.directory) }
})

const withTrackedSnapshot = <A, E, R>(
  fn: (input: { tmp: Bootstrapped; snapshot: Snapshot.Interface; before: string }) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const tmp = yield* bootstrap()
    const snapshot = yield* Snapshot.Service
    const before = yield* snapshot.track()
    expect(before).toBeTruthy()
    return yield* fn({ tmp, snapshot, before: before! })
  })

const bootstrapScoped = Effect.fn("SnapshotTest.bootstrapScoped")(function* () {
  const dir = yield* tmpdirScoped({ git: true }).pipe(Effect.provide(LayerNode.compile(CrossSpawnSpawner.node)))
  return { path: dir, extra: yield* initialize(dir) }
})

const scopedGitTmpdir = () =>
  tmpdirScoped({ git: true }).pipe(Effect.provide(LayerNode.compile(CrossSpawnSpawner.node)))

const cleanupWorktree = (repo: string, worktree: string, files: string[] = []) =>
  Effect.promise(async () => {
    await $`git worktree remove --force ${worktree}`.cwd(repo).quiet().nothrow()
    await fs.rm(worktree, { recursive: true, force: true }).catch(() => undefined)
    await Promise.all(files.map((file) => fs.rm(file, { recursive: true, force: true }).catch(() => undefined)))
  })

const withGitConfigGlobal = <A, E, R>(config: string, self: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const previous = process.env.GIT_CONFIG_GLOBAL
      process.env.GIT_CONFIG_GLOBAL = config
      return previous
    }),
    () => self,
    (previous) =>
      Effect.sync(() => {
        if (previous) process.env.GIT_CONFIG_GLOBAL = previous
        else delete process.env.GIT_CONFIG_GLOBAL
      }),
  )

racedIt.live("under Vector Local, a snapshot runs nothing in a repository that takes a listed file's place", () =>
  Effect.gen(function* () {
    if (process.platform === "win32") return
    const top = yield* scopedGitTmpdir()
    const marker = path.join(yield* scopedGitTmpdir(), "planted-ran")
    const aside = path.join(yield* scopedGitTmpdir(), "aside")
    const inner = path.join(top, "d", "a")
    yield* write(path.join(inner, "f"), "0000\n")
    yield* Effect.promise(async () => {
      const id = ["-c", "user.name=Test", "-c", "user.email=test"]
      await $`git init -q && git add f && git ${id} commit -qm inner`.cwd(inner).quiet()
      await $`git update-index --add d/a && git ${id} commit -qm all`.cwd(top).quiet()
    })
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        Egress.configure(LocalPolicy.OFF)
        staging.before = async () => {}
      }),
    )
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      // The first snapshot reads the configuration, and with it the policy.
      expect(yield* snapshot.track()).toBeTruthy()
      Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
      yield* Effect.promise(async () => {
        await $`git config filter.x.clean ${`touch '${marker}'; cat`}`.cwd(inner).quiet()
        await fs.writeFile(path.join(inner, ".git", "info", "attributes"), "* filter=x\n")
        await fs.writeFile(path.join(inner, "f"), "1111\n")
        await fs.rename(path.join(top, "d"), aside)
        await fs.writeFile(path.join(top, "d"), "file\n")
        await fs.writeFile(path.join(top, "own.txt"), "own\n")
        staging.before = async () => {
          staging.before = async () => {}
          await fs.rm(path.join(top, "d"))
          await fs.rename(aside, path.join(top, "d"))
        }
      })
      yield* snapshot.track()
      expect(yield* exists(path.join(inner, ".git"))).toBe(true)
      expect(yield* exists(marker)).toBe(false)
      yield* write(path.join(top, "own.txt"), "own again\n")
      const before = yield* snapshot.track()
      yield* write(path.join(top, "own.txt"), "changed\n")
      yield* write(path.join(top, "new.txt"), "new\n")
      expect((yield* snapshot.patch(before!)).files.toSorted()).toEqual([fwd(top, "new.txt"), fwd(top, "own.txt")])
      yield* snapshot.restore({ snapshot: before!, patches: [yield* snapshot.patch(before!)] }, ["own.txt", "new.txt"])
      expect(yield* readText(path.join(top, "own.txt"))).toBe("own again\n")
      expect(yield* exists(marker)).toBe(false)
    }).pipe(provideInstance(top))
  }),
)

it.instance(
  "tracks deleted files correctly",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* rm(`${tmp.path}/a.txt`)
      expect((yield* snapshot.patch(before)).files).toContain(fwd(tmp.path, "a.txt"))
    }),
  ),
  { git: true },
)

it.instance(
  "revert should remove new files",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* write(`${tmp.path}/new.txt`, "NEW")
      const patch = yield* snapshot.patch(before)
      yield* snapshot.revert([patch])
      expect(yield* exists(`${tmp.path}/new.txt`)).toBe(false)
    }),
  ),
  { git: true },
)

it.instance(
  "revert in subdirectory",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* mkdirp(`${tmp.path}/sub`)
      yield* write(`${tmp.path}/sub/file.txt`, "SUB")
      const patch = yield* snapshot.patch(before)
      yield* snapshot.revert([patch])
      expect(yield* exists(`${tmp.path}/sub/file.txt`)).toBe(false)
    }),
  ),
  { git: true },
)

it.instance(
  "multiple file operations",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* rm(`${tmp.path}/a.txt`)
      yield* write(`${tmp.path}/c.txt`, "C")
      yield* mkdirp(`${tmp.path}/dir`)
      yield* write(`${tmp.path}/dir/d.txt`, "D")
      yield* write(`${tmp.path}/b.txt`, "MODIFIED")
      const patch = yield* snapshot.patch(before)
      yield* snapshot.revert([patch])
      expect(yield* readText(`${tmp.path}/a.txt`)).toBe(tmp.extra.aContent)
      expect(yield* exists(`${tmp.path}/c.txt`)).toBe(false)
      expect(yield* readText(`${tmp.path}/b.txt`)).toBe(tmp.extra.bContent)
    }),
  ),
  { git: true },
)

it.instance(
  "empty directory handling",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* mkdirp(`${tmp.path}/empty`)
      expect((yield* snapshot.patch(before)).files.length).toBe(0)
    }),
  ),
  { git: true },
)

it.instance(
  "binary file handling",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* write(`${tmp.path}/image.png`, new Uint8Array([0x89, 0x50, 0x4e, 0x47]))
      const patch = yield* snapshot.patch(before)
      expect(patch.files).toContain(fwd(tmp.path, "image.png"))
      yield* snapshot.revert([patch])
      expect(yield* exists(`${tmp.path}/image.png`)).toBe(false)
    }),
  ),
  { git: true },
)

it.instance(
  "symlink handling",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => fs.symlink(`${tmp.path}/a.txt`, `${tmp.path}/link.txt`, "file"))
      expect((yield* snapshot.patch(before)).files).toContain(fwd(tmp.path, "link.txt"))
    }),
  ),
  { git: true },
)

it.instance(
  "file under size limit handling",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* write(`${tmp.path}/large.txt`, "x".repeat(1024 * 1024))
      expect((yield* snapshot.patch(before)).files).toContain(fwd(tmp.path, "large.txt"))
    }),
  ),
  { git: true },
)

it.instance(
  "large added files are skipped",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* write(`${tmp.path}/huge.txt`, new Uint8Array(2 * 1024 * 1024 + 1))
      expect((yield* snapshot.patch(before)).files).toEqual([])
      expect(yield* snapshot.diff(before)).toBe("")
      expect(yield* snapshot.track()).toBe(before)
    }),
  ),
  { git: true },
)

// An untracked file over the size limit stays out of the snapshot's tree. Once a step shrank it, the patch listed it
// as added and revert deleted it as "not in the snapshot", so undo removed a file the user had before the step.
it.instance(
  "revert keeps a large untracked file that existed before the step",
  Effect.gen(function* () {
    const tmp = yield* bootstrap()
    yield* write(`${tmp.path}/data.csv`, "x".repeat(3 * 1024 * 1024))
    const snapshot = yield* Snapshot.Service
    const before = yield* snapshot.track()
    expect(before).toBeTruthy()
    yield* write(`${tmp.path}/data.csv`, "agent replaced the data")
    yield* snapshot.revert([yield* snapshot.patch(before!)])
    expect(yield* readText(`${tmp.path}/data.csv`)).toBe("agent replaced the data")
  }),
  { git: true },
)

it.instance(
  "batched revert keeps a large untracked file and restores the rest",
  Effect.gen(function* () {
    const tmp = yield* bootstrap()
    yield* write(`${tmp.path}/data.csv`, "x".repeat(3 * 1024 * 1024))
    const snapshot = yield* Snapshot.Service
    const before = yield* snapshot.track()
    expect(before).toBeTruthy()
    yield* write(`${tmp.path}/data.csv`, "agent replaced the data")
    yield* write(`${tmp.path}/b.txt`, "MODIFIED")
    const patch = yield* snapshot.patch(before!)
    expect(patch.files).toContain(fwd(tmp.path, "b.txt"))
    yield* snapshot.revert([patch])
    expect(yield* readText(`${tmp.path}/b.txt`)).toBe(tmp.extra.bContent)
    expect(yield* readText(`${tmp.path}/data.csv`)).toBe("agent replaced the data")
  }),
  { git: true },
)

// Undo can come after a restart, so what a snapshot left out for size must outlive the process that took it.
it.live(
  "revert keeps a large untracked file after the instance reloads",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    yield* write(`${dir}/data.csv`, "x".repeat(3 * 1024 * 1024))
    const patch = yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      yield* write(`${dir}/data.csv`, "agent replaced the data")
      return yield* snapshot.patch(before!)
    }).pipe(provideInstance(dir))
    yield* disposeAllInstancesEffect
    yield* Snapshot.Service.use((snapshot) => snapshot.revert([patch])).pipe(provideInstance(dir))
    expect(yield* readText(`${dir}/data.csv`)).toBe("agent replaced the data")
  }),
)

// A tree is the same with or without a large untracked file on disk. The record of what a tree left out only grew, so
// once the large file was deleted, a small file of that name a later step created survived undo.
it.instance(
  "revert deletes a file the step created where a large file of that name was deleted before the step",
  Effect.gen(function* () {
    const tmp = yield* bootstrap()
    const snapshot = yield* Snapshot.Service
    yield* write(`${tmp.path}/data.csv`, "x".repeat(3 * 1024 * 1024))
    const earlier = yield* snapshot.track()
    yield* rm(`${tmp.path}/data.csv`)
    const before = yield* snapshot.track()
    expect(before).toBe(earlier)
    yield* write(`${tmp.path}/data.csv`, "a small file the step made")
    const patch = yield* snapshot.patch(before!)
    expect(patch.files).toEqual([fwd(tmp.path, "data.csv")])
    yield* snapshot.revert([patch])
    expect(yield* exists(`${tmp.path}/data.csv`)).toBe(false)
    expect(yield* readText(`${tmp.path}/a.txt`)).toBe(tmp.extra.aContent)
  }),
  { git: true },
)

it.instance(
  "batched revert deletes a file the step created where a large file of that name was deleted before the step",
  Effect.gen(function* () {
    const tmp = yield* bootstrap()
    const snapshot = yield* Snapshot.Service
    yield* write(`${tmp.path}/data.csv`, "x".repeat(3 * 1024 * 1024))
    const earlier = yield* snapshot.track()
    yield* rm(`${tmp.path}/data.csv`)
    const before = yield* snapshot.track()
    expect(before).toBe(earlier)
    yield* write(`${tmp.path}/data.csv`, "a small file the step made")
    yield* write(`${tmp.path}/b.txt`, "MODIFIED")
    const patch = yield* snapshot.patch(before!)
    expect([...patch.files].sort()).toEqual([fwd(tmp.path, "b.txt"), fwd(tmp.path, "data.csv")].sort())
    yield* snapshot.revert([patch])
    expect(yield* exists(`${tmp.path}/data.csv`)).toBe(false)
    expect(yield* readText(`${tmp.path}/b.txt`)).toBe(tmp.extra.bContent)
  }),
  { git: true },
)

// Every folder of a worktree shares one shadow repo and one record per tree, but a folder's track lists only that
// folder. With nothing new there it writes the same tree, and replacing the record with its own empty list made undo of
// a step at the worktree root delete a large file that was there before the step.
it.live(
  "revert keeps a large untracked file when another folder of the worktree tracked during the step",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    const frontend = path.join(dir, "frontend")
    yield* write(`${frontend}/app.ts`, "initial")
    yield* exec(dir, ["git", "add", "."])
    yield* exec(dir, ["git", "commit", "-m", "init"])
    yield* write(`${dir}/data/app.db`, "x".repeat(3 * 1024 * 1024))
    const before = yield* Snapshot.Service.use((snapshot) => snapshot.track()).pipe(provideInstance(dir))
    expect(before).toBeTruthy()
    expect(yield* Snapshot.Service.use((snapshot) => snapshot.track()).pipe(provideInstance(frontend))).toBe(before)
    yield* write(`${dir}/data/app.db`, "agent replaced the data")
    yield* write(`${dir}/b.txt`, "a file the step made")
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const patch = yield* snapshot.patch(before!)
      expect([...patch.files].sort()).toEqual([fwd(dir, "b.txt"), fwd(dir, "data", "app.db")].sort())
      // One file goes through single(), both together through the batched path.
      yield* snapshot.revert([{ hash: patch.hash, files: [fwd(dir, "data", "app.db")] }])
      expect(yield* readText(`${dir}/data/app.db`)).toBe("agent replaced the data")
      yield* snapshot.revert([patch])
    }).pipe(provideInstance(dir))
    expect(yield* readText(`${dir}/data/app.db`)).toBe("agent replaced the data")
    expect(yield* exists(`${dir}/b.txt`)).toBe(false)
  }),
)

// A folder's track still replaces what the record says about that folder, so a large file deleted there before the
// step does not keep a small file of that name the step created.
it.live(
  "subdirectory revert deletes a file the step created where a large file of that name was deleted before the step",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    const frontend = path.join(dir, "frontend")
    yield* write(`${frontend}/app.ts`, "initial")
    yield* exec(dir, ["git", "add", "."])
    yield* exec(dir, ["git", "commit", "-m", "init"])
    yield* write(`${dir}/data/app.db`, "x".repeat(3 * 1024 * 1024))
    yield* write(`${frontend}/cache.bin`, "x".repeat(3 * 1024 * 1024))
    const earlier = yield* Snapshot.Service.use((snapshot) => snapshot.track()).pipe(provideInstance(dir))
    expect(earlier).toBeTruthy()
    yield* rm(`${frontend}/cache.bin`)
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      expect(before).toBe(earlier)
      yield* write(`${frontend}/cache.bin`, "a small file the step made")
      const patch = yield* snapshot.patch(before!)
      expect(patch.files).toEqual([fwd(frontend, "cache.bin")])
      yield* snapshot.revert([patch])
    }).pipe(provideInstance(frontend))
    expect(yield* exists(`${frontend}/cache.bin`)).toBe(false)
    yield* write(`${dir}/data/app.db`, "agent replaced the data")
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      yield* snapshot.revert([yield* snapshot.patch(earlier!)])
    }).pipe(provideInstance(dir))
    expect(yield* readText(`${dir}/data/app.db`)).toBe("agent replaced the data")
  }),
)

// A track whose listing failed staged nothing and so wrote the same tree, and its empty list then replaced the record
// of what that tree left out.
it.live(
  "revert keeps a large untracked file when a track could not list the worktree",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    const home = yield* scopedGitTmpdir()
    yield* write(`${dir}/data.csv`, "x".repeat(3 * 1024 * 1024))
    // An invalid diff setting makes `git diff-files` fail while `git write-tree` still succeeds.
    const config = `${home}/broken.gitconfig`
    yield* write(config, "[diff]\n\twsErrorHighlight = bogus\n")
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      expect(yield* withGitConfigGlobal(config, snapshot.track())).toBe(before)
      yield* write(`${dir}/data.csv`, "agent replaced the data")
      yield* snapshot.revert([yield* snapshot.patch(before!)])
    }).pipe(provideInstance(dir))
    expect(yield* readText(`${dir}/data.csv`)).toBe("agent replaced the data")
  }),
)

// A global setting that makes `git add` of a *.fail file fail, as a listed temp file deleted before the add does, while
// listing and `git write-tree` still succeed.
const failingAddConfig = Effect.fn("SnapshotTest.failingAddConfig")(function* (home: string) {
  yield* write(`${home}/attributes`, "*.fail filter=broken\n")
  yield* write(
    `${home}/broken.gitconfig`,
    // Git reads a backslash in a config value as an escape, so a Windows path goes in with forward slashes.
    `[core]\n\tattributesFile = ${home.replaceAll("\\", "/")}/attributes\n[filter "broken"]\n\tclean = false\n\trequired = true\n`,
  )
  return `${home}/broken.gitconfig`
})

// A track whose add failed staged nothing and so wrote the opening tree, and the list it made then replaced the record
// of what that tree left out: the large file, small by then, was missing from it.
it.live(
  "revert keeps a large untracked file that shrank when a closing track could not stage",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    const config = yield* failingAddConfig(yield* scopedGitTmpdir())
    yield* write(`${dir}/data/app.db`, "x".repeat(3 * 1024 * 1024))
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      yield* write(`${dir}/data/app.db`, "agent replaced the data")
      yield* write(`${dir}/b.txt`, "a file the step made")
      yield* write(`${dir}/temp.fail`, "a temp file")
      expect(yield* withGitConfigGlobal(config, snapshot.track())).toBe(before)
      yield* rm(`${dir}/temp.fail`)
      const patch = yield* snapshot.patch(before!)
      expect([...patch.files].sort()).toEqual([fwd(dir, "b.txt"), fwd(dir, "data", "app.db")].sort())
      // One file goes through single(), both together through the batched path.
      yield* snapshot.revert([{ hash: patch.hash, files: [fwd(dir, "data", "app.db")] }])
      expect(yield* readText(`${dir}/data/app.db`)).toBe("agent replaced the data")
      yield* snapshot.revert([patch])
    }).pipe(provideInstance(dir))
    expect(yield* readText(`${dir}/data/app.db`)).toBe("agent replaced the data")
    expect(yield* exists(`${dir}/b.txt`)).toBe(false)
  }),
)

// After a failed add the tree can also be one no track has recorded yet, here the first one, so the track still records
// the large files it found rather than nothing.
it.live(
  "revert keeps a large untracked file that shrank when the first track could not stage",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    const config = yield* failingAddConfig(yield* scopedGitTmpdir())
    yield* write(`${dir}/data/app.db`, "x".repeat(3 * 1024 * 1024))
    yield* write(`${dir}/temp.fail`, "a temp file")
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* withGitConfigGlobal(config, snapshot.track())
      expect(before).toBeTruthy()
      yield* rm(`${dir}/temp.fail`)
      yield* write(`${dir}/data/app.db`, "agent replaced the data")
      yield* snapshot.revert([yield* snapshot.patch(before!)])
    }).pipe(provideInstance(dir))
    expect(yield* readText(`${dir}/data/app.db`)).toBe("agent replaced the data")
  }),
)

// A track whose add failed keeps only the entries still on disk: a large file deleted before the step protects nothing,
// and kept in the record it made undo keep a new file of that name that the step created.
it.live(
  "revert deletes a file the step created where a large file was deleted before a track that could not stage",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    const config = yield* failingAddConfig(yield* scopedGitTmpdir())
    yield* write(`${dir}/data/app.db`, "x".repeat(3 * 1024 * 1024))
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      yield* rm(`${dir}/data/app.db`)
      yield* write(`${dir}/temp.fail`, "a temp file")
      const opening = yield* withGitConfigGlobal(config, snapshot.track())
      expect(opening).toBe(before)
      yield* rm(`${dir}/temp.fail`)
      yield* write(`${dir}/data/app.db`, "a small file the step created")
      yield* snapshot.revert([yield* snapshot.patch(opening!)])
    }).pipe(provideInstance(dir))
    expect(yield* exists(`${dir}/data/app.db`)).toBe(false)
  }),
)

// A link to a large file counts as large. Once its target is gone the link is still there, so a track that could not
// stage keeps it in the record, and undo keeps the user's link.
nonWindowsIt(
  "revert keeps a link to a large file whose target was removed before a track that could not stage",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    const outside = yield* scopedGitTmpdir()
    const config = yield* failingAddConfig(yield* scopedGitTmpdir())
    yield* write(`${outside}/model.bin`, "x".repeat(3 * 1024 * 1024))
    yield* Effect.promise(() => fs.symlink(`${outside}/model.bin`, `${dir}/model.bin`, "file"))
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      yield* rm(`${outside}/model.bin`)
      yield* write(`${dir}/temp.fail`, "a temp file")
      expect(yield* withGitConfigGlobal(config, snapshot.track())).toBe(before)
      yield* rm(`${dir}/temp.fail`)
      yield* snapshot.revert([yield* snapshot.patch(before!)])
    }).pipe(provideInstance(dir))
    expect(yield* Effect.promise(() => fs.readlink(`${dir}/model.bin`))).toBe(`${outside}/model.bin`)
  }),
)

// A recorded entry whose folder became a file is gone: the track still writes its tree rather than failing, and undo
// deletes a file of that name that the step then created.
it.live(
  "a track that could not stage drops a recorded file whose folder became a file",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    const config = yield* failingAddConfig(yield* scopedGitTmpdir())
    yield* write(`${dir}/data/app.db`, "x".repeat(3 * 1024 * 1024))
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      yield* rm(`${dir}/data`)
      yield* write(`${dir}/data`, "now a file")
      yield* write(`${dir}/temp.fail`, "a temp file")
      const opening = yield* withGitConfigGlobal(config, snapshot.track())
      expect(opening).toBe(before)
      yield* rm(`${dir}/temp.fail`)
      yield* rm(`${dir}/data`)
      yield* write(`${dir}/data/app.db`, "a small file the step created")
      yield* snapshot.revert([yield* snapshot.patch(opening!)])
    }).pipe(provideInstance(dir))
    expect(yield* exists(`${dir}/data/app.db`)).toBe(false)
  }),
)

// The exclude patterns written for large files are escaped: unescaped, /big[1].log also matched big1.log, which then
// never entered a snapshot, so undo could not bring it back.
it.live(
  "a large file whose name holds glob characters does not keep another file out of the snapshot",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    yield* write(`${dir}/big[1].log`, "x".repeat(3 * 1024 * 1024))
    yield* write(`${dir}/big1.log`, "the user's small log")
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      yield* write(`${dir}/big1.log`, "the agent rewrote it")
      const patch = yield* snapshot.patch(before!)
      expect(patch.files).toContain(fwd(dir, "big1.log"))
      yield* snapshot.revert([patch])
    }).pipe(provideInstance(dir))
    expect(yield* readText(`${dir}/big1.log`)).toBe("the user's small log")
    expect(yield* exists(`${dir}/big[1].log`)).toBe(true)
  }),
)

it.instance(
  "nested directory revert",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* mkdirp(`${tmp.path}/level1/level2/level3`)
      yield* write(`${tmp.path}/level1/level2/level3/deep.txt`, "DEEP")
      const patch = yield* snapshot.patch(before)
      yield* snapshot.revert([patch])
      expect(yield* exists(`${tmp.path}/level1/level2/level3/deep.txt`)).toBe(false)
    }),
  ),
  { git: true },
)

it.instance(
  "special characters in filenames",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* write(`${tmp.path}/file with spaces.txt`, "SPACES")
      yield* write(`${tmp.path}/file-with-dashes.txt`, "DASHES")
      yield* write(`${tmp.path}/file_with_underscores.txt`, "UNDERSCORES")
      const files = (yield* snapshot.patch(before)).files
      expect(files).toContain(fwd(tmp.path, "file with spaces.txt"))
      expect(files).toContain(fwd(tmp.path, "file-with-dashes.txt"))
      expect(files).toContain(fwd(tmp.path, "file_with_underscores.txt"))
    }),
  ),
  { git: true },
)

// Without -z git C-quotes a name holding a double quote, a backslash or a control character, so the patch listed
// '"say \"hi\".txt"', undo missed the real file and still reported success. Windows forbids these names.
nonWindowsIt(
  "patch, diffFull and batched revert handle names git would quote",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    yield* write(`${dir}/keep.txt`, "keep")
    yield* exec(dir, ["git", "add", "."])
    yield* exec(dir, ["git", "commit", "-m", "init"])
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      yield* write(path.join(dir, 'old "notes".txt'), "IRREPLACEABLE")
      yield* write(path.join(dir, "old\\back.txt"), "ALSO IRREPLACEABLE")
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      const created = ['say "hi".txt', "back\\slash.txt", "tab\tname.txt"]
      yield* Effect.forEach(created, (name) => write(path.join(dir, name), "NEW"))
      yield* write(path.join(dir, 'old "notes".txt'), "changed")
      yield* write(path.join(dir, "old\\back.txt"), "changed")
      const after = yield* snapshot.track()
      const diffs = yield* snapshot.diffFull(before!, after!)
      expect(diffs.map((item) => [item.file, item.status]).sort()).toEqual(
        [
          ...created.map((name) => [name, "added"]),
          ['old "notes".txt', "modified"],
          ["old\\back.txt", "modified"],
        ].sort(),
      )
      expect(diffs.find((item) => item.file === 'say "hi".txt')?.patch).toContain("+NEW")
      const patch = yield* snapshot.patch(before!)
      expect([...patch.files].sort()).toEqual(
        [...created, 'old "notes".txt', "old\\back.txt"].map((name) => path.join(dir, name)).sort(),
      )
      yield* snapshot.revert([patch])
      for (const name of created) expect(yield* exists(path.join(dir, name))).toBe(false)
      expect(yield* readText(path.join(dir, 'old "notes".txt'))).toBe("IRREPLACEABLE")
      expect(yield* readText(path.join(dir, "old\\back.txt"))).toBe("ALSO IRREPLACEABLE")
    }).pipe(provideInstance(dir))
  }),
)

nonWindowsIt(
  "single-file revert restores a name git would quote",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    yield* write(`${dir}/keep.txt`, "keep")
    yield* exec(dir, ["git", "add", "."])
    yield* exec(dir, ["git", "commit", "-m", "init"])
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const file = path.join(dir, 'old "notes".txt')
      yield* write(file, "IRREPLACEABLE")
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      yield* write(file, "changed")
      const patch = yield* snapshot.patch(before!)
      expect(patch.files).toEqual([file])
      yield* snapshot.revert([patch])
      expect(yield* readText(file)).toBe("IRREPLACEABLE")
    }).pipe(provideInstance(dir))
  }),
)

it.instance(
  "revert with empty patches",
  Effect.gen(function* () {
    yield* bootstrap()
    const snapshot = yield* Snapshot.Service
    yield* snapshot.revert([])
    yield* snapshot.revert([{ hash: "dummy", files: [] }])
  }),
  { git: true },
)

it.instance(
  "patch with invalid hash",
  withTrackedSnapshot(({ tmp, snapshot }) =>
    Effect.gen(function* () {
      yield* write(`${tmp.path}/test.txt`, "TEST")
      const patch = yield* snapshot.patch("invalid-hash-12345")
      expect(patch.files).toEqual([])
      expect(patch.hash).toBe("invalid-hash-12345")
    }),
  ),
  { git: true },
)

it.instance(
  "revert non-existent file",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* snapshot.revert([{ hash: before, files: [`${tmp.path}/nonexistent.txt`] }])
    }),
  ),
  { git: true },
)

it.instance(
  "unicode filenames",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      const unicodeFiles = [
        { path: fwd(tmp.path, "文件.txt"), content: "chinese content" },
        { path: fwd(tmp.path, "🚀rocket.txt"), content: "emoji content" },
        { path: fwd(tmp.path, "café.txt"), content: "accented content" },
        { path: fwd(tmp.path, "файл.txt"), content: "cyrillic content" },
      ]
      yield* Effect.all(
        unicodeFiles.map((file) => write(file.path, file.content)),
        { concurrency: "unbounded" },
      )
      const patch = yield* snapshot.patch(before)
      expect(patch.files.length).toBe(4)
      for (const file of unicodeFiles) expect(patch.files).toContain(file.path)
      yield* snapshot.revert([patch])
      for (const file of unicodeFiles) expect(yield* exists(file.path)).toBe(false)
    }),
  ),
  { git: true },
)

it.instance.skip(
  "unicode filenames modification and restore",
  Effect.gen(function* () {
    const tmp = yield* bootstrap()
    const snapshot = yield* Snapshot.Service
    const chineseFile = fwd(tmp.path, "文件.txt")
    const cyrillicFile = fwd(tmp.path, "файл.txt")
    yield* write(chineseFile, "original chinese")
    yield* write(cyrillicFile, "original cyrillic")
    const before = yield* snapshot.track()
    expect(before).toBeTruthy()
    yield* write(chineseFile, "modified chinese")
    yield* write(cyrillicFile, "modified cyrillic")
    const patch = yield* snapshot.patch(before!)
    expect(patch.files).toContain(chineseFile)
    expect(patch.files).toContain(cyrillicFile)
    yield* snapshot.revert([patch])
    expect(yield* readText(chineseFile)).toBe("original chinese")
    expect(yield* readText(cyrillicFile)).toBe("original cyrillic")
  }),
  { git: true },
)

it.instance(
  "unicode filenames in subdirectories",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* mkdirp(`${tmp.path}/目录/подкаталог`)
      const deepFile = fwd(tmp.path, "目录", "подкаталог", "文件.txt")
      yield* write(deepFile, "deep unicode content")
      const patch = yield* snapshot.patch(before)
      expect(patch.files).toContain(deepFile)
      yield* snapshot.revert([patch])
      expect(yield* exists(deepFile)).toBe(false)
    }),
  ),
  { git: true },
)

it.instance(
  "very long filenames",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      const longFile = fwd(tmp.path, `${"a".repeat(200)}.txt`)
      yield* write(longFile, "long filename content")
      const patch = yield* snapshot.patch(before)
      expect(patch.files).toContain(longFile)
      yield* snapshot.revert([patch])
      expect(yield* exists(longFile)).toBe(false)
    }),
  ),
  { git: true },
)

it.instance(
  "hidden files",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* write(`${tmp.path}/.hidden`, "hidden content")
      yield* write(`${tmp.path}/.gitignore`, "*.log")
      yield* write(`${tmp.path}/.config`, "config content")
      const patch = yield* snapshot.patch(before)
      expect(patch.files).toContain(fwd(tmp.path, ".hidden"))
      expect(patch.files).toContain(fwd(tmp.path, ".gitignore"))
      expect(patch.files).toContain(fwd(tmp.path, ".config"))
    }),
  ),
  { git: true },
)

it.instance(
  "nested symlinks",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* mkdirp(`${tmp.path}/sub/dir`)
      yield* write(`${tmp.path}/sub/dir/target.txt`, "target content")
      yield* Effect.promise(() => fs.symlink(`${tmp.path}/sub/dir/target.txt`, `${tmp.path}/sub/dir/link.txt`, "file"))
      yield* Effect.promise(() => fs.symlink(`${tmp.path}/sub`, `${tmp.path}/sub-link`, "dir"))
      const patch = yield* snapshot.patch(before)
      expect(patch.files).toContain(fwd(tmp.path, "sub", "dir", "link.txt"))
      expect(patch.files).toContain(fwd(tmp.path, "sub-link"))
    }),
  ),
  { git: true },
)

it.instance(
  "file permissions and ownership changes",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => fs.chmod(`${tmp.path}/a.txt`, 0o600))
      yield* Effect.promise(() => fs.chmod(`${tmp.path}/a.txt`, 0o755))
      yield* Effect.promise(() => fs.chmod(`${tmp.path}/a.txt`, 0o644))
      expect((yield* snapshot.patch(before)).files.length).toBe(0)
    }),
  ),
  { git: true },
)

it.instance(
  "circular symlinks",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* Effect.promise(() =>
        fs.symlink(`${tmp.path}/circular`, `${tmp.path}/circular`, "dir").catch(() => undefined),
      )
      expect((yield* snapshot.patch(before)).files.length).toBeGreaterThanOrEqual(0)
    }),
  ),
  { git: true },
)

it.live(
  "source project gitignore is respected - ignored files are not snapshotted",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    yield* write(`${dir}/.gitignore`, "*.ignored\nbuild/\nnode_modules/\n")
    yield* write(`${dir}/tracked.txt`, "tracked content")
    yield* write(`${dir}/ignored.ignored`, "ignored content")
    yield* mkdirp(`${dir}/build`)
    yield* write(`${dir}/build/output.js`, "build output")
    yield* write(`${dir}/normal.js`, "normal js")
    yield* exec(dir, ["git", "add", "."])
    yield* exec(dir, ["git", "commit", "-m", "init"])
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      yield* write(`${dir}/tracked.txt`, "modified tracked")
      yield* write(`${dir}/new.ignored`, "new ignored")
      yield* write(`${dir}/new-tracked.txt`, "new tracked")
      yield* write(`${dir}/build/new-build.js`, "new build file")
      const patch = yield* snapshot.patch(before!)
      expect(patch.files).toContain(fwd(dir, "new-tracked.txt"))
      expect(patch.files).toContain(fwd(dir, "tracked.txt"))
      expect(patch.files).not.toContain(fwd(dir, "new.ignored"))
      expect(patch.files).not.toContain(fwd(dir, "ignored.ignored"))
      expect(patch.files).not.toContain(fwd(dir, "build/output.js"))
      expect(patch.files).not.toContain(fwd(dir, "build/new-build.js"))
    }).pipe(provideInstance(dir))
  }),
)

it.live(
  "subdirectory snapshots include scoped changes only",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    const frontend = path.join(dir, "frontend")
    yield* write(`${frontend}/tracked.txt`, "initial")
    yield* write(`${frontend}/deleted.txt`, "initial")
    yield* write(`${dir}/backend/tracked.txt`, "initial")
    yield* write(`${dir}/backend/deleted.txt`, "initial")
    yield* exec(dir, ["git", "add", "."])
    yield* exec(dir, ["git", "commit", "-m", "init"])
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      yield* write(`${frontend}/tracked.txt`, "changed")
      yield* write(`${frontend}/untracked.txt`, "new")
      yield* rm(`${frontend}/deleted.txt`)
      yield* write(`${dir}/backend/tracked.txt`, "changed")
      yield* rm(`${dir}/backend/deleted.txt`)
      const patch = yield* snapshot.patch(before!)
      const diff = yield* snapshot.diff(before!)
      expect(patch.files).toContain(fwd(frontend, "tracked.txt"))
      expect(patch.files).toContain(fwd(frontend, "untracked.txt"))
      expect(patch.files).toContain(fwd(frontend, "deleted.txt"))
      expect(patch.files).not.toContain(fwd(dir, "backend", "tracked.txt"))
      expect(patch.files).not.toContain(fwd(dir, "backend", "deleted.txt"))
      expect(diff).not.toContain("backend/tracked.txt")
      expect(diff).not.toContain("backend/deleted.txt")
    }).pipe(provideInstance(frontend))
  }),
)

nonWindowsIt(
  "subdirectory snapshots treat wildcard characters literally",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    const subdir = path.join(dir, "src*")
    yield* write(`${subdir}/file.txt`, "initial")
    yield* write(`${subdir}/later-ignored.txt`, "initial")
    yield* write(`${dir}/srca/file.txt`, "initial")
    yield* exec(dir, ["git", "add", "."])
    yield* exec(dir, ["git", "commit", "-m", "init"])
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      yield* write(`${subdir}/file.txt`, "changed")
      yield* write(`${subdir}/later-ignored.txt`, "changed")
      yield* write(`${subdir}/.gitignore`, "later-ignored.txt\n")
      yield* write(`${dir}/srca/file.txt`, "changed")
      const patch = yield* snapshot.patch(before!)
      const diff = yield* snapshot.diff(before!)
      expect(patch.files).toContain(fwd(subdir, "file.txt"))
      expect(patch.files).toContain(fwd(subdir, ".gitignore"))
      expect(patch.files).not.toContain(fwd(subdir, "later-ignored.txt"))
      expect(patch.files).not.toContain(fwd(dir, "srca", "file.txt"))
      expect(diff).toContain("src*/later-ignored.txt")
      expect(diff).toContain("deleted file mode")
      expect(diff).not.toContain("srca/file.txt")
    }).pipe(provideInstance(subdir))
  }),
)

nonWindowsIt(
  "subdirectory snapshots treat leading colons literally",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    const subdir = path.join(dir, ":src")
    yield* write(`${subdir}/kept.txt`, "initial")
    yield* write(`${subdir}/later-ignored.txt`, "initial")
    yield* exec(dir, ["git", "add", "."])
    yield* exec(dir, ["git", "commit", "-m", "init"])
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      yield* write(`${subdir}/kept.txt`, "changed")
      yield* write(`${subdir}/later-ignored.txt`, "changed")
      yield* write(`${subdir}/.gitignore`, "later-ignored.txt\n")
      const patch = yield* snapshot.patch(before!)
      const diff = yield* snapshot.diff(before!)
      expect(patch.files).toContain(fwd(subdir, "kept.txt"))
      expect(patch.files).toContain(fwd(subdir, ".gitignore"))
      expect(patch.files).not.toContain(fwd(subdir, "later-ignored.txt"))
      expect(diff).toContain(":src/later-ignored.txt")
      expect(diff).toContain("deleted file mode")
    }).pipe(provideInstance(subdir))
  }),
)

it.instance(
  "gitignore changes",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* write(`${tmp.path}/.gitignore`, "*.ignored")
      yield* write(`${tmp.path}/test.ignored`, "ignored content")
      yield* write(`${tmp.path}/normal.txt`, "normal content")
      const patch = yield* snapshot.patch(before)
      expect(patch.files).toContain(fwd(tmp.path, ".gitignore"))
      expect(patch.files).toContain(fwd(tmp.path, "normal.txt"))
      expect(patch.files).not.toContain(fwd(tmp.path, "test.ignored"))
    }),
  ),
  { git: true },
)

it.instance(
  "files tracked in snapshot but now gitignored are filtered out",
  Effect.gen(function* () {
    const tmp = yield* bootstrap()
    const snapshot = yield* Snapshot.Service
    yield* write(`${tmp.path}/later-ignored.txt`, "initial content")
    const before = yield* snapshot.track()
    expect(before).toBeTruthy()
    yield* write(`${tmp.path}/later-ignored.txt`, "modified content")
    yield* write(`${tmp.path}/.gitignore`, "later-ignored.txt\n")
    yield* write(`${tmp.path}/still-tracked.txt`, "new tracked file")
    const patch = yield* snapshot.patch(before!)
    expect(patch.files).not.toContain(fwd(tmp.path, "later-ignored.txt"))
    expect(patch.files).toContain(fwd(tmp.path, ".gitignore"))
    expect(patch.files).toContain(fwd(tmp.path, "still-tracked.txt"))
  }),
  { git: true },
)

it.instance(
  "gitignore updated between track calls filters from diff",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* write(`${tmp.path}/a.txt`, "modified content")
      yield* write(`${tmp.path}/.gitignore`, "a.txt\n")
      yield* write(`${tmp.path}/b.txt`, "also modified")
      const after = yield* snapshot.track()
      expect(after).toBeTruthy()
      const diffs = yield* snapshot.diffFull(before, after!)
      expect(diffs.some((x) => x.file === "a.txt")).toBe(false)
      expect(diffs.some((x) => x.file === ".gitignore")).toBe(true)
      expect(diffs.some((x) => x.file === "b.txt")).toBe(true)
    }),
  ),
  { git: true },
)

it.instance(
  "git info exclude changes",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      const file = `${tmp.path}/.git/info/exclude`
      yield* write(file, `${(yield* Effect.promise(() => Bun.file(file).text())).trimEnd()}\nignored.txt\n`)
      yield* write(`${tmp.path}/ignored.txt`, "ignored content")
      yield* write(`${tmp.path}/normal.txt`, "normal content")
      const patch = yield* snapshot.patch(before)
      expect(patch.files).toContain(fwd(tmp.path, "normal.txt"))
      expect(patch.files).not.toContain(fwd(tmp.path, "ignored.txt"))
      const after = yield* snapshot.track()
      const diffs = yield* snapshot.diffFull(before, after!)
      expect(diffs.some((x) => x.file === "normal.txt")).toBe(true)
      expect(diffs.some((x) => x.file === "ignored.txt")).toBe(false)
    }),
  ),
  { git: true },
)

it.instance(
  "git info exclude keeps global excludes",
  Effect.gen(function* () {
    const tmp = yield* bootstrap()
    const global = `${tmp.path}/global.ignore`
    const config = `${tmp.path}/global.gitconfig`
    yield* write(global, "global.tmp\n")
    yield* write(config, `[core]\n\texcludesFile = ${global.replaceAll("\\", "/")}\n`)
    yield* withGitConfigGlobal(
      config,
      Effect.gen(function* () {
        const snapshot = yield* Snapshot.Service
        const before = yield* snapshot.track()
        expect(before).toBeTruthy()
        const file = `${tmp.path}/.git/info/exclude`
        yield* write(file, `${(yield* Effect.promise(() => Bun.file(file).text())).trimEnd()}\ninfo.tmp\n`)
        yield* write(`${tmp.path}/global.tmp`, "global content")
        yield* write(`${tmp.path}/info.tmp`, "info content")
        yield* write(`${tmp.path}/normal.txt`, "normal content")
        const patch = yield* snapshot.patch(before!)
        expect(patch.files).toContain(fwd(tmp.path, "normal.txt"))
        expect(patch.files).not.toContain(fwd(tmp.path, "global.tmp"))
        expect(patch.files).not.toContain(fwd(tmp.path, "info.tmp"))
      }),
    )
  }),
  { git: true },
)

it.instance(
  "concurrent file operations during patch",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      const fiber = yield* Effect.gen(function* () {
        for (let i = 0; i < 10; i++) {
          yield* write(`${tmp.path}/concurrent${i}.txt`, `concurrent${i}`)
          yield* Effect.sleep("1 millis")
        }
      }).pipe(Effect.forkScoped)
      const patch = yield* snapshot.patch(before)
      yield* Fiber.join(fiber)
      expect(patch.files.length).toBeGreaterThanOrEqual(0)
    }),
  ),
  { git: true },
)

it.live(
  "snapshot state isolation between projects",
  Effect.gen(function* () {
    const tmp1 = yield* bootstrapScoped()
    const tmp2 = yield* bootstrapScoped()
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before1 = yield* snapshot.track()
      yield* write(`${tmp1.path}/project1.txt`, "project1 content")
      const patch1 = yield* snapshot.patch(before1!)
      expect(patch1.files).toContain(fwd(tmp1.path, "project1.txt"))
    }).pipe(provideInstance(tmp1.path))
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before2 = yield* snapshot.track()
      yield* write(`${tmp2.path}/project2.txt`, "project2 content")
      const patch2 = yield* snapshot.patch(before2!)
      expect(patch2.files).toContain(fwd(tmp2.path, "project2.txt"))
      expect(patch2.files).not.toContain(fwd(tmp1.path, "project1.txt"))
    }).pipe(provideInstance(tmp2.path))
  }),
)

it.live(
  "patch detects changes in secondary worktree",
  Effect.gen(function* () {
    const tmp = yield* bootstrapScoped()
    const worktreePath = `${tmp.path}-worktree`
    yield* exec(tmp.path, ["git", "worktree", "add", worktreePath, "HEAD"])
    yield* Effect.addFinalizer(() => cleanupWorktree(tmp.path, worktreePath))
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      expect(yield* snapshot.track()).toBeTruthy()
    }).pipe(provideInstance(tmp.path))
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      const worktreeFile = fwd(worktreePath, "worktree.txt")
      yield* write(worktreeFile, "worktree content")
      expect((yield* snapshot.patch(before!)).files).toContain(worktreeFile)
    }).pipe(provideInstance(worktreePath))
  }),
)

it.live(
  "revert only removes files in invoking worktree",
  Effect.gen(function* () {
    const tmp = yield* bootstrapScoped()
    const worktreePath = `${tmp.path}-worktree`
    const primaryFile = `${tmp.path}/worktree.txt`
    yield* exec(tmp.path, ["git", "worktree", "add", worktreePath, "HEAD"])
    yield* Effect.addFinalizer(() => cleanupWorktree(tmp.path, worktreePath, [primaryFile]))
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      expect(yield* snapshot.track()).toBeTruthy()
    }).pipe(provideInstance(tmp.path))
    yield* write(primaryFile, "primary content")
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      const worktreeFile = fwd(worktreePath, "worktree.txt")
      yield* write(worktreeFile, "worktree content")
      const patch = yield* snapshot.patch(before!)
      yield* snapshot.revert([patch])
      expect(yield* exists(worktreeFile)).toBe(false)
    }).pipe(provideInstance(worktreePath))
    expect(yield* readText(primaryFile)).toBe("primary content")
  }),
)

it.live(
  "diff reports worktree-only/shared edits and ignores primary-only",
  Effect.gen(function* () {
    const tmp = yield* bootstrapScoped()
    const worktreePath = `${tmp.path}-worktree`
    yield* exec(tmp.path, ["git", "worktree", "add", worktreePath, "HEAD"])
    yield* Effect.addFinalizer(() =>
      cleanupWorktree(tmp.path, worktreePath, [`${tmp.path}/shared.txt`, `${tmp.path}/primary-only.txt`]),
    )
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      expect(yield* snapshot.track()).toBeTruthy()
    }).pipe(provideInstance(tmp.path))
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      yield* write(`${worktreePath}/worktree-only.txt`, "worktree diff content")
      yield* write(`${worktreePath}/shared.txt`, "worktree edit")
      yield* write(`${tmp.path}/shared.txt`, "primary edit")
      yield* write(`${tmp.path}/primary-only.txt`, "primary change")
      const diff = yield* snapshot.diff(before!)
      expect(diff).toContain("worktree-only.txt")
      expect(diff).toContain("shared.txt")
      expect(diff).not.toContain("primary-only.txt")
    }).pipe(provideInstance(worktreePath))
  }),
)

it.instance(
  "track with no changes returns same hash",
  withTrackedSnapshot(({ snapshot, before }) =>
    Effect.gen(function* () {
      expect(yield* snapshot.track()).toBe(before)
      expect(yield* snapshot.track()).toBe(before)
    }),
  ),
  { git: true },
)

it.instance(
  "diff function with various changes",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* rm(`${tmp.path}/a.txt`)
      yield* write(`${tmp.path}/new.txt`, "new content")
      yield* write(`${tmp.path}/b.txt`, "modified content")
      const diff = yield* snapshot.diff(before)
      expect(diff).toContain("a.txt")
      expect(diff).toContain("b.txt")
      expect(diff).toContain("new.txt")
    }),
  ),
  { git: true },
)

it.instance(
  "restore function",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* rm(`${tmp.path}/a.txt`)
      yield* write(`${tmp.path}/new.txt`, "new content")
      yield* write(`${tmp.path}/b.txt`, "modified")
      yield* snapshot.restore({ snapshot: before, patches: [yield* snapshot.patch(before)] }, ["a.txt", "b.txt"])
      expect(yield* exists(`${tmp.path}/a.txt`)).toBe(true)
      expect(yield* readText(`${tmp.path}/a.txt`)).toBe(tmp.extra.aContent)
      expect(yield* exists(`${tmp.path}/new.txt`)).toBe(true)
      expect(yield* readText(`${tmp.path}/b.txt`)).toBe(tmp.extra.bContent)
    }),
  ),
  { git: true },
)

it.instance(
  "revert should not delete files that existed but were deleted in snapshot",
  Effect.gen(function* () {
    const tmp = yield* bootstrap()
    const snapshot = yield* Snapshot.Service
    const snapshot1 = yield* snapshot.track()
    expect(snapshot1).toBeTruthy()
    yield* rm(`${tmp.path}/a.txt`)
    const snapshot2 = yield* snapshot.track()
    expect(snapshot2).toBeTruthy()
    yield* write(`${tmp.path}/a.txt`, "recreated content")
    const patch = yield* snapshot.patch(snapshot2!)
    expect(patch.files).toContain(fwd(tmp.path, "a.txt"))
    yield* snapshot.revert([patch])
    expect(yield* exists(`${tmp.path}/a.txt`)).toBe(false)
  }),
  { git: true },
)

it.instance(
  "revert preserves file that existed in snapshot when deleted then recreated",
  Effect.gen(function* () {
    const tmp = yield* bootstrap()
    const snapshot = yield* Snapshot.Service
    yield* write(`${tmp.path}/existing.txt`, "original content")
    const hash = yield* snapshot.track()
    expect(hash).toBeTruthy()
    yield* rm(`${tmp.path}/existing.txt`)
    yield* write(`${tmp.path}/existing.txt`, "recreated")
    yield* write(`${tmp.path}/newfile.txt`, "new")
    const patch = yield* snapshot.patch(hash!)
    expect(patch.files).toContain(fwd(tmp.path, "existing.txt"))
    expect(patch.files).toContain(fwd(tmp.path, "newfile.txt"))
    yield* snapshot.revert([patch])
    expect(yield* exists(`${tmp.path}/newfile.txt`)).toBe(false)
    expect(yield* exists(`${tmp.path}/existing.txt`)).toBe(true)
    expect(yield* readText(`${tmp.path}/existing.txt`)).toBe("original content")
  }),
  { git: true },
)

it.instance(
  "diffFull sets status based on git change type",
  Effect.gen(function* () {
    const tmp = yield* bootstrap()
    const snapshot = yield* Snapshot.Service
    yield* write(`${tmp.path}/grow.txt`, "one\n")
    yield* write(`${tmp.path}/trim.txt`, "line1\nline2\n")
    yield* write(`${tmp.path}/delete.txt`, "gone")
    const before = yield* snapshot.track()
    expect(before).toBeTruthy()
    yield* write(`${tmp.path}/grow.txt`, "one\ntwo\n")
    yield* write(`${tmp.path}/trim.txt`, "line1\n")
    yield* rm(`${tmp.path}/delete.txt`)
    yield* write(`${tmp.path}/added.txt`, "new")
    const after = yield* snapshot.track()
    expect(after).toBeTruthy()
    const diffs = yield* snapshot.diffFull(before!, after!)
    expect(diffs.length).toBe(4)
    expect(diffs.find((d) => d.file === "added.txt")!.status).toBe("added")
    expect(diffs.find((d) => d.file === "delete.txt")!.status).toBe("deleted")
    const grow = diffs.find((d) => d.file === "grow.txt")!
    expect(grow.status).toBe("modified")
    expect(grow.additions).toBeGreaterThan(0)
    expect(grow.deletions).toBe(0)
    const trim = diffs.find((d) => d.file === "trim.txt")!
    expect(trim.status).toBe("modified")
    expect(trim.additions).toBe(0)
    expect(trim.deletions).toBeGreaterThan(0)
  }),
  { git: true },
)

it.instance(
  "diffFull with new file additions",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* write(`${tmp.path}/new.txt`, "new content")
      const after = yield* snapshot.track()
      expect(after).toBeTruthy()
      const diffs = yield* snapshot.diffFull(before, after!)
      expect(diffs.length).toBe(1)
      expect(diffs[0].file).toBe("new.txt")
      expect(diffs[0].patch).toContain("+new content")
      expect(diffs[0].additions).toBe(1)
      expect(diffs[0].deletions).toBe(0)
    }),
  ),
  { git: true },
)

it.instance(
  "diffFull with a large interleaved mixed diff",
  Effect.gen(function* () {
    const tmp = yield* bootstrap()
    const snapshot = yield* Snapshot.Service
    const ids = Array.from({ length: MIXED_BATCH_GROUP_COUNT }, (_, i) => i.toString().padStart(3, "0"))
    const mod = ids.map((id) => fwd(tmp.path, "mix", `${id}-mod.txt`))
    const del = ids.map((id) => fwd(tmp.path, "mix", `${id}-del.txt`))
    const add = ids.map((id) => fwd(tmp.path, "mix", `${id}-add.txt`))
    const bin = ids.map((id) => fwd(tmp.path, "mix", `${id}-bin.bin`))
    yield* mkdirp(`${tmp.path}/mix`)
    yield* Effect.all(
      [
        ...mod.map((file, i) => write(file, `before-${ids[i]}-é\n🙂\nline`)),
        ...del.map((file, i) => write(file, `gone-${ids[i]}\n你好`)),
        ...bin.map((file, i) => write(file, new Uint8Array([0, i, 255, i % 251]))),
      ],
      { concurrency: "unbounded" },
    )
    const before = yield* snapshot.track()
    expect(before).toBeTruthy()
    yield* Effect.all(
      [
        ...mod.map((file, i) => write(file, `after-${ids[i]}-é\n🚀\nline`)),
        ...add.map((file, i) => write(file, `new-${ids[i]}\nこんにちは`)),
        ...bin.map((file, i) => write(file, new Uint8Array([9, i, 8, i % 251]))),
        ...del.map((file) => rm(file)),
      ],
      { concurrency: "unbounded" },
    )
    const after = yield* snapshot.track()
    expect(after).toBeTruthy()
    const diffs = yield* snapshot.diffFull(before!, after!)
    expect(diffs).toHaveLength(ids.length * 4)
    const map = new Map(diffs.map((item) => [item.file, item]))
    for (let i = 0; i < ids.length; i++) {
      const m = map.get(fwd("mix", `${ids[i]}-mod.txt`))
      expect(m).toBeDefined()
      expect(m!.patch).toContain(`-before-${ids[i]}-é`)
      expect(m!.patch).toContain(`+after-${ids[i]}-é`)
      expect(m!.status).toBe("modified")
      const d = map.get(fwd("mix", `${ids[i]}-del.txt`))
      expect(d).toBeDefined()
      expect(d!.patch).toContain(`-gone-${ids[i]}`)
      expect(d!.status).toBe("deleted")
      const a = map.get(fwd("mix", `${ids[i]}-add.txt`))
      expect(a).toBeDefined()
      expect(a!.patch).toContain(`+new-${ids[i]}`)
      expect(a!.status).toBe("added")
      const b = map.get(fwd("mix", `${ids[i]}-bin.bin`))
      expect(b).toBeDefined()
      expect(b!.patch).toBe("")
      expect(b!.additions).toBe(0)
      expect(b!.deletions).toBe(0)
      expect(b!.status).toBe("modified")
    }
  }),
  { git: true },
)

it.instance(
  "diffFull preserves git diff order across batch boundaries",
  Effect.gen(function* () {
    const tmp = yield* bootstrap()
    const snapshot = yield* Snapshot.Service
    const ids = Array.from({ length: OVER_BATCH_COUNT }, (_, i) => i.toString().padStart(3, "0"))
    yield* mkdirp(`${tmp.path}/order`)
    yield* Effect.all(
      ids.map((id) => write(`${tmp.path}/order/${id}.txt`, `before-${id}`)),
      { concurrency: "unbounded" },
    )
    const before = yield* snapshot.track()
    expect(before).toBeTruthy()
    yield* Effect.all(
      ids.map((id) => write(`${tmp.path}/order/${id}.txt`, `after-${id}`)),
      { concurrency: "unbounded" },
    )
    const after = yield* snapshot.track()
    expect(after).toBeTruthy()
    expect((yield* snapshot.diffFull(before!, after!)).map((item) => item.file)).toEqual(
      ids.map((id) => `order/${id}.txt`),
    )
  }),
  { git: true },
)

it.instance(
  "diffFull with file modifications",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* write(`${tmp.path}/b.txt`, "modified content")
      const after = yield* snapshot.track()
      expect(after).toBeTruthy()
      const diffs = yield* snapshot.diffFull(before, after!)
      expect(diffs.length).toBe(1)
      expect(diffs[0].file).toBe("b.txt")
      expect(diffs[0].patch).toContain(`-${tmp.extra.bContent}`)
      expect(diffs[0].patch).toContain("+modified content")
      expect(diffs[0].additions).toBeGreaterThan(0)
      expect(diffs[0].deletions).toBeGreaterThan(0)
    }),
  ),
  { git: true },
)

it.instance(
  "diffFull with file deletions",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* rm(`${tmp.path}/a.txt`)
      const after = yield* snapshot.track()
      expect(after).toBeTruthy()
      const diffs = yield* snapshot.diffFull(before, after!)
      expect(diffs.length).toBe(1)
      expect(diffs[0].file).toBe("a.txt")
      expect(diffs[0].patch).toContain(`-${tmp.extra.aContent}`)
      expect(diffs[0].additions).toBe(0)
      expect(diffs[0].deletions).toBe(1)
    }),
  ),
  { git: true },
)

it.instance(
  "diffFull with multiple line additions",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* write(`${tmp.path}/multi.txt`, "line1\nline2\nline3")
      const after = yield* snapshot.track()
      expect(after).toBeTruthy()
      const diffs = yield* snapshot.diffFull(before, after!)
      expect(diffs.length).toBe(1)
      expect(diffs[0].file).toBe("multi.txt")
      expect(diffs[0].patch).toContain("+line1")
      expect(diffs[0].patch).toContain("+line3")
      expect(diffs[0].additions).toBe(3)
      expect(diffs[0].deletions).toBe(0)
    }),
  ),
  { git: true },
)

it.instance(
  "diffFull with addition and deletion",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* write(`${tmp.path}/added.txt`, "added content")
      yield* rm(`${tmp.path}/a.txt`)
      const after = yield* snapshot.track()
      expect(after).toBeTruthy()
      const diffs = yield* snapshot.diffFull(before, after!)
      expect(diffs.length).toBe(2)
      const added = diffs.find((d) => d.file === "added.txt")!
      expect(added.patch).toContain("+added content")
      expect(added.additions).toBe(1)
      expect(added.deletions).toBe(0)
      const removed = diffs.find((d) => d.file === "a.txt")!
      expect(removed.patch).toContain(`-${tmp.extra.aContent}`)
      expect(removed.additions).toBe(0)
      expect(removed.deletions).toBe(1)
    }),
  ),
  { git: true },
)

it.instance(
  "diffFull with multiple additions and deletions",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* write(`${tmp.path}/multi1.txt`, "line1\nline2\nline3")
      yield* write(`${tmp.path}/multi2.txt`, "single line")
      yield* rm(`${tmp.path}/a.txt`)
      yield* rm(`${tmp.path}/b.txt`)
      const after = yield* snapshot.track()
      expect(after).toBeTruthy()
      const diffs = yield* snapshot.diffFull(before, after!)
      expect(diffs.length).toBe(4)
      expect(diffs.find((d) => d.file === "multi1.txt")!.additions).toBe(3)
      expect(diffs.find((d) => d.file === "multi1.txt")!.deletions).toBe(0)
      expect(diffs.find((d) => d.file === "multi2.txt")!.additions).toBe(1)
      expect(diffs.find((d) => d.file === "multi2.txt")!.deletions).toBe(0)
      expect(diffs.find((d) => d.file === "a.txt")!.additions).toBe(0)
      expect(diffs.find((d) => d.file === "a.txt")!.deletions).toBe(1)
      expect(diffs.find((d) => d.file === "b.txt")!.additions).toBe(0)
      expect(diffs.find((d) => d.file === "b.txt")!.deletions).toBe(1)
    }),
  ),
  { git: true },
)

it.instance(
  "diffFull with no changes",
  withTrackedSnapshot(({ snapshot, before }) =>
    Effect.gen(function* () {
      const after = yield* snapshot.track()
      expect(after).toBeTruthy()
      expect((yield* snapshot.diffFull(before, after!)).length).toBe(0)
    }),
  ),
  { git: true },
)

it.instance(
  "diffFull with binary file changes",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* write(`${tmp.path}/binary.bin`, new Uint8Array([0x00, 0x01, 0x02, 0x03]))
      const after = yield* snapshot.track()
      expect(after).toBeTruthy()
      const diffs = yield* snapshot.diffFull(before, after!)
      expect(diffs.length).toBe(1)
      expect(diffs[0].file).toBe("binary.bin")
      expect(diffs[0].patch).toBe("")
    }),
  ),
  { git: true },
)

it.instance(
  "diffFull with whitespace changes",
  Effect.gen(function* () {
    const tmp = yield* bootstrap()
    const snapshot = yield* Snapshot.Service
    yield* write(`${tmp.path}/whitespace.txt`, "line1\nline2")
    const before = yield* snapshot.track()
    expect(before).toBeTruthy()
    yield* write(`${tmp.path}/whitespace.txt`, "line1\n\nline2\n")
    const after = yield* snapshot.track()
    expect(after).toBeTruthy()
    const diffs = yield* snapshot.diffFull(before!, after!)
    expect(diffs.length).toBe(1)
    expect(diffs[0].file).toBe("whitespace.txt")
    expect(diffs[0].additions).toBeGreaterThan(0)
  }),
  { git: true },
)

it.instance(
  "revert with overlapping files across patches uses first patch hash",
  Effect.gen(function* () {
    const tmp = yield* bootstrap()
    const snapshot = yield* Snapshot.Service
    yield* write(`${tmp.path}/shared.txt`, "v1")
    const snap1 = yield* snapshot.track()
    expect(snap1).toBeTruthy()
    yield* write(`${tmp.path}/shared.txt`, "v2")
    const snap2 = yield* snapshot.track()
    expect(snap2).toBeTruthy()
    yield* write(`${tmp.path}/shared.txt`, "v3")
    const patch1 = yield* snapshot.patch(snap1!)
    const patch2 = yield* snapshot.patch(snap2!)
    expect(patch1.files).toContain(fwd(tmp.path, "shared.txt"))
    expect(patch2.files).toContain(fwd(tmp.path, "shared.txt"))
    yield* snapshot.revert([patch1, patch2])
    expect(yield* readText(`${tmp.path}/shared.txt`)).toBe("v1")
  }),
  { git: true },
)

it.instance(
  "revert preserves patch order when the same hash appears again",
  Effect.gen(function* () {
    const tmp = yield* bootstrap()
    const snapshot = yield* Snapshot.Service
    yield* mkdirp(`${tmp.path}/foo`)
    yield* write(`${tmp.path}/foo/bar`, "v1")
    yield* write(`${tmp.path}/a.txt`, "v1")
    const snap1 = yield* snapshot.track()
    expect(snap1).toBeTruthy()
    yield* rm(`${tmp.path}/foo`)
    yield* write(`${tmp.path}/foo`, "v2")
    yield* write(`${tmp.path}/a.txt`, "v2")
    const snap2 = yield* snapshot.track()
    expect(snap2).toBeTruthy()
    yield* rm(`${tmp.path}/foo`)
    yield* write(`${tmp.path}/a.txt`, "v3")
    yield* snapshot.revert([
      { hash: snap1!, files: [fwd(tmp.path, "a.txt")] },
      { hash: snap2!, files: [fwd(tmp.path, "foo")] },
      { hash: snap1!, files: [fwd(tmp.path, "foo", "bar")] },
    ])
    expect(yield* readText(`${tmp.path}/a.txt`)).toBe("v1")
    expect((yield* Effect.promise(() => fs.stat(`${tmp.path}/foo`))).isDirectory()).toBe(true)
    expect(yield* readText(`${tmp.path}/foo/bar`)).toBe("v1")
  }),
  { git: true },
)

it.instance(
  "revert handles large mixed batches across chunk boundaries",
  Effect.gen(function* () {
    const tmp = yield* bootstrap()
    const snapshot = yield* Snapshot.Service
    const base = Array.from({ length: OVER_BATCH_COUNT }, (_, i) => fwd(tmp.path, "batch", `${i}.txt`))
    const fresh = [fwd(tmp.path, "fresh", "0.txt")]
    yield* mkdirp(`${tmp.path}/batch`)
    yield* mkdirp(`${tmp.path}/fresh`)
    yield* Effect.all(
      base.map((file, i) => write(file, `base-${i}`)),
      { concurrency: "unbounded" },
    )
    const snap = yield* snapshot.track()
    expect(snap).toBeTruthy()
    yield* Effect.all(
      [...base.map((file, i) => write(file, `next-${i}`)), ...fresh.map((file, i) => write(file, `fresh-${i}`))],
      { concurrency: "unbounded" },
    )
    const patch = yield* snapshot.patch(snap!)
    expect(patch.files.length).toBe(base.length + fresh.length)
    yield* snapshot.revert([patch])
    for (let i = 0; i < base.length; i++) expect(yield* readText(base[i])).toBe(`base-${i}`)
    for (const file of fresh) expect(yield* exists(file)).toBe(false)
  }),
  { git: true },
)

// --- Snapshot durability -----------------------------------------------------
// Snapshots used to be bare `write-tree` results with nothing referencing them,
// so the hourly `git gc --prune=7.days` collected them. A revert against a
// collected snapshot could not read the tree, read that as "the file was not in
// this snapshot", and deleted the user's real file.

const shadowGitdirFor = (worktree: string) =>
  Effect.promise(async () => {
    const root = path.join(Global.Path.data, "snapshot")
    const projects = await fs.readdir(root, { withFileTypes: true }).catch(() => [])
    for (const project of projects) {
      if (!project.isDirectory()) continue
      const dir = path.join(root, project.name, Hash.fast(worktree))
      if (
        await fs
          .stat(dir)
          .then(() => true)
          .catch(() => false)
      )
        return dir
    }
    return undefined
  })

it.instance(
  "a snapshot survives an aggressive gc of the shadow repo",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      const gitdir = yield* shadowGitdirFor(tmp.path)
      expect(gitdir).toBeTruthy()

      // Take a later snapshot first. git's index carries a cache-tree extension
      // naming the most recent write-tree result, which keeps that one tree
      // reachable; only an OLDER snapshot is genuinely unreferenced, and an
      // older snapshot is exactly what a week-old session reverts to.
      yield* write(`${tmp.path}/later.txt`, "LATER")
      const after = yield* snapshot.track()
      expect(after).not.toBe(before)

      // Far more aggressive than the scheduled 7-day prune: anything the repo
      // does not reference is collected immediately.
      yield* exec(tmp.path, ["git", "--git-dir", gitdir!, "gc", "--prune=now"])

      const tree = yield* Effect.promise(async () => {
        const proc = Bun.spawn(["git", "--git-dir", gitdir!, "cat-file", "-e", `${before}^{tree}`], {
          stdout: "ignore",
          stderr: "ignore",
        })
        return await proc.exited
      })
      expect(tree).toBe(0)

      // And the snapshot is still functionally usable, not merely present.
      yield* write(`${tmp.path}/new.txt`, "NEW")
      const patch = yield* snapshot.patch(before)
      yield* snapshot.revert([patch])
      expect(yield* exists(`${tmp.path}/new.txt`)).toBe(false)
      expect(yield* exists(`${tmp.path}/a.txt`)).toBe(true)
    }),
  ),
  { git: true },
)

// Git takes a file for unchanged by its time and size alone once it is older than the index.
const committed = Effect.fnUntraced(function* (dir: string, files: Record<string, string>) {
  const past = new Date(Date.now() - 60_000)
  yield* Effect.forEach(Object.entries(files), ([name, text]) =>
    write(path.join(dir, name), text).pipe(
      Effect.andThen(Effect.promise(() => fs.utimes(path.join(dir, name), past, past))),
    ),
  )
  yield* exec(dir, ["git", "add", "--force", "."])
  yield* exec(dir, ["git", "commit", "-qm", "files"])
})

for (const turns of ["true", "input"])
  it.instance(
    `keeps the line ends on disk where the project's git turns them (core.autocrlf=${turns})`,
    Effect.gen(function* () {
      const dir = (yield* TestInstance).directory
      const files = {
        ".gitignore": "built/\n",
        "a.txt": "one\r\ntwo\r\nthree\r\n",
        "gone ü.txt": "one\r\ntwo",
        "mixed.txt": "one\r\ntwo\n",
        "plain.txt": "one\ntwo\n",
        "built/kept.txt": "one\r\n",
        // Too large for a snapshot of its own, but the project's git has it already.
        "long.txt": "long\r\n".repeat(400_000),
      }
      yield* exec(dir, ["git", "config", "core.autocrlf", turns])
      yield* exec(dir, ["git", "config", "core.safecrlf", "false"])
      yield* committed(dir, files)
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      yield* write(path.join(dir, "a.txt"), "one\r\nTWO\r\nthree\r\n")
      yield* Effect.forEach(["gone ü.txt", "mixed.txt", "plain.txt", "long.txt", ".gitignore"], (name) =>
        rm(path.join(dir, name)),
      )
      const after = yield* snapshot.track()
      const diffs = yield* snapshot.diffFull(before!, after!)
      expect(diffs.find((item) => item.file === "a.txt")).toMatchObject({ additions: 1, deletions: 1 })
      // Committed although it is ignored: the turn did not make it, so nothing takes it away.
      expect(diffs.map((item) => item.file)).not.toContain("built/kept.txt")
      yield* snapshot.revert([yield* snapshot.patch(before!)])
      for (const [name, text] of Object.entries(files))
        expect({ name, same: (yield* readText(path.join(dir, name))) === text }).toEqual({ name, same: true })
    }),
    { git: true },
  )

it.instance(
  "a file whose line ends cannot be read again keeps no other file out of a snapshot",
  Effect.gen(function* () {
    const dir = (yield* TestInstance).directory
    yield* exec(dir, ["git", "config", "core.autocrlf", "true"])
    yield* exec(dir, ["git", "config", "core.safecrlf", "false"])
    yield* committed(dir, { ".gitattributes": "held.txt filter=gone\n", "held.txt": "one\r\n", "a.txt": "one\r\n" })
    const config = path.join(yield* scopedGitTmpdir(), "gitconfig")
    yield* write(config, '[filter "gone"]\n\tclean = no-such-program\n\trequired = true\n')
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      yield* write(path.join(dir, "new.txt"), "new\n")
      yield* rm(path.join(dir, "a.txt"))
      const patch = yield* snapshot.patch(before!)
      expect(patch.files.toSorted()).toEqual(["a.txt", "new.txt"].map((name) => fwd(dir, name)))
      yield* snapshot.revert([patch])
      expect(yield* exists(path.join(dir, "a.txt"))).toBe(true)
      expect(yield* exists(path.join(dir, "new.txt"))).toBe(false)
    }).pipe((self) => withGitConfigGlobal(config, self))
  }),
  { git: true },
)

it.instance(
  "a first snapshot that was cut off is made again",
  withTrackedSnapshot(({ tmp, snapshot }) =>
    Effect.gen(function* () {
      yield* committed(tmp.path, { ".gitignore": "built/\n", "built/kept.txt": "kept\n" })
      const gitdir = (yield* shadowGitdirFor(tmp.path))!
      yield* rm(path.join(gitdir, "index"))
      yield* write(path.join(gitdir, "index-cut-off"), "part of an index")
      const before = yield* snapshot.track()
      yield* rm(path.join(tmp.path, "built/kept.txt"))
      yield* rm(path.join(tmp.path, ".gitignore"))
      yield* snapshot.revert([yield* snapshot.patch(before!)])
      expect(yield* readText(path.join(tmp.path, "built/kept.txt"))).toBe("kept\n")
    }),
  ),
  { git: true },
)

it.instance(
  "an undo keeps the files a step uncovered in .gitignore",
  withTrackedSnapshot(({ tmp, snapshot }) =>
    Effect.gen(function* () {
      const mine = { ".env": "KEY=1\n", "sub/.env": "KEY=2\n", "sub/#notes": "mine\n", "z.log": "mine\n" }
      const rules = { ".gitignore": ".env\n*.log\n", "sub/.gitignore": "#notes\n\\#notes\n" }
      for (const [name, text] of Object.entries({ ...mine, ...rules })) yield* write(path.join(tmp.path, name), text)
      const before = yield* snapshot.track()
      yield* rm(path.join(tmp.path, "sub/.gitignore"))
      yield* write(path.join(tmp.path, ".gitignore"), "\n")
      yield* write(path.join(tmp.path, "made.txt"), "made\n")
      yield* write(path.join(tmp.path, "sub/made.txt"), "made\n")
      const patch = yield* snapshot.patch(before!)
      expect(patch.files).toContain(fwd(tmp.path, "sub/.env"))
      const undone = yield* snapshot.undo([patch])
      expect(undone.uncovered).toBeFalsy()
      for (const [name, text] of Object.entries({ ...mine, ...rules }))
        expect(yield* readText(path.join(tmp.path, name))).toBe(text)
      for (const name of ["made.txt", "sub/made.txt"]) expect(yield* exists(path.join(tmp.path, name))).toBe(false)
      // Taking the undo back leaves them alone as well.
      yield* snapshot.restore({ ...undone, snapshot: undone.snapshot!, patches: [patch] })
      expect(yield* readText(path.join(tmp.path, ".gitignore"))).toBe("\n")
      expect(yield* readText(path.join(tmp.path, "made.txt"))).toBe("made\n")
      for (const [name, text] of Object.entries(mine)) expect(yield* readText(path.join(tmp.path, name))).toBe(text)
      // Nor does a further undo that leaves the rules alone, as a person changed them since.
      const again = yield* snapshot.undo([patch])
      yield* write(path.join(tmp.path, ".gitignore"), ".env\n*.log\nmore\n")
      yield* snapshot.undo([patch], { ...again, snapshot: again.snapshot!, patches: [patch] })
      expect(yield* readText(path.join(tmp.path, ".gitignore"))).toBe(".env\n*.log\nmore\n")
      expect(yield* exists(path.join(tmp.path, "made.txt"))).toBe(false)
      for (const [name, text] of Object.entries(mine)) expect(yield* readText(path.join(tmp.path, name))).toBe(text)
    }),
  ),
  { git: true },
)

it.instance(
  "an undo takes away what a step made, though a person has it ignored since",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      yield* write(path.join(tmp.path, "made/a.txt"), "made\n")
      const first = yield* snapshot.patch(before)
      yield* write(path.join(tmp.path, ".gitignore"), "made/\n")
      const middle = yield* snapshot.track()
      yield* write(path.join(tmp.path, ".gitignore"), "made/\n*.log\n")
      const second = yield* snapshot.patch(middle!)
      yield* snapshot.undo([first, second])
      expect(yield* exists(path.join(tmp.path, "made/a.txt"))).toBe(false)
      expect(yield* readText(path.join(tmp.path, ".gitignore"))).toBe("made/\n")
      const gitdir = (yield* shadowGitdirFor(tmp.path))!
      const left = yield* Effect.promise(() => fs.readdir(gitdir))
      expect(left.filter((name) => /^(?:rules|index)-/.test(name))).toEqual([])
    }),
  ),
  { git: true },
)

racedIt.instance(
  "a first snapshot does not replace the index another program made meanwhile",
  Effect.gen(function* () {
    const dir = (yield* TestInstance).directory
    yield* committed(dir, { "a.txt": "one\n" })
    yield* write(path.join(dir, "notes.txt"), "mine\n")
    yield* write(path.join(dir, "b.txt"), "two\n")
    yield* Effect.addFinalizer(() => Effect.sync(() => (staging.before = async () => {})))
    const listed: string[] = []
    staging.before = async () => {
      const gitdir = await Effect.runPromise(shadowGitdirFor(dir))
      const other = $`git --git-dir ${gitdir} --work-tree ${dir} ${listed.length ? "ls-files" : "add"} notes.txt`
      listed.push(await other.cwd(dir).text())
    }
    const snapshot = yield* Snapshot.Service
    const before = yield* snapshot.track()
    expect(listed).toEqual(["", "notes.txt\n"])
    yield* rm(path.join(dir, "a.txt"))
    yield* snapshot.revert([yield* snapshot.patch(before!)])
    for (const name of ["a.txt", "b.txt", "notes.txt"]) expect(yield* exists(path.join(dir, name))).toBe(true)
  }),
  { git: true },
)

it.instance(
  "in another work tree, only what a step changed is its change",
  Effect.gen(function* () {
    const dir = (yield* TestInstance).directory
    const files = { ".gitignore": "built/\n", "a.txt": "one\ntwo\n", "built/kept.txt": "kept\n" }
    yield* exec(dir, ["git", "config", "core.autocrlf", "false"])
    yield* committed(dir, files)
    const worktree = `${dir}-worktree`
    yield* exec(dir, ["git", "worktree", "add", worktree, "HEAD"])
    yield* Effect.addFinalizer(() => cleanupWorktree(dir, worktree))
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      yield* rm(path.join(worktree, ".gitignore"))
      yield* write(path.join(worktree, "a.txt"), "one\nTWO\n")
      const patch = yield* snapshot.patch(before!)
      expect(patch.files.toSorted()).toEqual([".gitignore", "a.txt"].map((name) => fwd(worktree, name)))
      yield* snapshot.revert([patch])
      for (const [name, text] of Object.entries(files)) expect(yield* readText(path.join(worktree, name))).toBe(text)
    }).pipe(provideInstance(worktree))
  }),
  { git: true },
)

const gitOutput = (gitdir: string, args: string[]) =>
  Effect.promise(async () => {
    const proc = Bun.spawn(["git", "--git-dir", gitdir, ...args], { stdout: "pipe", stderr: "ignore" })
    const [text, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
    return code === 0 ? text.trim() : undefined
  })

it.instance(
  "a new shadow repo carries the snapshot settings",
  withTrackedSnapshot(({ tmp }) =>
    Effect.gen(function* () {
      const gitdir = yield* shadowGitdirFor(tmp.path)
      expect(gitdir).toBeTruthy()
      const settings = yield* Effect.forEach(
        [
          "core.autocrlf",
          "core.longpaths",
          "core.symlinks",
          "core.fsmonitor",
          "feature.manyFiles",
          "index.version",
          "index.threads",
          "core.untrackedCache",
        ],
        (key) => gitOutput(gitdir!, ["config", "--get", key]).pipe(Effect.map((value) => [key, value] as const)),
      )
      expect(Object.fromEntries(settings)).toEqual({
        "core.autocrlf": "false",
        "core.longpaths": "true",
        "core.symlinks": "true",
        "core.fsmonitor": "false",
        "feature.manyFiles": "true",
        "index.version": "4",
        "index.threads": "true",
        "core.untrackedCache": "true",
      })
      // The settings sit beside what `git init` wrote rather than replacing it.
      expect(yield* gitOutput(gitdir!, ["config", "--get", "core.bare"])).toBe("false")
    }),
  ),
  { git: true },
)

it.instance(
  "an unchanged worktree keeps the anchor of its snapshot, and a changed one gets its own",
  withTrackedSnapshot(({ tmp, snapshot, before }) =>
    Effect.gen(function* () {
      const gitdir = yield* shadowGitdirFor(tmp.path)
      // Each database pins its snapshots under its own prefix below refs/vector/snapshot/.
      const anchor = (hash: string) =>
        gitOutput(gitdir!, ["for-each-ref", "--format=%(objectname)", `refs/vector/snapshot/*/${hash}`]).pipe(
          Effect.map((text) => text || undefined),
        )
      const first = yield* anchor(before)
      expect(first).toBeTruthy()

      expect(yield* snapshot.track()).toBe(before)
      expect(yield* anchor(before)).toBe(first)

      yield* write(`${tmp.path}/later.txt`, "LATER")
      const after = yield* snapshot.track()
      expect(after).not.toBe(before)
      expect(yield* anchor(after!)).toBeTruthy()
      expect(yield* gitOutput(gitdir!, ["rev-parse", `${(yield* anchor(after!))!}^{tree}`])).toBe(after)

      // Both trees stay reachable through their anchors.
      yield* exec(tmp.path, ["git", "--git-dir", gitdir!, "gc", "--prune=now"])
      expect(yield* gitOutput(gitdir!, ["cat-file", "-t", before])).toBe("tree")
      expect(yield* gitOutput(gitdir!, ["cat-file", "-t", after!])).toBe("tree")
    }),
  ),
  { git: true },
)

it.instance(
  "revert against an unreadable snapshot fails instead of deleting the file",
  withTrackedSnapshot(({ tmp, snapshot }) =>
    Effect.gen(function* () {
      yield* write(`${tmp.path}/precious.txt`, "USER WORK")

      // A hash the object store has never seen stands in for a collected
      // snapshot: from git's side both are simply unreadable.
      const missing = "0".repeat(40)
      const result = yield* Effect.exit(snapshot.revert([{ hash: missing, files: [fwd(tmp.path, "precious.txt")] }]))

      expect(result._tag).toBe("Failure")
      // The whole point: the file is still there and still has its contents.
      expect(yield* exists(`${tmp.path}/precious.txt`)).toBe(true)
      expect(yield* readText(`${tmp.path}/precious.txt`)).toBe("USER WORK")
    }),
  ),
  { git: true },
)

// Regression: with core.quotepath at its default, the batched ls-tree C-quoted
// non-ASCII names, so a multi-file revert saw "caf\303\251.txt" instead of
// café.txt, failed the membership test, and deleted the user's file as "not in
// the snapshot". Needs ≥2 files under one hash to take the batch path.
nonWindowsIt(
  "batched revert restores files with non-ASCII names instead of deleting them",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    yield* write(`${dir}/plain.txt`, "plain before")
    yield* exec(dir, ["git", "add", "."])
    yield* exec(dir, ["git", "commit", "-m", "init"])
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      yield* write(`${dir}/文書.txt`, "IRREPLACEABLE")
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      yield* write(`${dir}/plain.txt`, "plain after")
      yield* write(`${dir}/文書.txt`, "changed")
      const patch = yield* snapshot.patch(before!)
      expect(patch.files).toContain(fwd(dir, "文書.txt"))
      yield* snapshot.revert([patch])
      expect(yield* exists(`${dir}/文書.txt`)).toBe(true)
      expect(yield* readText(`${dir}/文書.txt`)).toBe("IRREPLACEABLE")
      expect(yield* readText(`${dir}/plain.txt`)).toBe("plain before")
    }).pipe(provideInstance(dir))
  }),
)

// Regression: rename detection collapsed a delete+create pair into a single
// destination-only entry, so reverting a rename deleted the new file and never
// restored the original — both halves of the user's work gone.
it.live(
  "reverting a rename restores the original file",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    yield* write(`${dir}/keep.txt`, "keep")
    yield* exec(dir, ["git", "add", "."])
    yield* exec(dir, ["git", "commit", "-m", "init"])
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      yield* write(`${dir}/notes.txt`, "IRREPLACEABLE UNCOMMITTED NOTES")
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      yield* Effect.promise(() => fs.rename(`${dir}/notes.txt`, `${dir}/renamed.txt`))
      const patch = yield* snapshot.patch(before!)
      expect(patch.files).toContain(fwd(dir, "notes.txt"))
      expect(patch.files).toContain(fwd(dir, "renamed.txt"))
      yield* snapshot.revert([patch])
      expect(yield* exists(`${dir}/notes.txt`)).toBe(true)
      expect(yield* readText(`${dir}/notes.txt`)).toBe("IRREPLACEABLE UNCOMMITTED NOTES")
      expect(yield* exists(`${dir}/renamed.txt`)).toBe(false)
    }).pipe(provideInstance(dir))
  }),
)

// Git reads ":" and "[" in a path argument as more than a name: a file called ":a.txt" was not found in the snapshot and
// deleted, and undoing "b[1].txt" wrote "b1.txt" too.
nonWindowsIt(
  "revert takes a name with a colon or brackets for that one file",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    yield* write(`${dir}/:a.txt`, "a0")
    yield* write(`${dir}/b[1].txt`, "b0")
    yield* write(`${dir}/b1.txt`, "other0")
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      yield* write(`${dir}/:a.txt`, "a1")
      yield* write(`${dir}/b[1].txt`, "b1")
      const patch = yield* snapshot.patch(before!)
      yield* write(`${dir}/b1.txt`, "by hand")
      yield* snapshot.revert([patch])
    }).pipe(provideInstance(dir))
    expect(yield* readText(`${dir}/:a.txt`)).toBe("a0")
    expect(yield* readText(`${dir}/b[1].txt`)).toBe("b0")
    expect(yield* readText(`${dir}/b1.txt`)).toBe("by hand")
  }),
)

// A hard link stands in for the disk that takes both spellings: one file under two names.
it.live(
  "two paths are one file when they differ in case alone and lead to the same one",
  Effect.gen(function* () {
    const dir = yield* scopedGitTmpdir()
    const at = (name: string) => path.join(dir, name)
    yield* write(at("readme.md"), "one")
    // Such a disk has this name already.
    yield* real(() => fs.link(at("readme.md"), at("README.md")).catch(() => undefined))
    yield* real(() => fs.link(at("readme.md"), at("copy.md")))
    expect(Snapshot.sameFile(at("README.md"), at("readme.md"))).toBe(true)
    expect(Snapshot.sameFile(at("copy.md"), at("readme.md"))).toBe(false)
    expect(Snapshot.sameFile(at("missing.md"), at("Missing.md"))).toBe(false)

    yield* write(at("plan.md"), "one")
    yield* write(at("PLAN.md"), "one")
    const plans = (yield* real(() => fs.readdir(dir))).filter((name) => name.toLowerCase() === "plan.md")
    expect(Snapshot.sameFile(at("plan.md"), at("PLAN.md"))).toBe(plans.length === 1)
  }),
)

// Where a disk takes upper and lower case for one name (macOS and Windows by default), both names are one file there.
for (const after of [true, false])
  it.live(
    `undo and restore keep a file deleted and made again in another case${after ? "" : ", also when the undo is an older one"}`,
    Effect.gen(function* () {
      const dir = yield* scopedGitTmpdir()
      const names = real(() => fs.readdir(dir)).pipe(Effect.map((all) => all.filter((name) => name !== ".git")))
      yield* write(`${dir}/readme.md`, "one")
      yield* Effect.gen(function* () {
        const snapshot = yield* Snapshot.Service
        const step = Effect.fnUntraced(function* (turn: Effect.Effect<unknown, unknown, FSUtil.Service>) {
          const before = yield* snapshot.track()
          yield* turn
          return yield* snapshot.patch(before!)
        })
        const patches = [yield* step(rm(`${dir}/readme.md`)), yield* step(write(`${dir}/README.md`, "two"))]
        expect(yield* names).toEqual(["README.md"])

        const undone = yield* snapshot.undo(patches)
        expect(yield* names).toEqual(["readme.md"])
        expect(yield* readText(`${dir}/readme.md`)).toBe("one")
        expect(undone.uncovered).toBeUndefined()

        const pending = { ...undone, snapshot: undone.snapshot!, patches, after: after ? undone.after : undefined }
        const changed = (yield* snapshot.changed(pending)).map((item) => item.file)
        if (after) expect(changed).toEqual([])
        yield* snapshot.restore(pending, changed)
        expect(yield* names).toEqual(["README.md"])
        expect(yield* readText(`${dir}/README.md`)).toBe("two")

        // One file from here on, not the same one twice.
        const next = yield* step(write(`${dir}/README.md`, "three"))
        expect(next.files.map((file) => path.basename(file))).toEqual(["README.md"])
      }).pipe(provideInstance(dir))
    }),
  )

// Undoes what `turn` changes in the folder, lets `since` change it further and takes the undo back.
const undoing = (turn: (dir: string) => Effect.Effect<unknown, unknown, FSUtil.Service>) =>
  Effect.gen(function* () {
    const { directory: dir } = yield* TestInstance
    const snapshot = yield* Snapshot.Service
    const before = yield* snapshot.track()
    if (!before) throw new Error("expected snapshot")
    yield* turn(dir)
    const patches = [yield* snapshot.patch(before)]
    const undone = yield* snapshot.undo(patches)
    if (!undone.snapshot || !undone.after) throw new Error("expected both snapshots")
    return { dir, snapshot, undo: { ...undone, snapshot: undone.snapshot, patches } }
  })

const real = <A>(run: () => Promise<A>) => Effect.promise(run)

it.instance(
  "a restore puts back files with any name, links and folders",
  Effect.gen(function* () {
    // Windows has no file with a quotation mark, a backslash, a colon or a tab in its name.
    const names = [
      "with space.txt",
      "café ü.txt",
      ...(process.platform === "win32"
        ? ["#hash.txt", "[one].txt"]
        : ['say "hi".txt', "back\\slash.txt", ":colon.txt", "tab\there.txt"]),
    ]
    const { directory } = yield* TestInstance
    yield* real(() => Promise.all(names.map((name) => Bun.write(path.join(directory, name), "old"))))
    yield* write(`${directory}/gone/deep/one.txt`, "one")
    yield* real(() => fs.symlink("a-target", path.join(directory, "link")))
    const { dir, snapshot, undo } = yield* undoing((dir) =>
      real(async () => {
        await Promise.all(names.map((name) => Bun.write(path.join(dir, name), "new")))
        await fs.rm(path.join(dir, "gone"), { recursive: true })
        await fs.rm(path.join(dir, "link"))
        await fs.symlink("b-target", path.join(dir, "link"))
        await fs.symlink("nowhere", path.join(dir, "made"))
      }),
    )
    const all = Effect.fnUntraced(function* () {
      return yield* real(() => Promise.all(names.map((name) => Bun.file(path.join(dir, name)).text())))
    })
    expect(yield* all()).toEqual(names.map(() => "old"))
    expect(yield* real(() => fs.readlink(path.join(dir, "link")))).toBe("a-target")
    expect(yield* snapshot.changed(undo)).toEqual([])

    // Every one of them is told apart by its exact name when it changes.
    yield* real(() => Promise.all(names.map((name) => Bun.write(path.join(dir, name), "by hand"))))
    yield* real(() => fs.rm(path.join(dir, "link")).then(() => fs.symlink("c-target", path.join(dir, "link"))))
    expect((yield* snapshot.changed(undo)).map((item) => item.file).sort()).toEqual([...names, "link"].sort())
    yield* snapshot.restore(undo, names.slice(1))
    expect(yield* all()).toEqual(names.map((_, index) => (index ? "new" : "by hand")))
    expect(yield* real(() => fs.readlink(path.join(dir, "link")))).toBe("c-target")
    expect(yield* real(() => fs.readlink(path.join(dir, "made")))).toBe("nowhere")
    expect(yield* exists(`${dir}/gone/deep/one.txt`)).toBe(false)
  }),
  { git: true },
)

it.instance(
  "a restore writes only the undo's own files, whatever its list names",
  Effect.gen(function* () {
    const { directory } = yield* TestInstance
    yield* write(`${directory}/own.txt`, "own0")
    yield* write(`${directory}/other.txt`, "other0")
    const { dir, snapshot, undo } = yield* undoing((dir) => write(`${dir}/own.txt`, "own1"))
    yield* write(`${dir}/other.txt`, "by hand")
    yield* write(`${dir}/new.txt`, "by hand")
    expect(yield* snapshot.changed(undo)).toEqual([])
    yield* snapshot.restore(undo, ["other.txt", "new.txt", "../outside.txt", path.join(dir, "other.txt"), ""])
    expect(yield* readText(`${dir}/own.txt`)).toBe("own1")
    expect(yield* readText(`${dir}/other.txt`)).toBe("by hand")
    expect(yield* readText(`${dir}/new.txt`)).toBe("by hand")
  }),
  { git: true },
)

it.instance(
  "a restore takes away no new file that stands where a file or a folder must be",
  Effect.gen(function* () {
    const { directory } = yield* TestInstance
    yield* write(`${directory}/one/inner.txt`, "inner")
    yield* write(`${directory}/two`, "a file")
    yield* write(`${directory}/three`, "a file")
    const { dir, snapshot, undo } = yield* undoing((dir) =>
      Effect.gen(function* () {
        yield* rm(`${dir}/one`)
        yield* write(`${dir}/one`, "now a file")
        yield* rm(`${dir}/two`)
        yield* write(`${dir}/two/inner.txt`, "now a folder")
        yield* rm(`${dir}/three`)
        yield* write(`${dir}/three/inner.txt`, "now a folder")
      }),
    )
    expect(yield* readText(`${dir}/one/inner.txt`)).toBe("inner")
    expect(yield* readText(`${dir}/two`)).toBe("a file")

    yield* write(`${dir}/one/new.txt`, "by hand")
    yield* write(`${dir}/three`, "by hand")
    expect(yield* snapshot.changed(undo)).toEqual([
      { file: "one", removed: false },
      { file: "three", removed: true },
      { file: "three/inner.txt", removed: false },
    ])
    yield* snapshot.restore(undo)
    expect(yield* readText(`${dir}/one/new.txt`)).toBe("by hand")
    expect(yield* readText(`${dir}/three`)).toBe("by hand")
    expect(yield* readText(`${dir}/two/inner.txt`)).toBe("now a folder")
  }),
  { git: true },
)

const treeOf = Effect.fnUntraced(function* (dir: string, hash: string) {
  const gitdir = yield* shadowGitdirFor(dir)
  return (yield* gitOutput(gitdir!, ["ls-tree", "-r", "--name-only", hash]))!.split("\n").filter(Boolean)
})

// The undo takes the ignore rule back with the rest, so a plain copy of the folder made after it would hold the file. No
// version from before the undo is kept of it, so a restore must neither delete nor write it.
it.instance(
  "a file the repository ignored when the undo ran is in no snapshot, and a restore leaves it alone",
  Effect.gen(function* () {
    const { dir, snapshot, undo } = yield* undoing((dir) =>
      Effect.gen(function* () {
        yield* write(`${dir}/notes.txt`, "notes")
        yield* write(`${dir}/.gitignore`, "secret.txt\n")
        yield* write(`${dir}/secret.txt`, "a key")
      }),
    )
    expect(yield* exists(`${dir}/.gitignore`)).toBe(false)
    expect(yield* readText(`${dir}/secret.txt`)).toBe("a key")
    expect(undo.uncovered).toBeUndefined()
    expect(yield* treeOf(dir, undo.after!)).toEqual([])
    yield* snapshot.restore(undo)
    expect(yield* readText(`${dir}/secret.txt`)).toBe("a key")
    expect(yield* readText(`${dir}/notes.txt`)).toBe("notes")
  }),
  { git: true },
)

it.instance(
  "an undo that takes away a file the repository ignores says that no snapshot holds it",
  Effect.gen(function* () {
    const { directory: dir } = yield* TestInstance
    const snapshot = yield* Snapshot.Service
    const before = yield* snapshot.track()
    yield* write(`${dir}/secret.txt`, "a key")
    const first = yield* snapshot.patch(before!)
    const between = yield* snapshot.track()
    yield* write(`${dir}/.gitignore`, "secret.txt\n")
    yield* write(`${dir}/secret.txt`, "another key")
    const patches = [first, yield* snapshot.patch(between!)]
    const undone = yield* snapshot.undo(patches)
    expect(yield* exists(`${dir}/secret.txt`)).toBe(false)
    expect(undone.uncovered).toBe(true)
    expect(yield* treeOf(dir, undone.snapshot!)).toEqual([".gitignore"])
    yield* snapshot.restore({ ...undone, snapshot: undone.snapshot!, patches })
    expect(yield* readText(`${dir}/.gitignore`)).toBe("secret.txt\n")
  }),
  { git: true },
)

it.instance(
  "a file too large for a snapshot stays as it is through an undo and a restore",
  Effect.gen(function* () {
    const { directory } = yield* TestInstance
    const large = "x".repeat(3 * 1024 * 1024)
    yield* write(`${directory}/data.bin`, large)
    const { dir, snapshot, undo } = yield* undoing((dir) =>
      Effect.gen(function* () {
        yield* write(`${dir}/data.bin`, "small now")
        yield* write(`${dir}/a.txt`, "made")
      }),
    )
    expect(yield* readText(`${dir}/data.bin`)).toBe("small now")
    yield* write(`${dir}/data.bin`, large)
    expect(yield* treeOf(dir, undo.after!)).toEqual(["data.bin"])
    yield* snapshot.restore(undo)
    expect((yield* readText(`${dir}/data.bin`)).length).toBe(large.length)
    expect(yield* readText(`${dir}/a.txt`)).toBe("made")
  }),
  { git: true },
)

// An undo from before the tree after it was recorded. Which files changed since is not known, so every file it changed
// waits for the person.
it.instance(
  "a restore of an undo without a record of the folder after it writes only what its list names",
  Effect.gen(function* () {
    const { directory } = yield* TestInstance
    yield* write(`${directory}/a.txt`, "a0")
    yield* write(`${directory}/b.txt`, "b0")
    yield* write(`${directory}/other.txt`, "other0")
    yield* write(`${directory}/removed.txt`, "removed0")
    const { dir, snapshot, undo } = yield* undoing((dir) =>
      Effect.gen(function* () {
        yield* write(`${dir}/a.txt`, "a1")
        yield* write(`${dir}/b.txt`, "b1")
        yield* rm(`${dir}/removed.txt`)
      }),
    )
    const old = { snapshot: undo.snapshot, patches: undo.patches }
    yield* write(`${dir}/other.txt`, "by hand")
    expect(yield* snapshot.changed(old)).toEqual([
      { file: "a.txt", removed: false },
      { file: "b.txt", removed: false },
      { file: "removed.txt", removed: true },
    ])
    yield* snapshot.restore(old, ["a.txt", "removed.txt", "other.txt"])
    expect(yield* readText(`${dir}/a.txt`)).toBe("a1")
    expect(yield* readText(`${dir}/b.txt`)).toBe("b0")
    expect(yield* readText(`${dir}/other.txt`)).toBe("by hand")
    expect(yield* exists(`${dir}/removed.txt`)).toBe(false)
  }),
  { git: true },
)

it.instance(
  "a restore that cannot read one file changes none, and works when it is tried again",
  Effect.gen(function* () {
    const { directory } = yield* TestInstance
    yield* write(`${directory}/a.txt`, "a0")
    yield* write(`${directory}/b.txt`, "b0")
    yield* write(`${directory}/removed.txt`, "removed0")
    const { dir, snapshot, undo } = yield* undoing((dir) =>
      Effect.gen(function* () {
        yield* write(`${dir}/a.txt`, "a1")
        yield* write(`${dir}/b.txt`, "b1")
        yield* rm(`${dir}/removed.txt`)
      }),
    )
    // The stored text of one file is gone for a while.
    const gitdir = (yield* shadowGitdirFor(dir))!
    const blob = (yield* gitOutput(gitdir, ["rev-parse", `${undo.snapshot}:b.txt`]))!
    const object = path.join(gitdir, "objects", blob.slice(0, 2), blob.slice(2))
    yield* real(() => fs.rename(object, `${object}.away`))
    const failed = yield* Effect.flip(snapshot.restore(undo))
    expect(failed).toBeInstanceOf(Snapshot.SnapshotUnavailableError)
    expect(yield* readText(`${dir}/a.txt`)).toBe("a0")
    expect(yield* readText(`${dir}/b.txt`)).toBe("b0")
    expect(yield* readText(`${dir}/removed.txt`)).toBe("removed0")

    yield* real(() => fs.rename(`${object}.away`, object))
    expect(yield* snapshot.changed(undo)).toEqual([])
    yield* snapshot.restore(undo)
    expect(yield* readText(`${dir}/a.txt`)).toBe("a1")
    expect(yield* readText(`${dir}/b.txt`)).toBe("b1")
    expect(yield* exists(`${dir}/removed.txt`)).toBe(false)
  }),
  { git: true },
)

it.instance(
  "an undo whose snapshot is gone changes no file, also not those of the undo before it",
  Effect.gen(function* () {
    const { directory } = yield* TestInstance
    yield* write(`${directory}/a.txt`, "a0")
    const { dir, snapshot, undo } = yield* undoing((dir) => write(`${dir}/a.txt`, "a1"))
    const patches = [...undo.patches, { hash: "0".repeat(40), files: [fwd(dir, "b.txt")] }]
    yield* write(`${dir}/b.txt`, "by hand")
    expect(yield* Effect.flip(snapshot.undo(patches, undo))).toBeInstanceOf(Snapshot.SnapshotUnavailableError)
    expect(yield* readText(`${dir}/a.txt`)).toBe("a0")
    expect(yield* readText(`${dir}/b.txt`)).toBe("by hand")
  }),
  { git: true },
)

// With Vector Local off and a repository nobody trusts, whose own settings and those of one inside name programs.
nonWindowsIt("runs no program the repository or one inside it names", () =>
  Effect.gen(function* () {
    const place = yield* tmpdirScoped().pipe(Effect.provide(LayerNode.compile(CrossSpawnSpawner.node)))
    const ran = path.join(place, "ran")
    const root = yield* Effect.promise(() => repository(path.join(place, "repository")))
    yield* Effect.promise(async () => {
      const inner = await repository(path.join(root, "inner"))
      git(root, "add", "inner")
      git(root, "commit", "-qm", "inner")
      for (const folder of [root, inner]) {
        git(folder, "config", "core.fsmonitor", `echo ran >> '${ran}'; false`)
        git(folder, "config", "filter.x.clean", `echo ran >> '${ran}'; cat`)
        await fs.writeFile(path.join(folder, ".git", "info", "attributes"), "f filter=x\n")
        await fs.writeFile(path.join(folder, "f"), "1111\n")
      }
    })
    yield* Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const before = yield* snapshot.track()
      expect(before).toBeTruthy()
      yield* Effect.promise(() => fs.writeFile(path.join(root, "g"), "2222\n"))
      expect((yield* snapshot.patch(before!)).files).toEqual([fwd(root, "g")])
      expect(yield* snapshot.diff(before!)).toContain("+2222")
      const after = yield* snapshot.track()
      expect((yield* snapshot.diffFull(before!, after!)).map((item) => item.file)).toEqual(["g"])
    }).pipe(provideInstance(root))
    expect(yield* Effect.promise(() => Bun.file(ran).exists())).toBe(false)
  }),
)
