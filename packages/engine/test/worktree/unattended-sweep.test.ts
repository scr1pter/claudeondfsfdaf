import { afterEach, describe, expect } from "bun:test"
import { lstat, mkdir, readFile, rm, symlink, unlink, utimes, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect, Layer } from "effect"
import { inArray } from "drizzle-orm"
import { fetchRef } from "@vectordevai/core/everywhere/git"
import { UNATTENDED_KEY } from "@vectordevai/core/everywhere/frame"
import { branchFor } from "@vectordevai/core/everywhere/publish"
import { Database } from "@vectordevai/core/database/database"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Global } from "@vectordevai/core/global"
import { SessionTable } from "@vectordevai/core/session/sql"
import { createJobId } from "@vectordevai/schema/everywhere"
import { Config } from "../../src/config/config"
import { InstanceState } from "../../src/effect/instance-state"
import { Git } from "../../src/git"
import { InstanceBootstrap } from "../../src/project/bootstrap-service"
import { InstanceHooks } from "../../src/project/instance-hooks"
import { InstanceStore } from "../../src/project/instance-store"
import { Project } from "../../src/project/project"
import { Session } from "../../src/session/session"
import { SessionID } from "../../src/session/schema"
import { FileLock } from "../../src/tool/file-lock"
import { Worktree } from "../../src/worktree"
import { disposeAllInstances, provideInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

// EV-12: the 7-day sweep of Vector everywhere's job folders, against real git in a disposable repository whose hooks
// (as husky leaves them) each write a marker. Folder and session ages are set by hand; nothing else is stood in for.

const noopBootstrap = Layer.succeed(InstanceBootstrap.Service, InstanceBootstrap.Service.of({ run: Effect.void }))
const layer = LayerNode.compile(
  LayerNode.group([
    Worktree.node,
    FSUtil.node,
    Git.node,
    Project.node,
    InstanceStore.node,
    Session.node,
    Database.node,
    Config.node,
    InstanceHooks.node,
  ]),
  [[InstanceStore.bootstrapNode, noopBootstrap]],
)
const it = testEffect(layer)

const DAY = 24 * 60 * 60 * 1000
const present = (file: string) =>
  lstat(file).then(
    () => true,
    () => false,
  )

// The fixture's own git runs with hooks off, so only the positive control fires them.
const git = Effect.fn("UnattendedSweepTest.git")(function* (cwd: string, args: string[]) {
  const service = yield* Git.Service
  const result = yield* service.run(["-c", `core.hooksPath=${os.devNull}`, ...args], { cwd })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString("utf8"))
  return result.text().trim()
})

const fixture = Effect.fn("UnattendedSweepTest.fixture")(function* () {
  const ctx = yield* InstanceState.context
  const fs = yield* FSUtil.Service
  const markers = `${ctx.directory}-markers`
  const root = path.join(Global.Path.data, "everywhere-worktree", ctx.project.id)
  yield* Effect.addFinalizer(() =>
    Effect.promise(async () => {
      await rm(root, { recursive: true, force: true })
      await rm(markers, { recursive: true, force: true })
    }),
  )
  yield* fs.makeDirectory(markers, { recursive: true }).pipe(Effect.orDie)
  const hook = path.join(markers, "hook")
  yield* git(ctx.directory, ["config", "core.autocrlf", "false"])
  for (const name of ["reference-transaction", "post-checkout", "post-index-change"])
    yield* fs
      .writeWithDirs(
        path.join(ctx.directory, ".husky", name),
        `#!/bin/sh\necho "$0 $PWD" >> '${hook.replaceAll("\\", "/")}'\n`,
        0o755,
      )
      .pipe(Effect.orDie)
  yield* fs.writeWithDirs(path.join(ctx.directory, "a.txt"), "base\n").pipe(Effect.orDie)
  yield* git(ctx.directory, ["add", "."])
  yield* git(ctx.directory, ["commit", "-m", "base"])
  const base = yield* git(ctx.directory, ["rev-parse", "HEAD"])
  yield* git(ctx.directory, ["config", "core.hooksPath", ".husky"])
  return { ctx, root, hook, base, markers }
})

// A job's checkout made as the runner makes it: the fetched base, then createUnattended.
const made = Effect.fn("UnattendedSweepTest.made")(function* (base: string) {
  const ctx = yield* InstanceState.context
  const jid = createJobId(Date.now())
  yield* git(ctx.directory, ["update-ref", fetchRef(jid), base])
  const worktree = yield* Worktree.Service
  const result = yield* worktree.createUnattended({ directory: ctx.directory, jid, branch: branchFor(jid), base })
  return { jid, branch: result.branch, directory: result.directory }
})

// A session in `directory`, made there as any client makes one, then dated `age` ago.
const session = Effect.fn("UnattendedSweepTest.session")(function* (
  directory: string,
  input: { metadata?: Record<string, unknown>; parentID?: SessionID },
) {
  const sessions = yield* Session.Service
  return yield* sessions.create(input).pipe(provideInstance(directory))
})

const age = Effect.fn("UnattendedSweepTest.age")(function* (
  input: { folders?: string[]; sessions?: SessionID[] },
  ago: number,
) {
  const at = Date.now() - ago
  const database = yield* Database.Service
  if (input.sessions?.length)
    yield* database.db
      .update(SessionTable)
      .set({ time_updated: at })
      .where(inArray(SessionTable.id, input.sessions))
      .run()
      .pipe(Effect.orDie)
  yield* Effect.forEach(input.folders ?? [], (folder) => Effect.promise(() => utimes(folder, at / 1000, at / 1000)))
})

const sweep = () => Worktree.Service.use((service) => service.sweepUnattended(Date.now()))
const ref = Effect.fn("UnattendedSweepTest.ref")(function* (cwd: string, branch: string) {
  const service = yield* Git.Service
  return (yield* service.run(["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { cwd })).exitCode === 0
})
const registered = Effect.fn("UnattendedSweepTest.registered")(function* (cwd: string, directory: string) {
  const list = yield* git(cwd, ["worktree", "list", "--porcelain"])
  return list
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .some((line) => FileLock.key(line.slice("worktree ".length)) === FileLock.key(directory))
})
const sandboxed = Effect.fn("UnattendedSweepTest.sandboxed")(function* (directory: string) {
  const ctx = yield* InstanceState.context
  const project = yield* Project.Service
  return (yield* project.sandboxes(ctx.project.id)).some((item) => FileLock.key(item) === FileLock.key(directory))
})

// Gone entirely: the folder, git's registration, the job's branch and the sandbox.
const gone = Effect.fn("UnattendedSweepTest.gone")(function* (job: { directory: string; branch: string }) {
  const ctx = yield* InstanceState.context
  expect(yield* Effect.promise(() => present(job.directory))).toBe(false)
  expect(yield* registered(ctx.directory, job.directory)).toBe(false)
  expect(yield* ref(ctx.directory, job.branch)).toBe(false)
  expect(yield* sandboxed(job.directory)).toBe(false)
})
const kept = Effect.fn("UnattendedSweepTest.kept")(function* (job: { directory: string; branch: string }) {
  const ctx = yield* InstanceState.context
  expect(yield* Effect.promise(() => present(path.join(job.directory, "a.txt")))).toBe(true)
  expect(yield* registered(ctx.directory, job.directory)).toBe(true)
  expect(yield* ref(ctx.directory, job.branch)).toBe(true)
  expect(yield* sandboxed(job.directory)).toBe(true)
})

describe("Worktree.sweepUnattended", () => {
  afterEach(() => disposeAllInstances())

  it.instance(
    "removes an empty folder a failed reservation left",
    () =>
      Effect.gen(function* () {
        const f = yield* fixture()
        const jid = createJobId(Date.now())
        const folder = path.join(f.root, jid)
        yield* Effect.promise(() => mkdir(folder, { recursive: true }))
        yield* age({ folders: [folder] }, 8 * DAY)

        expect(yield* sweep()).toEqual([folder])
        expect(yield* Effect.promise(() => present(folder))).toBe(false)
        expect(yield* Effect.promise(() => present(f.root))).toBe(true)
      }),
    { git: true },
  )

  it.instance(
    "removes git's registration and the job's branch left with no sandbox",
    () =>
      Effect.gen(function* () {
        const f = yield* fixture()
        const jid = createJobId(Date.now())
        const branch = branchFor(jid)
        const folder = path.join(f.root, jid)
        // As a failed reset or HEAD check leaves it: worktree add ran, then nothing registered the sandbox.
        yield* Effect.promise(() => mkdir(folder, { recursive: true }))
        yield* git(f.ctx.directory, ["worktree", "add", "--no-checkout", "-b", branch, "--", folder, f.base])
        expect(yield* registered(f.ctx.directory, folder)).toBe(true)
        expect(yield* sandboxed(folder)).toBe(false)
        yield* age({ folders: [folder] }, 8 * DAY)

        expect(yield* sweep()).toEqual([folder])
        yield* gone({ directory: folder, branch })
      }),
    { git: true },
  )

  it.instance(
    "removes a made checkout no session was ever opened in, as a refused trust check leaves it",
    () =>
      Effect.gen(function* () {
        const f = yield* fixture()
        const job = yield* made(f.base)
        yield* kept(job)
        yield* age({ folders: [job.directory] }, 8 * DAY)

        expect((yield* sweep()).map((item) => FileLock.key(item))).toEqual([FileLock.key(job.directory)])
        yield* gone(job)
      }),
    { git: true },
  )

  it.instance(
    "keeps the job's reservation receipt, so a swept job id is refused again",
    () =>
      Effect.gen(function* () {
        const f = yield* fixture()
        const job = yield* made(f.base)
        const receipt = path.join(Global.Path.state, "everywhere-worktree-reservations", `${job.jid}.json`)
        const before = yield* Effect.promise(() => readFile(receipt, "utf8"))
        yield* age({ folders: [job.directory] }, 8 * DAY)

        expect((yield* sweep()).map((item) => FileLock.key(item))).toEqual([FileLock.key(job.directory)])
        yield* gone(job)
        expect(yield* Effect.promise(() => readFile(receipt, "utf8"))).toBe(before)
        const worktree = yield* Worktree.Service
        const error = yield* Effect.flip(
          worktree.createUnattended({ directory: f.ctx.directory, jid: job.jid, branch: job.branch, base: f.base }),
        )
        expect(error.message).toBe("This job's branch or folder is already reserved.")
        yield* gone(job)
      }),
    { git: true },
  )

  it.instance(
    "removes a finished job's checkout 8 days after its last change, with the sessions below its root",
    () =>
      Effect.gen(function* () {
        const f = yield* fixture()
        const job = yield* made(f.base)
        const root = yield* session(job.directory, {
          metadata: { [UNATTENDED_KEY]: { by: "everywhere", jid: job.jid } },
        })
        const child = yield* session(job.directory, { parentID: root.id })
        const grandchild = yield* session(job.directory, { parentID: child.id })
        yield* age({ folders: [job.directory], sessions: [root.id, child.id, grandchild.id] }, 8 * DAY)

        expect((yield* sweep()).map((item) => FileLock.key(item))).toEqual([FileLock.key(job.directory)])
        yield* gone(job)
      }),
    { git: true },
  )

  it.instance(
    "keeps a checkout whose folder or session changed 2 days ago",
    () =>
      Effect.gen(function* () {
        const f = yield* fixture()
        const recent = yield* made(f.base)
        yield* age({ folders: [recent.directory] }, 2 * DAY)
        const talked = yield* made(f.base)
        const root = yield* session(talked.directory, {
          metadata: { [UNATTENDED_KEY]: { by: "everywhere", jid: talked.jid } },
        })
        yield* age({ sessions: [root.id] }, 2 * DAY)
        yield* age({ folders: [talked.directory] }, 8 * DAY)
        // A reserved folder made just now: createUnattended may be filling it.
        const reserved = path.join(f.root, createJobId(Date.now()))
        yield* Effect.promise(() => mkdir(reserved))

        expect(yield* sweep()).toEqual([])
        yield* kept(recent)
        yield* kept(talked)
        expect(yield* Effect.promise(() => present(reserved))).toBe(true)
      }),
    { git: true },
  )

  it.instance(
    "keeps a checkout the owner continued in a session of their own, or in a copy of the job's session",
    () =>
      Effect.gen(function* () {
        const f = yield* fixture()
        const continued = yield* made(f.base)
        const mark = (jid: string) => ({ metadata: { [UNATTENDED_KEY]: { by: "everywhere", jid } } })
        const root = yield* session(continued.directory, mark(continued.jid))
        // "Continue in a new session on this branch": an owner session in the job's folder, below no job session.
        const owner = yield* session(continued.directory, {})
        const forked = yield* made(f.base)
        const first = yield* session(forked.directory, mark(forked.jid))
        const copy = yield* session(forked.directory, mark(forked.jid))
        yield* age(
          { folders: [continued.directory, forked.directory], sessions: [root.id, owner.id, first.id, copy.id] },
          8 * DAY,
        )

        expect(yield* sweep()).toEqual([])
        yield* kept(continued)
        yield* kept(forked)
      }),
    { git: true },
  )

  it.instance(
    "keeps a checkout the owner opened a session in below its folder",
    () =>
      Effect.gen(function* () {
        const f = yield* fixture()
        const mark = (jid: string) => ({ metadata: { [UNATTENDED_KEY]: { by: "everywhere", jid } } })
        // A fresh owner session in a subfolder: the checkout changed within the window.
        const fresh = yield* made(f.base)
        const freshRoot = yield* session(fresh.directory, mark(fresh.jid))
        yield* Effect.promise(() => mkdir(path.join(fresh.directory, "sub")))
        yield* session(path.join(fresh.directory, "sub"), {})
        // An old owner session in a subfolder, below no job session: another session.
        const other = yield* made(f.base)
        const otherRoot = yield* session(other.directory, mark(other.jid))
        yield* Effect.promise(() => mkdir(path.join(other.directory, "sub")))
        const owner = yield* session(path.join(other.directory, "sub"), {})
        yield* age(
          { folders: [fresh.directory, other.directory], sessions: [freshRoot.id, otherRoot.id, owner.id] },
          8 * DAY,
        )

        expect(yield* sweep()).toEqual([])
        yield* kept(fresh)
        yield* kept(other)
      }),
    { git: true },
  )

  it.instance(
    "refuses a job folder or a project folder that is a link out of the data folder",
    () =>
      Effect.gen(function* () {
        const f = yield* fixture()
        const outside = path.join(f.markers, "outside")
        const kind = process.platform === "win32" ? "junction" : "dir"
        yield* Effect.promise(async () => {
          await mkdir(path.join(outside, "inside"), { recursive: true })
          await writeFile(path.join(outside, "keep.txt"), "untouched")
        })
        const old = Date.now() - 8 * DAY

        // A job folder that is a link.
        yield* Effect.promise(() => mkdir(f.root, { recursive: true }))
        const linked = path.join(f.root, createJobId(Date.now()))
        yield* Effect.promise(() => symlink(outside, linked, kind))
        yield* Effect.promise(() => utimes(outside, old / 1000, old / 1000))
        expect(yield* sweep()).toEqual([])
        expect(yield* Effect.promise(() => present(path.join(outside, "keep.txt")))).toBe(true)
        expect(yield* Effect.promise(() => present(linked))).toBe(true)
        // A link goes by unlink: on Windows, Bun's rm fails on a junction (EFAULT).
        yield* Effect.promise(() => unlink(linked))
        yield* Effect.promise(() => rm(f.root, { recursive: true, force: true }))

        // The project's folder for jobs is a link, holding an old job folder.
        const job = path.join(outside, createJobId(Date.now()))
        yield* Effect.promise(() => mkdir(job))
        yield* Effect.promise(() => utimes(job, old / 1000, old / 1000))
        yield* Effect.promise(() => symlink(outside, f.root, kind))
        expect(yield* sweep()).toEqual([])
        expect(yield* Effect.promise(() => present(job))).toBe(true)
        expect(yield* Effect.promise(() => present(path.join(outside, "keep.txt")))).toBe(true)
        yield* Effect.promise(() => unlink(f.root))
      }),
    { git: true },
  )

  it.instance(
    "runs no hook the repository or the job planted",
    () =>
      Effect.gen(function* () {
        const f = yield* fixture()
        const service = yield* Git.Service
        // Positive control: plain git in this repository fires its hooks.
        yield* service.run(["branch", "vector/control"], { cwd: f.ctx.directory })
        expect(yield* Effect.promise(() => present(f.hook))).toBe(true)
        yield* git(f.ctx.directory, ["branch", "-D", "vector/control"])
        yield* Effect.promise(() => rm(f.hook))
        const job = yield* made(f.base)
        // The job rewrote its own copy of the hooks and pointed its checkout's config at them.
        const planted = path.join(f.markers, "planted")
        for (const name of ["reference-transaction", "post-checkout", "post-index-change"])
          yield* Effect.promise(() =>
            writeFile(
              path.join(job.directory, ".husky", name),
              `#!/bin/sh\necho "$0 $PWD" >> '${planted.replaceAll("\\", "/")}'\n`,
              { mode: 0o755 },
            ),
          )
        yield* age({ folders: [job.directory] }, 8 * DAY)

        expect((yield* sweep()).map((item) => FileLock.key(item))).toEqual([FileLock.key(job.directory)])
        yield* gone(job)
        expect(yield* Effect.promise(() => present(f.hook))).toBe(false)
        expect(yield* Effect.promise(() => present(planted))).toBe(false)
      }),
    { git: true },
  )

  // The pass reads the user's config once per instance, so each case starts a fresh one with its config in place.
  const boot = Effect.fn("UnattendedSweepTest.boot")(function* (everywhere: object | undefined) {
    const f = yield* fixture()
    const hooks = yield* InstanceHooks.Service
    const config = yield* Config.Service
    const folder = path.join(f.root, createJobId(Date.now()))
    yield* Effect.promise(() => mkdir(folder, { recursive: true }))
    yield* age({ folders: [folder] }, 8 * DAY)
    const file = path.join(Global.Path.config, "vector.json")
    yield* Effect.addFinalizer(() => Effect.promise(() => rm(file, { force: true })))
    yield* Effect.promise(() =>
      writeFile(
        file,
        JSON.stringify({ $schema: "https://vectordev.ai/config.json", ...(everywhere && { everywhere }) }),
      ),
    )
    yield* config.invalidate()
    yield* hooks.init()
    return yield* Effect.promise(() => present(folder))
  })

  it.instance(
    "does nothing at instance boot while the user's config has no everywhere block",
    () =>
      Effect.gen(function* () {
        expect(yield* boot(undefined)).toBe(true)
      }),
    { git: true },
  )

  it.instance(
    "sweeps at instance boot once the user's config has an everywhere block, even one turned off",
    () =>
      Effect.gen(function* () {
        expect(yield* boot({ enabled: false, projects: [] })).toBe(false)
      }),
    { git: true },
  )
})
