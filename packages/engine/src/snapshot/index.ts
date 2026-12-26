import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Cause, Duration, Effect, Layer, Result, Schedule, Schema, Scope, Semaphore, Context } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/unstable/process"
import { formatPatch, structuredPatch } from "diff"
import { sql } from "drizzle-orm"
import { lstatSync, readdirSync } from "fs"
import { randomUUID } from "crypto"
import path from "path"
import { AppProcess } from "@vectordevai/core/process"
import { InstanceState } from "@/effect/instance-state"
import { FSUtil } from "@vectordevai/core/fs-util"
import { GitStage } from "@vectordevai/core/git-stage"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { Hash } from "@vectordevai/core/util/hash"
import { Config } from "@/config/config"
import { Database } from "@vectordevai/core/database/database"
import { EventV2 } from "@vectordevai/core/event"
import { Global } from "@vectordevai/core/global"
import { SessionV1 } from "@vectordevai/schema/session-v1"
import { Info } from "@vectordevai/schema/file-diff"
import { TaskPlace } from "@/task/place"

export const Patch = Schema.Struct({
  hash: Schema.String,
  files: Schema.mutable(Schema.Array(Schema.String)),
})
export type Patch = typeof Patch.Type

// A snapshot's tree object is gone from the shadow repo — almost always because
// `git gc --prune` collected it. Callers must treat this as a hard failure:
// the old behaviour was to read an unreadable snapshot as "this file was not in
// it" and delete the user's file.
export class SnapshotUnavailableError extends Schema.TaggedErrorClass<SnapshotUnavailableError>()(
  "SnapshotUnavailableError",
  {
    hash: Schema.String,
    file: Schema.optional(Schema.String),
  },
) {}

export const FileDiff = Info
export type FileDiff = typeof FileDiff.Type

const prune = "7.days"
// A pin is rewritten once it is an hour old, and a sweep only drops a pin a day old: a snapshot a step just took, whose
// part is not written yet, always has a pin far younger than that.
const repin = 60 * 60 * 1000
const grace = 24 * 60 * 60
// The rows a sweep reads per query, and how long it waits after a session is deleted for further deletions to sweep
// them together.
const slice = 256
const settle = 1000
const limit = 2 * 1024 * 1024
const core = ["-c", "core.longpaths=true", "-c", "core.symlinks=true"]
// A snapshot takes every line end as it is, where the person's git may refuse to turn one that would not turn back.
const cfg = ["-c", "core.autocrlf=false", "-c", "core.safecrlf=false", ...core]
const quote = [...cfg, "-c", "core.quotepath=false"]
// The shadow repo's own settings. untrackedCache, manyFiles and the index settings tune very large worktrees so the
// first add stays bounded.
const SHADOW_CONFIG = [
  "[core]",
  "\tautocrlf = false",
  "\tlongpaths = true",
  "\tsymlinks = true",
  "\tfsmonitor = false",
  "\tuntrackedCache = true",
  "[feature]",
  "\tmanyFiles = true",
  "[index]",
  "\tversion = 4",
  "\tthreads = true",
  "",
].join("\n")
interface GitResult {
  readonly code: ChildProcessSpawner.ExitCode
  readonly text: string
  readonly stderr: string
}

/**
 * What an undo leaves behind, so that it can be taken back: the folder before it (`snapshot`) and right after it
 * (`after`). What differs between the two is what the undo changed, and nothing else is ever written back. An undo from
 * before `after` was kept names its patches instead. `kept` lists files the undo left alone, as they had changed since
 * the undo before it, and `uncovered` says that it changed files no snapshot holds: ignored ones and too large ones.
 * Paths are relative to the worktree.
 */
export interface Undone {
  readonly snapshot?: string
  readonly after?: string
  readonly kept?: string[]
  readonly uncovered?: boolean
}

export interface Pending extends Undone {
  readonly snapshot: string
  readonly patches: readonly Patch[]
}

/** A file that changed since an undo. `removed`: its old version is no file at all. */
export const Changed = Schema.Struct({ file: Schema.String, removed: Schema.Boolean })
export type Changed = typeof Changed.Type

type Entry = { readonly mode: string; readonly hash: string }

type State = Omit<Interface, "init">

export interface Interface {
  readonly init: () => Effect.Effect<void>
  readonly cleanup: () => Effect.Effect<void>
  readonly track: () => Effect.Effect<string | undefined>
  readonly patch: (hash: string) => Effect.Effect<Patch>
  /**
   * Undoes these patches. An undo that is still pending is taken back first, but for the files that changed since it:
   * those stay as they are, and the patches do not touch them either, unless `overwrite` lists them.
   */
  readonly undo: (
    patches: readonly Patch[],
    pending?: Pending,
    overwrite?: readonly string[],
  ) => Effect.Effect<Undone, SnapshotUnavailableError>
  /**
   * Takes an undo back. Files that changed since it stay as they are, unless `overwrite` lists them; the answer names
   * the ones that stayed.
   */
  readonly restore: (undo: Pending, overwrite?: readonly string[]) => Effect.Effect<string[], SnapshotUnavailableError>
  /** The files a restore would keep, or, with the patches of a further undo, the ones that undo would. */
  readonly changed: (undo: Pending, next?: readonly Patch[]) => Effect.Effect<Changed[], SnapshotUnavailableError>
  readonly revert: (patches: Patch[]) => Effect.Effect<void, SnapshotUnavailableError>
  readonly diff: (hash: string) => Effect.Effect<string>
  readonly diffFull: (from: string, to: string) => Effect.Effect<FileDiff[]>
}

export class Service extends Context.Service<Service, Interface>()("@vector/Snapshot") {}

const fold = (file: string) => file.normalize("NFC").toLowerCase()

/**
 * Whether two paths are one file under two spellings: a disk that takes upper and lower case for one name, as macOS and
 * Windows do by default, has one file for "readme.md" and "README.md", and deleting the one deletes the other.
 */
export function sameFile(a: string, b: string) {
  if (fold(a) !== fold(b)) return false
  const look = (file: string) => lstatSync(file, { bigint: true, throwIfNoEntry: false })
  const found = Result.try(() => [look(a), look(b)] as const)
  if (Result.isFailure(found)) return false
  const [one, other] = found.success
  return !!one && !!other && one.ino === other.ino && one.dev === other.dev
}

const layer: Layer.Layer<
  Service,
  never,
  FSUtil.Service | AppProcess.Service | Config.Service | Database.Service | EventV2.Service
> = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const appProcess = yield* AppProcess.Service
    const config = yield* Config.Service
    const database = yield* Database.Service
    const events = yield* EventV2.Service
    const locks = new Map<string, Semaphore.Semaphore>()

    const lock = (key: string) => {
      const hit = locks.get(key)
      if (hit) return hit

      const next = Semaphore.makeUnsafe(1)
      locks.set(key, next)
      return next
    }

    // Vector builds on different databases share a shadow repo, so each database pins its snapshots under its own
    // prefix and sweeps only those: one build's sweep never drops a snapshot only another build's sessions name. Pins
    // written straight under refs/vector/snapshot/ before this prefix existed name no database and are never swept.
    const pins = `refs/vector/snapshot/db-${Hash.fast(Database.path())}/`

    // When each shadow repo was last swept. Finding what sessions name reads every step record in the database, so a
    // repo is swept at most once a day, across reloads of its folders, unless a session of its project is deleted.
    const swept = new Map<string, number>()
    // Sweeps of several folders share one read: a read that ended after a sweep asked, with no session deleted since
    // it began, names everything that sweep's own read would.
    const reads = {
      deleted: 0,
      last: undefined as { deleted: number; done: number; kept: Set<string> | undefined } | undefined,
    }
    const reading = Semaphore.makeUnsafe(1)

    // Every snapshot this database's sessions still name: their steps' snapshots and patches, a pending undo's two
    // snapshots and the newer message records' snapshots. Any match in these fields keeps a snapshot, whatever the
    // record's type. A failed read names nothing, and the sweep then drops nothing.
    const named = Effect.fnUntraced(function* () {
      const asked = Date.now()
      return yield* reading.withPermits(1)(
        Effect.gen(function* () {
          const last = reads.last
          if (last && last.deleted === reads.deleted && last.done >= asked) return last.kept
          const deleted = reads.deleted
          const kept = yield* collect().pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("failed to read the snapshots sessions name", { cause: Cause.pretty(cause) }).pipe(
                Effect.as(undefined),
              ),
            ),
          )
          reads.last = { deleted, done: Date.now(), kept }
          return kept
        }),
      )
    })

    // bun:sqlite runs each query on the server's own thread and these read every record in full, tool output included,
    // so they go a slice of rows at a time and let other work run in between.
    const collect = Effect.fnUntraced(function* () {
      const kept = new Set<string>()
      const queries = [
        (after: number) => sql`SELECT rowid AS id,
            CASE WHEN instr(data, '"snapshot"') AND json_valid(data) THEN json_extract(data, '$.snapshot') END AS a,
            CASE WHEN instr(data, '"hash"') AND json_valid(data) THEN json_extract(data, '$.hash') END AS b
          FROM part WHERE rowid > ${after} ORDER BY rowid LIMIT ${slice}`,
        (after: number) => sql`SELECT rowid AS id,
            CASE WHEN json_valid(revert) THEN json_extract(revert, '$.snapshot') END AS a,
            CASE WHEN json_valid(revert) THEN json_extract(revert, '$.after') END AS b
          FROM session WHERE rowid > ${after} ORDER BY rowid LIMIT ${slice}`,
        (after: number) => sql`SELECT rowid AS id,
            CASE WHEN instr(data, '"snapshot"') AND json_valid(data) THEN json_extract(data, '$.snapshot.start') END AS a,
            CASE WHEN instr(data, '"snapshot"') AND json_valid(data) THEN json_extract(data, '$.snapshot.end') END AS b
          FROM session_message WHERE rowid > ${after} ORDER BY rowid LIMIT ${slice}`,
      ]
      for (const query of queries) {
        let after = 0
        while (true) {
          const rows = yield* database.db.all<{ id: number; a: unknown; b: unknown }>(query(after))
          for (const hash of rows.flatMap((row) => [row.a, row.b])) if (typeof hash === "string") kept.add(hash)
          if (rows.length < slice) break
          after = rows[rows.length - 1].id
          yield* Effect.yieldNow
        }
      }
      return kept
    })

    const state = yield* InstanceState.make<State>(
      Effect.fn("Snapshot.state")(function* (ctx) {
        const isolated = TaskPlace.isTaskDirectory(ctx.directory) || TaskPlace.isTaskDirectory(ctx.worktree)
        const state = {
          directory: ctx.directory,
          worktree: ctx.worktree,
          gitdir: path.join(Global.Path.data, "snapshot", ctx.project.id, Hash.fast(ctx.worktree)),
          vcs: ctx.project.vcs,
        }

        const args = (cmd: string[]) => ["--git-dir", state.gitdir, "--work-tree", state.worktree, ...cmd]

        const encodeNulTerminatedPaths = (files: string[]) => files.join("\0") + "\0"
        const encodeTopLevelLiteralPathspecs = (files: string[]) =>
          encodeNulTerminatedPaths(files.map((file) => `:(top,literal)${file}`))

        const git = Effect.fnUntraced(
          function* (cmd: string[], opts?: { cwd?: string; env?: Record<string, string>; stdin?: string | Buffer }) {
            const result = yield* appProcess.run(
              ChildProcess.make("git", cmd, { cwd: opts?.cwd, env: opts?.env, extendEnv: true }),
              { stdin: opts?.stdin },
            )
            return {
              code: ChildProcessSpawner.ExitCode(result.exitCode),
              text: result.stdout.toString("utf8"),
              stderr: result.stderr.toString("utf8"),
            } satisfies GitResult
          },
          Effect.catch((err) =>
            Effect.succeed({
              code: ChildProcessSpawner.ExitCode(1),
              text: "",
              stderr: err instanceof Error ? err.message : String(err),
            }),
          ),
        )

        // `rules`: a folder that holds other ignore files than the project's own.
        const ignore = Effect.fnUntraced(function* (files: string[], rules = state.worktree) {
          if (!files.length) return new Set<string>()
          // check-ignore treats a leading colon as pathspec magic but accepts and echoes a protective ./ prefix.
          const checkIgnorePaths = files.map((item) => (item.startsWith(":") ? `./${item}` : item))
          const check = yield* git(
            [
              ...quote,
              "--git-dir",
              path.join(state.worktree, ".git"),
              "--work-tree",
              rules,
              "check-ignore",
              "--no-index",
              "--stdin",
              "-z",
            ],
            {
              cwd: rules,
              stdin: encodeNulTerminatedPaths(checkIgnorePaths),
            },
          )
          if (check.code !== 0 && check.code !== 1) return new Set<string>()
          return new Set(
            check.text
              .split("\0")
              .filter(Boolean)
              .map((item) => (item.startsWith("./:") ? item.slice(2) : item)),
          )
        })

        const drop = Effect.fnUntraced(function* (files: string[]) {
          if (!files.length) return
          yield* git(
            [
              ...cfg,
              ...args(["rm", "--cached", "-f", "--ignore-unmatch", "--pathspec-from-file=-", "--pathspec-file-nul"]),
            ],
            {
              cwd: state.worktree,
              stdin: encodeTopLevelLiteralPathspecs(files),
            },
          )
        })

        // `git add` looks inside a repository among the files, and a command can make one where a file was listed a moment
        // ago. With Vector Local on git may not run what is written there (core git-stage.ts).
        const update = Effect.fnUntraced(function* (files: string[], env?: Record<string, string>) {
          const none = { code: ChildProcessSpawner.ExitCode(0), text: "", stderr: "" } satisfies GitResult
          const failed = (stderr: string) => ({ ...none, code: ChildProcessSpawner.ExitCode(128), stderr })
          const names = GitStage.encode(state.worktree, files)
          if (!names) return failed("a file has a name that is not text")
          const plan = GitStage.plan(state.worktree, names)
          const index = plan.folders.length
            ? yield* git([...quote, ...args(GitStage.INDEX)], { cwd: state.worktree, env })
            : none
          if (index.code !== 0) return index
          for (const step of plan.commands(Buffer.from(index.text))) {
            const done = yield* git([...cfg, ...args(step.args)], { cwd: state.worktree, env, stdin: step.stdin })
            if (done.code !== 0) return done
            if (GitStage.refused(done.stderr)) return failed(done.stderr)
          }
          return none
        })

        const stage = Effect.fnUntraced(function* (files: string[]) {
          if (!files.length) return true
          const result = Egress.policy().enabled
            ? yield* update(files)
            : yield* git(
                [...cfg, ...args(["add", "--all", "--sparse", "--pathspec-from-file=-", "--pathspec-file-nul"])],
                {
                  cwd: state.worktree,
                  stdin: encodeTopLevelLiteralPathspecs(files),
                },
              )
          if (result.code === 0) return true
          yield* Effect.logWarning("failed to add snapshot files", {
            exitCode: result.code,
            stderr: result.stderr,
          })
          return false
        })

        const exists = (file: string) => fs.exists(file).pipe(Effect.orDie)
        const read = (file: string) => fs.readFileString(file).pipe(Effect.catch(() => Effect.succeed("")))
        const remove = (file: string) => fs.remove(file).pipe(Effect.catch(() => Effect.void))
        const locked = <A, E, R>(fx: Effect.Effect<A, E, R>) => lock(state.gitdir).withPermits(1)(fx)

        // Undo restores files only from these snapshots: none are taken outside a git folder, where undo rolls back
        // messages only (the app and TUI say so), and they follow the repository's ignore rules, so ignored files such
        // as .env are never restored.
        const enabled = Effect.fnUntraced(function* () {
          if (isolated) return false
          if (state.vcs !== "git") return false
          return (yield* config.get()).snapshot !== false
        })

        // anchored: when this instance last pinned each tree. sweep: a sweep after a deletion is waiting to run, until
        // no session was deleted for `settle` after `deleted`.
        const cache = {
          exclude: undefined as string | undefined,
          anchored: new Map<string, number>(),
          sweep: false,
          deleted: 0,
        }

        // Where the source repository keeps its exclude file does not change while the instance lives, so git is asked
        // once; the file itself is still checked and read on every sync, since its content can change.
        const excludes = Effect.fnUntraced(function* () {
          if (!cache.exclude) {
            const result = yield* git(["rev-parse", "--path-format=absolute", "--git-path", "info/exclude"], {
              cwd: state.worktree,
            })
            cache.exclude = result.text.trim() || undefined
          }
          if (!cache.exclude) return
          if (!(yield* exists(cache.exclude))) return
          return cache.exclude
        })

        const sync = Effect.fnUntraced(function* (list: string[] = []) {
          const file = yield* excludes()
          const target = path.join(state.gitdir, "info", "exclude")
          const text = [
            file ? (yield* read(file)).trimEnd() : "",
            // git lists paths with forward slashes on every platform. A path is a pattern here, so its glob and escape
            // characters are escaped: unescaped, /big[1].log also left big1.log out of every snapshot, and naming that
            // file in the add then failed every add.
            ...list.map((item) => `/${item.replace(/[\\[\]*?]/g, "\\$&").replace(/ $/, "\\ ")}`),
          ]
            .filter(Boolean)
            .join("\n")
          yield* fs.ensureDir(path.join(state.gitdir, "info")).pipe(Effect.orDie)
          yield* fs.writeFileString(target, text ? `${text}\n` : "").pipe(Effect.orDie)
        })

        // Reuse the hashes for the git storage between the original repo and snapshot
        // on huge repos like chromium checkout the git add --all rebuilding the
        // hashes can take minutes. By doing this we eliminating this at all
        const seed = Effect.fnUntraced(function* () {
          if (state.vcs !== "git") return

          const commonDir = yield* git(["rev-parse", "--path-format=absolute", "--git-common-dir"], {
            cwd: state.worktree,
          })

          if (commonDir.code !== 0) return
          const source = commonDir.text.trim()
          if (!source || !(yield* exists(source))) return

          // Share the source object database (and the source's own alternates,
          // skipping any that no longer exist) so seeded blobs resolve.
          const sourceObjects = path.join(source, "objects")
          const chained = (yield* read(path.join(sourceObjects, "info", "alternates")))
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean)
          const alternates: string[] = []
          for (const candidate of [sourceObjects, ...chained]) {
            if (yield* exists(candidate)) alternates.push(candidate)
          }
          if (!alternates.length) return

          yield* fs.ensureDir(path.join(state.gitdir, "objects", "info")).pipe(Effect.orDie)
          yield* fs
            .writeFileString(path.join(state.gitdir, "objects", "info", "alternates"), alternates.join("\n") + "\n")
            .pipe(Effect.orDie)

          // Seed the index from the source repo so already-hashed entries are reused.
          // Best-effort: a missing/incompatible index just falls back to a full add.
          const sourceIndex = path.join(source, "index")
          if (!(yield* exists(sourceIndex))) return
          // Made ready beside its place and moved there whole, so one that was cut off midway is made again.
          const index = path.join(state.gitdir, "index")
          const draft = path.join(state.gitdir, `index-${randomUUID()}`)
          const env = { GIT_INDEX_FILE: draft }
          yield* Effect.gen(function* () {
            yield* fs.copyFile(sourceIndex, draft)
            if (!(yield* reread(env))) yield* fs.copyFile(sourceIndex, draft)
            // In another work tree every file is newer than that index says. Git compares them all here, so that only
            // those that differ are listed as changed.
            yield* git([...cfg, ...args(["update-index", "-q", "--refresh"])], { cwd: state.worktree, env })
            // Another program may have made its own meanwhile and be at work with it, so that one is never replaced.
            yield* fs
              .link(draft, index)
              .pipe(
                Effect.catch(() =>
                  exists(index).pipe(Effect.andThen((made) => (made ? Effect.void : fs.rename(draft, index)))),
                ),
              )
          }).pipe(
            Effect.catch(() => Effect.void),
            Effect.ensuring(remove(draft)),
          )
        })

        // Where the project's git turns line ends (`core.autocrlf`, on by default on Windows), its index holds a file
        // with LF that has CRLF on disk, and takes the two for one. A snapshot holds the bytes on disk, or a restore
        // would bring back others and the first edit would show every line as changed. So such files are read again. Only
        // in a new shadow repo: next to the snapshots an older one holds, every file would look changed.
        const reread = Effect.fnUntraced(function* (env: Record<string, string>) {
          if (process.platform !== "win32") {
            const turns = yield* git(["config", "--get", "core.autocrlf"], { cwd: state.worktree })
            if (turns.code !== 0 || ["false", "no", "off", "0"].includes(turns.text.trim().toLowerCase())) return true
          }
          const listed = yield* git([...quote, ...args(["ls-files", "--stage", "--eol", "-z"])], {
            cwd: state.worktree,
            env,
          })
          const other = listed.text.split("\0").flatMap((line) => {
            const found = /^(\d+ \w+ 0)\ti\/(?:lf|mixed) +w\/(?:crlf|mixed) [^\t]*\t(.+)$/s.exec(line)
            // A name that is not text would come back as that of another file.
            return found && !found[2].includes("\ufffd") ? [{ entry: found[1], file: found[2] }] : []
          })
          if (!other.length) return true
          // Git reads no file again that it takes for unchanged, so the index first forgets when it last saw these.
          const forgotten = yield* git([...cfg, ...args(["update-index", "-z", "--index-info"])], {
            cwd: state.worktree,
            env,
            stdin: encodeNulTerminatedPaths(other.map((item) => `${item.entry}\t${item.file}`)),
          })
          const files = other.map((item) => item.file)
          const result = forgotten.code === 0 ? yield* update(files, env) : forgotten
          if (result.code === 0) return true
          yield* Effect.logWarning("failed to read files with other line ends again", { stderr: result.stderr })
          return false
        })

        const add = Effect.fnUntraced(function* () {
          yield* sync()
          const [diff, other] = yield* Effect.all(
            [
              git([...quote, ...args(["diff-files", "--name-only", "-z", "--", "."])], {
                cwd: state.directory,
              }),
              git([...quote, ...args(["ls-files", "--full-name", "--others", "--exclude-standard", "-z", "--", "."])], {
                cwd: state.directory,
              }),
            ],
            { concurrency: 2 },
          )
          if (diff.code !== 0 || other.code !== 0) {
            yield* Effect.logWarning("failed to list snapshot files", {
              diffCode: diff.code,
              diffStderr: diff.stderr,
              otherCode: other.code,
              otherStderr: other.stderr,
            })
            // A failed listing stages nothing and says nothing about what the tree written next leaves out.
            return { files: [], staged: false }
          }

          const tracked = diff.text.split("\0").filter(Boolean)
          const untracked = other.text.split("\0").filter(Boolean)
          const all = Array.from(new Set([...tracked, ...untracked]))
          if (!all.length) return { files: [], staged: true }

          // Resolve source-repo ignore rules against the exact candidate set.
          // --no-index keeps this pattern-based even when a path is already tracked.
          const ignored = yield* ignore(all)

          // Remove newly-ignored files from snapshot index to prevent re-adding
          if (ignored.size > 0) {
            const ignoredFiles = Array.from(ignored)
            yield* Effect.logInfo("removing gitignored files from snapshot", { count: ignoredFiles.length })
            yield* drop(ignoredFiles)
          }

          const allow = all.filter((item) => !ignored.has(item))
          if (!allow.length) return { files: [], staged: true }

          const large = new Set(
            (yield* Effect.all(
              allow.map((item) =>
                fs
                  .stat(path.join(state.worktree, item))
                  .pipe(Effect.catch(() => Effect.void))
                  .pipe(
                    Effect.map((stat) => {
                      if (!stat || stat.type !== "File") return
                      const size = typeof stat.size === "bigint" ? Number(stat.size) : stat.size
                      return size > limit ? item : undefined
                    }),
                  ),
              ),
              { concurrency: 8 },
            )).filter((item): item is string => Boolean(item)),
          )
          const block = new Set(untracked.filter((item) => large.has(item)))
          yield* sync(Array.from(block))
          // Stage only the allowed candidate paths so snapshot updates stay scoped.
          return { files: Array.from(block), staged: yield* stage(allow.filter((item) => !block.has(item))) }
        })

        // Drops this database's pins that are a day old and that no session names, so `git gc` can collect their
        // trees. A pin a step may still record is younger than that (see `repin`). Finding what sessions name runs
        // outside the shadow repo's lock, so snapshots go on meanwhile: the deletion then skips any pin rewritten since it
        // was listed, and names the commit it read, so a pin another process rewrites at that moment stays too.
        const release = Effect.fnUntraced(function* () {
          const last = swept.get(state.gitdir)
          if (last !== undefined && Date.now() - last < grace * 1000) return
          swept.set(state.gitdir, Date.now())
          const old = yield* locked(aged())
          if (!old.length) return
          const kept = yield* named()
          if (!kept) return
          const unnamed = old.filter((item) => !kept.has(item[2].slice(pins.length)))
          if (!unnamed.length) return
          yield* locked(
            Effect.gen(function* () {
              const listed = new Set((yield* aged()).map((item) => item.join(" ")))
              const stale = unnamed.filter((item) => listed.has(item.join(" ")))
              if (!stale.length) return
              const result = yield* git(["--git-dir", state.gitdir, "update-ref", "--stdin"], {
                stdin: stale.map((item) => `delete ${item[2]} ${item[0]}\n`).join(""),
              })
              if (result.code !== 0) {
                yield* Effect.logWarning("failed to drop snapshot pins", {
                  exitCode: result.code,
                  stderr: result.stderr,
                })
                return
              }
              for (const item of stale) cache.anchored.delete(item[2].slice(pins.length))
              yield* Effect.logInfo("dropped snapshot pins", { count: stale.length })
            }),
          )
        })

        // This database's pins a day old, each as its commit, committer date and ref.
        const aged = Effect.fnUntraced(function* () {
          const listed = yield* git([
            "--git-dir",
            state.gitdir,
            "for-each-ref",
            "--format=%(objectname) %(committerdate:unix) %(refname)",
            pins,
          ])
          if (listed.code !== 0) return []
          const cutoff = Date.now() / 1000 - grace
          return listed.text
            .split("\n")
            .filter(Boolean)
            .map((line) => line.split(" "))
            .filter((item) => item.length === 3 && Number(item[1]) < cutoff)
        })

        const cleanup = Effect.fnUntraced(function* () {
          if (!(yield* enabled())) return
          if (!(yield* exists(state.gitdir))) return
          yield* release()
          return yield* locked(
            Effect.gen(function* () {
              const result = yield* git(args(["gc", `--prune=${prune}`]), { cwd: state.directory })
              if (result.code !== 0) {
                yield* Effect.logWarning("cleanup failed", {
                  exitCode: result.code,
                  stderr: result.stderr,
                })
                return
              }
              yield* Effect.logInfo("cleanup", { prune })
            }),
          )
        })

        // write-tree leaves the tree unreferenced, so the periodic `git gc
        // --prune` below is free to collect it and the snapshot silently stops
        // existing. Wrapping it in a commit pinned under refs/vector keeps it
        // reachable until a sweep finds no session naming it (see `release`). A tree this instance pinned within the
        // hour keeps its pin, so an unchanged worktree, the usual case between one step's closing snapshot and the next
        // step's opening one, spawns no further git processes here.
        const anchor = Effect.fnUntraced(function* (hash: string) {
          if (!hash) return
          const anchored = cache.anchored.get(hash)
          if (anchored !== undefined && Date.now() - anchored < repin) return
          const commit = yield* git([...core, ...args(["commit-tree", hash, "-m", "vector snapshot"])], {
            cwd: state.directory,
            env: {
              GIT_AUTHOR_NAME: "Vector",
              GIT_AUTHOR_EMAIL: "noreply@vectordev.ai",
              GIT_COMMITTER_NAME: "Vector",
              GIT_COMMITTER_EMAIL: "noreply@vectordev.ai",
            },
          })
          if (commit.code !== 0 || !commit.text.trim()) {
            yield* Effect.logWarning("failed to anchor snapshot", { hash, stderr: commit.stderr })
            return
          }
          const ref = yield* git(["--git-dir", state.gitdir, "update-ref", `${pins}${hash}`, commit.text.trim()])
          if (ref.code !== 0) {
            yield* Effect.logWarning("failed to write snapshot ref", { hash, stderr: ref.stderr })
            return
          }
          cache.anchored.set(hash, Date.now())
        })

        // Whether the snapshot's tree can still be read. This is the difference
        // between "the file was not in this snapshot" and "the snapshot is
        // gone", which look identical from a failed ls-tree.
        const readable = Effect.fnUntraced(function* (hash: string) {
          const result = yield* git([...core, ...args(["cat-file", "-e", `${hash}^{tree}`])], { cwd: state.worktree })
          return result.code === 0
        })

        // Untracked files over `limit` never enter a snapshot's tree, so a path missing from a tree may still have
        // existed when the tree was written. Each tree's left-out paths are kept beside the shadow repo, which outlives
        // the process, so revert can tell such a file from one the step created and never deletes it.
        const oversized = (hash: string) => path.join(state.gitdir, "vector", "oversized", hash)
        const leftOut = Effect.fnUntraced(function* (hash: string) {
          if (!/^[0-9a-f]+$/.test(hash)) return new Set<string>()
          return new Set((yield* read(oversized(hash))).split("\0").filter(Boolean))
        })
        // A tree is the same whether or not such a file is on disk, so each track() replaces the record with what it
        // left out. Adding to it instead kept a large file that was deleted since, and undo then kept a new file of that
        // name that a later step created from the same tree. Every folder of the worktree shares this record, but a
        // track lists only its own folder, so it replaces only that folder's entries: another folder writing the same
        // tree dropped a large file it never looked at, and undo then deleted it. A track whose add failed staged
        // nothing, so it writes the tree an earlier add left in the index: a large file of that tree that has since
        // shrunk is no longer listed as large, and dropping it made undo delete the file. Such a track keeps every entry
        // still on disk, and only those: one deleted since protects nothing, and kept, it covered a new file of that name
        // that the step created, so undo kept it. "On disk" is lstat's answer, so a link whose target is gone stays. A
        // folder on the path that became a file (ENOTDIR) means the entry is gone too, and a check that cannot answer
        // (no permission, a link loop) keeps it, the safe side.
        const remember = Effect.fnUntraced(function* (hash: string, files: string[], staged: boolean) {
          if (!/^[0-9a-f]+$/.test(hash)) return
          const file = oversized(hash)
          const known = yield* read(file)
          const scope = path.relative(state.worktree, state.directory).split(path.sep).join("/")
          const entries = known.split("\0").filter(Boolean)
          const others = staged
            ? entries.filter((item) => scope && item !== scope && !item.startsWith(`${scope}/`))
            : yield* Effect.filter(entries, (item) =>
                Effect.try({
                  try: () => lstatSync(path.join(state.worktree, item), { throwIfNoEntry: false }) !== undefined,
                  catch: (error) => error,
                }).pipe(
                  Effect.catch((error) =>
                    Effect.succeed(!(error instanceof Error && "code" in error && error.code === "ENOTDIR")),
                  ),
                ),
              )
          const kept = Array.from(new Set([...others, ...files])).sort()
          const text = kept.length ? encodeNulTerminatedPaths(kept) : ""
          if (known === text) return
          const failed = (error: unknown) =>
            Effect.logWarning("failed to record files left out of snapshot", { hash, error })
          if (!text) return yield* fs.remove(file).pipe(Effect.catch(failed))
          yield* fs.writeWithDirs(file, text).pipe(Effect.catch(failed))
        })

        const track = Effect.fnUntraced(function* () {
          return yield* locked(
            Effect.gen(function* () {
              if (!(yield* enabled())) return
              const existed = yield* exists(state.gitdir)
              yield* fs.ensureDir(state.gitdir).pipe(Effect.orDie)
              if (!existed) {
                // A fresh repo has none of this process's anchors.
                cache.anchored.clear()
                yield* git(["init"], {
                  env: { GIT_DIR: state.gitdir, GIT_WORK_TREE: state.worktree },
                })
                // One write instead of a `git config` process per setting. Git reads a repeated section as one, the
                // last value of a key winning, so this is the configuration those commands would leave.
                const file = path.join(state.gitdir, "config")
                if (yield* exists(file))
                  yield* fs
                    .writeFileString(file, `${(yield* read(file)).trimEnd()}\n${SHADOW_CONFIG}`)
                    .pipe(Effect.catch((error) => Effect.logWarning("failed to configure snapshot repo", { error })))
                yield* Effect.logInfo("initialized")
              }
              if (!(yield* exists(path.join(state.gitdir, "index")))) yield* seed()
              const listed = yield* add()
              const result = yield* git(args(["write-tree"]), { cwd: state.directory })
              const hash = result.text.trim()
              yield* anchor(hash)
              yield* remember(hash, listed.files, listed.staged)
              yield* Effect.logInfo("tracking", { hash, cwd: state.directory, git: state.gitdir })
              return hash
            }),
          )
        })

        const patch = Effect.fnUntraced(function* (hash: string) {
          return yield* locked(
            Effect.gen(function* () {
              yield* add()
              // --no-renames: rename detection collapses a delete+create pair
              // into one entry whose --name-only output is only the destination,
              // so revert would delete the new file and never restore the old
              // one — both halves of a rename gone. diffFull already disables it.
              // -z: git C-quotes a name holding a double quote, a backslash or a control character, even with
              // core.quotepath off, and revert then missed the real file and still reported success.
              const result = yield* git(
                [
                  ...quote,
                  ...args(["diff", "--cached", "--no-ext-diff", "--no-renames", "--name-only", "-z", hash, "--", "."]),
                ],
                {
                  cwd: state.directory,
                },
              )
              if (result.code !== 0) {
                yield* Effect.logWarning("failed to get diff", { hash, exitCode: result.code })
                return { hash, files: [] }
              }
              const files = result.text.split("\0").filter(Boolean)

              // Hide ignored-file removals from the user-facing patch output.
              const ignored = yield* ignore(files)

              return {
                hash,
                files: files
                  .filter((item) => !ignored.has(item))
                  // Only the platform separator turns into /: on POSIX a backslash is part of a file's name.
                  .map((x) => path.join(state.worktree, x).split(path.sep).join("/")),
              }
            }),
          )
        })

        // The files each snapshot could not hold as its own rules ignored them. A step that changes the rules uncovers
        // such a file, a `.env` for example, and then it looks new next to a snapshot that says nothing about it.
        const unheld = Effect.fnUntraced(function* (patches: readonly Patch[]) {
          const found = yield* Effect.forEach(
            Map.groupBy(targets(patches), (item) => item[1]),
            Effect.fnUntraced(function* (group) {
              const files = group[1].map((item) => item[0])
              const above = files.flatMap((file) =>
                file.split("/").map((_, index, parts) => [...parts.slice(0, index), ".gitignore"].join("/")),
              )
              const rules = [...(yield* entries(group[0], [...new Set(above)]))].flatMap((item) =>
                item[1] ? [`${item[1].mode} ${item[1].hash}\t${item[0]}`] : [],
              )
              if (!rules.length) return [group[0], new Set<string>()] as const
              const folder = path.join(state.gitdir, `rules-${randomUUID()}`)
              const ignored = yield* scratch((index) =>
                Effect.gen(function* () {
                  yield* fs.ensureDir(folder)
                  yield* index(["update-index", "-z", "--index-info"], encodeNulTerminatedPaths(rules))
                  yield* index(["checkout-index", "--all", `--prefix=${folder}/`])
                  return yield* ignore(files, folder)
                }),
              ).pipe(Effect.ensuring(fs.remove(folder, { recursive: true }).pipe(Effect.ignore)))
              return [group[0], ignored] as const
            }),
          ).pipe(Effect.catch(() => Effect.succeed([])))
          return new Map(found)
        })

        const revert = Effect.fnUntraced(function* (patches: Patch[]) {
          return yield* locked(
            Effect.gen(function* () {
              const ops: { hash: string; file: string; rel: string }[] = []
              const seen = new Set<string>()
              // What was written so far. A file of these is not deleted under its other spelling, and the shadow
              // repo's index forgets that one.
              const written = new Map<string, string>()
              const unlink = Effect.fnUntraced(function* (op: { file: string; rel: string }) {
                const other = written.get(fold(op.file))
                if (!other || !sameFile(op.file, other)) return yield* remove(op.file)
                yield* drop([op.rel])
              })
              for (const item of patches) {
                for (const file of item.files) {
                  if (seen.has(file)) continue
                  seen.add(file)
                  ops.push({
                    hash: item.hash,
                    file,
                    rel: path.relative(state.worktree, file).split(path.sep).join("/"),
                  })
                }
              }

              const covered = yield* unheld(patches)
              const keeps = Effect.fnUntraced(function* (op: (typeof ops)[number], large: ReadonlySet<string>) {
                const ignored = covered.get(op.hash)?.has(op.rel)
                if (!large.has(op.rel) && !ignored) return false
                yield* Effect.logWarning(
                  ignored
                    ? "file was ignored when the snapshot was taken, keeping it"
                    : "file was too large for the snapshot, keeping it",
                  { file: op.file, hash: op.hash },
                )
                return true
              })

              const single = Effect.fnUntraced(function* (op: (typeof ops)[number]) {
                yield* Effect.logInfo("reverting", { file: op.file, hash: op.hash })
                const result = yield* git(
                  [...core, "--literal-pathspecs", ...args(["checkout", op.hash, "--", op.file])],
                  {
                    cwd: state.worktree,
                  },
                )
                if (result.code === 0) {
                  written.set(fold(op.file), op.file)
                  return
                }
                const tree = yield* git([...core, "--literal-pathspecs", ...args(["ls-tree", op.hash, "--", op.rel])], {
                  cwd: state.worktree,
                })
                if (tree.code === 0 && tree.text.trim()) {
                  yield* Effect.logInfo("file existed in snapshot but checkout failed, keeping", {
                    file: op.file,
                    hash: op.hash,
                  })
                  return
                }
                // ls-tree fails both when the path is absent from the tree and
                // when the tree itself is unreadable. Only the first means the
                // file did not exist at snapshot time; the second means we are
                // about to delete work we can no longer restore, so fail loudly
                // instead.
                if (!(yield* readable(op.hash))) {
                  yield* Effect.logError("snapshot is no longer readable, refusing to delete", {
                    file: op.file,
                    hash: op.hash,
                  })
                  return yield* Effect.fail(new SnapshotUnavailableError({ hash: op.hash, file: op.file }))
                }
                if (yield* keeps(op, yield* leftOut(op.hash))) return
                yield* Effect.logInfo("file did not exist in snapshot, deleting", { file: op.file, hash: op.hash })
                yield* unlink(op)
              })

              const clash = (a: string, b: string) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)

              for (let i = 0; i < ops.length; ) {
                const first = ops[i]!
                const run = [first]
                let j = i + 1
                // Only batch adjacent files when their paths cannot affect each other.
                while (j < ops.length && run.length < 100) {
                  const next = ops[j]!
                  if (next.hash !== first.hash) break
                  if (run.some((item) => clash(item.rel, next.rel))) break
                  run.push(next)
                  j += 1
                }

                if (run.length === 1) {
                  yield* single(first)
                  i = j
                  continue
                }

                // `quote`, not `core`: with core.quotepath at its default git
                // C-quotes any non-ASCII name, so `have` would hold
                // "caf\303\251.txt" while op.rel is café.txt — every such file
                // then failed the membership test below and was deleted as
                // "not in the snapshot".
                const tree = yield* git(
                  [
                    ...quote,
                    "--literal-pathspecs",
                    ...args(["ls-tree", "--name-only", "-z", first.hash, "--", ...run.map((item) => item.rel)]),
                  ],
                  {
                    cwd: state.worktree,
                  },
                )

                if (tree.code !== 0) {
                  yield* Effect.logInfo("batched ls-tree failed, falling back to single-file revert", {
                    hash: first.hash,
                    files: run.length,
                  })
                  for (const op of run) {
                    yield* single(op)
                  }
                  i = j
                  continue
                }

                const have = new Set(tree.text.split("\0").filter(Boolean))
                const list = run.filter((item) => have.has(item.rel))
                if (list.length) {
                  yield* Effect.logInfo("reverting", { hash: first.hash, files: list.length })
                  const result = yield* git(
                    [
                      ...core,
                      "--literal-pathspecs",
                      ...args(["checkout", first.hash, "--", ...list.map((item) => item.file)]),
                    ],
                    {
                      cwd: state.worktree,
                    },
                  )
                  if (result.code !== 0) {
                    yield* Effect.logInfo("batched checkout failed, falling back to single-file revert", {
                      hash: first.hash,
                      files: list.length,
                    })
                    for (const op of run) {
                      yield* single(op)
                    }
                    i = j
                    continue
                  }
                  for (const op of list) written.set(fold(op.file), op.file)
                }

                // The same fail-closed rule single() applies: deleting because a
                // file is "not in the snapshot" is only safe when the snapshot
                // itself is readable — otherwise an unreadable tree reads as an
                // empty one and this loop would delete everything in the batch.
                const treeReadable = yield* readable(first.hash)
                const kept = yield* leftOut(first.hash)
                for (const op of run) {
                  if (have.has(op.rel)) continue
                  if (!treeReadable) {
                    yield* Effect.logWarning("snapshot unreadable, refusing to delete", {
                      file: op.file,
                      hash: op.hash,
                    })
                    continue
                  }
                  if (yield* keeps(op, kept)) continue
                  yield* Effect.logInfo("file did not exist in snapshot, deleting", { file: op.file, hash: op.hash })
                  yield* unlink(op)
                }

                i = j
              }
            }),
          )
        })

        const relative = (file: string) => path.relative(state.worktree, file).split(path.sep).join("/")
        const inside = (file: string) => file !== "" && !file.startsWith("../") && !path.isAbsolute(file)

        // The snapshot each file goes back to: that of the first patch that names it, as in revert.
        const targets = (patches: readonly Patch[]) => {
          const found = new Map<string, string>()
          for (const item of patches)
            for (const file of item.files.map(relative).filter(inside)) if (!found.has(file)) found.set(file, item.hash)
          return found
        }

        // What stands at a path, or at the first part of it that is not a folder: git sees no file beyond a link.
        // Something that cannot be looked at counts as a file, the side that changes nothing.
        const stand = (file: string) => {
          const parts = file.split("/")
          const found = parts.map((_, index) => {
            const at = parts.slice(0, index + 1).join("/")
            const info = Result.try(() => lstatSync(path.join(state.worktree, at), { throwIfNoEntry: false }))
            if (Result.isFailure(info)) return { at, kind: "unknown" as const }
            if (!info.success) return { at, kind: "none" as const }
            return {
              at,
              kind: info.success.isDirectory() ? ("folder" as const) : ("file" as const),
              info: info.success,
            }
          })
          return found.find((item) => item.kind !== "folder") ?? found[found.length - 1]
        }
        const present = (file: string) => {
          const found = stand(file)
          return found.kind === "unknown" || (found.kind === "file" && found.at === file)
        }

        // A git index of its own, so the shadow repo's index stays what the last snapshot left.
        const scratch = <A, E>(
          use: (index: (cmd: string[], stdin?: string) => Effect.Effect<GitResult>) => Effect.Effect<A, E>,
        ) =>
          Effect.acquireUseRelease(
            Effect.sync(() => path.join(state.gitdir, `index-${randomUUID()}`)),
            (file) =>
              use((cmd, stdin) =>
                git([...quote, "-c", "diff.autoRefreshIndex=true", ...args(cmd)], {
                  cwd: state.worktree,
                  env: { GIT_INDEX_FILE: file },
                  stdin,
                }),
              ),
            remove,
          )

        // Which of these objects is the first the shadow repo cannot read.
        const lost = Effect.fnUntraced(function* (names: readonly string[]) {
          if (!names.length) return
          const result = yield* git([...core, ...args(["cat-file", "--batch-check"])], {
            cwd: state.worktree,
            stdin: names.map((name) => `${name}\n`).join(""),
          })
          const lines = result.text.split("\n")
          const index = names.findIndex((_, index) => !/^[0-9a-f]+ (tree|blob) /.test(lines[index] ?? ""))
          return index < 0 ? undefined : index
        })

        // What a tree holds at these paths; nothing where it has no file.
        const entries = Effect.fnUntraced(function* (hash: string, files: readonly string[]) {
          const wanted = new Set(files)
          const found = new Map<string, Entry | undefined>(files.map((file) => [file, undefined]))
          for (let i = 0; i < files.length; i += 100) {
            const result = yield* git(
              [...quote, "--literal-pathspecs", ...args(["ls-tree", "-z", hash, "--", ...files.slice(i, i + 100)])],
              { cwd: state.worktree },
            )
            if (result.code !== 0) return yield* new SnapshotUnavailableError({ hash })
            for (const line of result.text.split("\0").filter(Boolean)) {
              const file = line.slice(line.indexOf("\t") + 1)
              const [mode, type, blob] = line.slice(0, line.indexOf("\t")).split(" ")
              if (type === "blob" && wanted.has(file)) found.set(file, { mode, hash: blob })
            }
          }
          return found
        })

        // The files that are on disk just as one tree has them: with this content, kind and mode, or not there at all.
        const matching = Effect.fnUntraced(function* (tree: ReadonlyMap<string, Entry | undefined>) {
          const held = [...tree].flatMap((item) => (item[1] ? [{ file: item[0], ...item[1] }] : []))
          const differ = !held.length
            ? new Set<string>()
            : yield* scratch((index) =>
                Effect.gen(function* () {
                  const read = yield* index(
                    ["update-index", "-z", "--index-info"],
                    encodeNulTerminatedPaths(held.map((item) => `${item.mode} ${item.hash}\t${item.file}`)),
                  )
                  // This index knows only names and content, so git must look into the files: that is auto-refresh.
                  const result = yield* index(["diff", "--no-ext-diff", "--no-renames", "--name-only", "-z"])
                  if (read.code !== 0 || result.code !== 0) return new Set(held.map((item) => item.file))
                  return new Set(result.text.split("\0").filter(Boolean))
                }),
              )
          return new Set(
            [...tree].filter((item) => (item[1] ? !differ.has(item[0]) : !present(item[0]))).map((item) => item[0]),
          )
        })

        // The files an undo changed, each as it was before it and right after it.
        const owned = Effect.fnUntraced(function* (undo: Pending) {
          if (!undo.after) {
            const before = yield* entries(undo.snapshot, [...targets(undo.patches).keys()])
            // A file the snapshot could not hold may have been there, so its absence says nothing.
            const missing = [...before].flatMap((item) => (item[1] ? [] : [item[0]]))
            const large = yield* leftOut(undo.snapshot)
            const ignored = yield* ignore(missing)
            return new Map(
              [...before]
                .filter((item) => item[1] || (!large.has(item[0]) && !ignored.has(item[0])))
                .map((item) => [item[0], { before: item[1], after: undefined as Entry | undefined }]),
            )
          }
          const result = yield* git(
            [
              ...quote,
              ...args(["diff-tree", "-r", "-z", "--raw", "--no-abbrev", "--no-renames", undo.snapshot, undo.after]),
            ],
            { cwd: state.worktree },
          )
          if (result.code !== 0) return yield* new SnapshotUnavailableError({ hash: undo.snapshot })
          const fields = result.text.split("\0")
          const entry = (mode: string, hash: string) => (/^1[02]0/.test(mode) ? { mode, hash } : undefined)
          return new Map(
            fields.flatMap((item, index) => {
              if (!item.startsWith(":") || index % 2) return []
              const [from, to, before, after] = item.slice(1).split(" ")
              return [[fields[index + 1], { before: entry(from, before), after: entry(to, after) }] as const]
            }),
          )
        })

        // What taking an undo back does: the files it writes, the ones it deletes and the ones it keeps.
        const compare = Effect.fnUntraced(function* (undo: Pending, overwrite: readonly string[] = []) {
          const own = yield* owned(undo)
          const still = undo.after
            ? yield* matching(new Map([...own].map((item) => [item[0], item[1].after])))
            : new Set<string>()
          const back = yield* matching(
            new Map([...own].filter((item) => !still.has(item[0])).map((item) => [item[0], item[1].before])),
          )
          const listed = new Set(overwrite)
          const rest = [...own].filter((item) => !back.has(item[0]))
          const go = rest.filter((item) => still.has(item[0]) || listed.has(item[0]))
          // The other spellings of a file this undo has a version of. They are that file, so none of them is deleted.
          const named = new Map([...own].flatMap((item) => (item[1].before ? [[fold(item[0]), item[0]] as const] : [])))
          const respelled = new Set(
            [...targets(undo.patches).keys(), ...own.keys()].filter((file) => {
              const other = named.get(fold(file))
              if (other === undefined || own.get(file)?.before) return false
              return sameFile(path.join(state.worktree, file), path.join(state.worktree, other))
            }),
          )
          const removed = new Set(
            go.filter((item) => !item[1].before && !respelled.has(item[0])).map((item) => item[0]),
          )
          // A checkout takes away a file where a folder must be, and a folder where a file must be. It may only when
          // everything that goes is the undo's own.
          const emptied = (folder: string): boolean => {
            const items = Result.try(() => readdirSync(path.join(state.worktree, folder), { withFileTypes: true }))
            if (Result.isFailure(items)) return false
            return items.success.every((item) => {
              const file = `${folder}/${item.name}`
              return item.isDirectory() ? emptied(file) : removed.has(file)
            })
          }
          const free = (file: string) => {
            const found = stand(file)
            if (found.kind === "none") return true
            if (found.kind === "folder") return emptied(file)
            return found.kind === "file" && (found.at === file || removed.has(found.at))
          }
          const written = go
            .flatMap((item) => (item[1].before ? [{ file: item[0], ...item[1].before }] : []))
            .filter((item) => free(item.file))
          const done = new Set([...removed, ...written.map((item) => item.file)])
          return {
            written,
            removed: [...removed],
            kept: rest.map((item) => item[0]).filter((file) => !done.has(file) && !respelled.has(file)),
            respelled,
          }
        })

        const restore = Effect.fnUntraced(function* (undo: Pending, overwrite?: readonly string[]) {
          return yield* locked(
            Effect.gen(function* () {
              yield* Effect.logInfo("restore", { commit: undo.snapshot })
              const plan = yield* compare(undo, overwrite)
              if (plan.kept.length)
                yield* Effect.logInfo("files changed since the undo, keeping them", { files: plan.kept.length })
              if (!plan.written.length && !plan.removed.length) return plan.kept
              // Checked first: a checkout takes the file on disk away before it finds out that it cannot read the other.
              const unreadable = yield* lost(plan.written.map((item) => item.hash))
              if (unreadable !== undefined)
                return yield* new SnapshotUnavailableError({ hash: undo.snapshot, file: plan.written[unreadable].file })
              const failed = (result: GitResult) =>
                Effect.logError("failed to restore snapshot", {
                  snapshot: undo.snapshot,
                  exitCode: result.code,
                  stderr: result.stderr,
                }).pipe(Effect.andThen(Effect.fail(new SnapshotUnavailableError({ hash: undo.snapshot }))))
              const index = yield* git([...quote, ...args(["update-index", "-z", "--index-info"])], {
                cwd: state.worktree,
                stdin: encodeNulTerminatedPaths([
                  ...[...plan.removed, ...plan.respelled].map(
                    (file) => `0 ${"0".repeat(undo.snapshot.length)}\t${file}`,
                  ),
                  ...plan.written.map((item) => `${item.mode} ${item.hash}\t${item.file}`),
                ]),
              })
              if (index.code !== 0) return yield* failed(index)
              if (plan.written.length) {
                const checkout = yield* git([...quote, ...args(["checkout-index", "-f", "-z", "--stdin"])], {
                  cwd: state.worktree,
                  stdin: encodeNulTerminatedPaths(plan.written.map((item) => item.file)),
                })
                if (checkout.code !== 0) return yield* failed(checkout)
              }
              // After the checkout, so a restore that fails has deleted nothing.
              for (const file of plan.removed) {
                if (!present(file)) continue
                yield* fs
                  .remove(path.join(state.worktree, file))
                  .pipe(Effect.mapError(() => new SnapshotUnavailableError({ hash: undo.snapshot, file })))
              }
              return plan.kept
            }),
          )
        })

        const changed = Effect.fnUntraced(function* (undo: Pending, next: readonly Patch[] = []) {
          const goal = targets(next)
          const files = new Set([...(yield* compare(undo)).kept, ...(undo.kept ?? []).filter((file) => goal.has(file))])
          const found = yield* Effect.forEach(
            Map.groupBy(files, (file) => goal.get(file) ?? undo.snapshot),
            Effect.fnUntraced(function* (group) {
              const old = yield* entries(group[0], group[1])
              const same = yield* matching(old)
              return group[1].filter((file) => !same.has(file)).map((file) => ({ file, removed: !old.get(file) }))
            }),
          )
          return found.flat().sort((a, b) => (a.file < b.file ? -1 : 1))
        })

        const undo = Effect.fnUntraced(function* (
          patches: readonly Patch[],
          pending?: Pending,
          overwrite: readonly string[] = [],
        ) {
          // A snapshot that is gone is found out before anything changes, so a refused undo leaves every file alone.
          const hashes = [...new Set(targets(patches).values())]
          const unreadable = yield* lost(hashes.map((hash) => `${hash}^{tree}`))
          if (unreadable !== undefined) return yield* new SnapshotUnavailableError({ hash: hashes[unreadable] })
          const kept = new Set([
            ...(pending ? yield* restore(pending, overwrite) : []),
            ...(pending?.kept ?? []).filter((file) => !overwrite.includes(file)),
          ])
          const rest = patches.map((item) => ({
            hash: item.hash,
            files: item.files.filter((file) => !kept.has(relative(file))),
          }))
          const snapshot = (yield* track()) || pending?.snapshot
          const left = kept.size ? { kept: [...kept] } : {}
          if (!snapshot) {
            yield* revert(rest)
            return left
          }

          // Only a file the snapshot holds as it is now can come back, so only those count as the undo's own. The others
          // are ignored or too large for a snapshot, and no tree may hold them.
          const files = [...targets(rest).keys()]
          const held = yield* matching(yield* entries(snapshot, files))
          const stamp = (file: string) => {
            const found = stand(file)
            if (found.kind !== "file" || found.at !== file) return found.kind
            return `${found.info.ino} ${found.info.mode} ${found.info.size} ${found.info.mtimeMs}`
          }
          const spelled = new Map([...held].map((file) => [fold(file), path.join(state.worktree, file)]))
          const loose = files
            .filter((file) => !held.has(file))
            .filter((file) => !sameFile(path.join(state.worktree, file), spelled.get(fold(file)) ?? ""))
          const stamps = new Map(files.map((file) => [file, stamp(file)]))
          yield* revert(rest)
          const moved = new Set(files.filter((file) => stamp(file) !== stamps.get(file)))
          const own = [...moved].filter((file) => held.has(file))
          const standing = own.filter(present)
          const ignored = yield* ignore(standing)
          const stored = standing.filter((file) => !ignored.has(file))
          const uncovered = pending?.uncovered || ignored.size > 0 || loose.some((file) => moved.has(file))
          const after = yield* scratch((index) =>
            Effect.gen(function* () {
              const staged = new Set(stored)
              const cleared = own.filter((file) => !staged.has(file))
              const steps = [
                { cmd: ["read-tree", snapshot] },
                {
                  cmd: ["update-index", "-z", "--index-info"],
                  stdin: cleared.map((file) => `0 ${"0".repeat(snapshot.length)}\t${file}`),
                },
                { cmd: ["update-index", "--add", "--remove", "--replace", "-z", "--stdin"], stdin: stored },
              ].filter((step) => !step.stdin || step.stdin.length)
              for (const step of [...steps, { cmd: ["write-tree"], stdin: undefined }]) {
                const result = yield* index(step.cmd, step.stdin && encodeNulTerminatedPaths(step.stdin))
                if (result.code === 0 && step.cmd[0] === "write-tree") return result.text.trim()
                if (result.code === 0) continue
                yield* Effect.logWarning("failed to record the folder after an undo", { stderr: result.stderr })
                return
              }
            }),
          )
          if (after) yield* anchor(after)
          return { snapshot, ...(after ? { after } : {}), ...left, ...(uncovered ? { uncovered: true } : {}) }
        })

        const diff = Effect.fnUntraced(function* (hash: string) {
          return yield* locked(
            Effect.gen(function* () {
              yield* add()
              const result = yield* git(
                [...quote, ...args(["diff", "--cached", "--no-ext-diff", "--no-renames", hash, "--", "."])],
                {
                  cwd: state.worktree,
                },
              )
              if (result.code !== 0) {
                yield* Effect.logWarning("failed to get diff", {
                  hash,
                  exitCode: result.code,
                  stderr: result.stderr,
                })
                return ""
              }
              return result.text.trim()
            }),
          )
        })

        const diffFull = Effect.fnUntraced(function* (from: string, to: string) {
          return yield* locked(
            Effect.gen(function* () {
              type Row = {
                file: string
                status: "added" | "deleted" | "modified"
                binary: boolean
                additions: number
                deletions: number
              }

              type Ref = {
                file: string
                side: "before" | "after"
                ref: string
              }

              const show = Effect.fnUntraced(function* (row: Row) {
                if (row.binary) return ["", ""]
                if (row.status === "added") {
                  return [
                    "",
                    yield* git([...cfg, ...args(["show", `${to}:${row.file}`])]).pipe(Effect.map((item) => item.text)),
                  ]
                }
                if (row.status === "deleted") {
                  return [
                    yield* git([...cfg, ...args(["show", `${from}:${row.file}`])]).pipe(
                      Effect.map((item) => item.text),
                    ),
                    "",
                  ]
                }
                return yield* Effect.all(
                  [
                    git([...cfg, ...args(["show", `${from}:${row.file}`])]).pipe(Effect.map((item) => item.text)),
                    git([...cfg, ...args(["show", `${to}:${row.file}`])]).pipe(Effect.map((item) => item.text)),
                  ],
                  { concurrency: 2 },
                )
              })

              const load = Effect.fnUntraced(
                function* (rows: Row[]) {
                  const refs = rows.flatMap((row) => {
                    if (row.binary) return []
                    if (row.status === "added")
                      return [{ file: row.file, side: "after", ref: `${to}:${row.file}` } satisfies Ref]
                    if (row.status === "deleted") {
                      return [{ file: row.file, side: "before", ref: `${from}:${row.file}` } satisfies Ref]
                    }
                    return [
                      { file: row.file, side: "before", ref: `${from}:${row.file}` } satisfies Ref,
                      { file: row.file, side: "after", ref: `${to}:${row.file}` } satisfies Ref,
                    ]
                  })
                  if (!refs.length) return new Map<string, { before: string; after: string }>()

                  const batch = yield* appProcess.run(
                    ChildProcess.make("git", [...cfg, ...args(["cat-file", "--batch"])], {
                      cwd: state.directory,
                      extendEnv: true,
                    }),
                    { stdin: refs.map((item) => item.ref).join("\n") + "\n" },
                  )
                  if (batch.exitCode !== 0) {
                    yield* Effect.logInfo(
                      "git cat-file --batch failed during snapshot diff, falling back to per-file git show",
                      {
                        stderr: batch.stderr.toString("utf8"),
                        refs: refs.length,
                      },
                    )
                    return
                  }
                  const out = batch.stdout

                  const fail = (msg: string, extra?: Record<string, string>) => {
                    return undefined
                  }

                  const map = new Map<string, { before: string; after: string }>()
                  const dec = new TextDecoder()
                  let i = 0
                  for (const ref of refs) {
                    let end = i
                    while (end < out.length && out[end] !== 10) end += 1
                    if (end >= out.length) {
                      return fail(
                        "git cat-file --batch returned a truncated header during snapshot diff, falling back to per-file git show",
                      )
                    }

                    const head = dec.decode(out.slice(i, end))
                    i = end + 1
                    const hit = map.get(ref.file) ?? { before: "", after: "" }
                    if (head.endsWith(" missing")) {
                      map.set(ref.file, hit)
                      continue
                    }

                    const match = head.match(/^[0-9a-f]+ blob (\d+)$/)
                    if (!match) {
                      return fail(
                        "git cat-file --batch returned an unexpected header during snapshot diff, falling back to per-file git show",
                        { head },
                      )
                    }

                    const size = Number(match[1])
                    if (!Number.isInteger(size) || size < 0 || i + size >= out.length || out[i + size] !== 10) {
                      return fail(
                        "git cat-file --batch returned truncated content during snapshot diff, falling back to per-file git show",
                        { head },
                      )
                    }

                    const text = dec.decode(out.slice(i, i + size))
                    if (ref.side === "before") hit.before = text
                    if (ref.side === "after") hit.after = text
                    map.set(ref.file, hit)
                    i += size + 1
                  }

                  if (i !== out.length) {
                    return fail(
                      "git cat-file --batch returned trailing data during snapshot diff, falling back to per-file git show",
                    )
                  }

                  return map
                },
                Effect.scoped,
                Effect.catch(() =>
                  Effect.succeed<Map<string, { before: string; after: string }> | undefined>(undefined),
                ),
              )

              const result: FileDiff[] = []
              const status = new Map<string, "added" | "deleted" | "modified">()

              // -z for the reason patch() gives: without it a quoted name never matches the file it names.
              const statuses = yield* git(
                [
                  ...quote,
                  ...args(["diff", "--no-ext-diff", "--name-status", "--no-renames", "-z", from, to, "--", "."]),
                ],
                { cwd: state.directory },
              )

              // Each entry is the status, then the path, both NUL-terminated.
              const fields = statuses.text.split("\0")
              for (let i = 0; i + 1 < fields.length; i += 2) {
                const code = fields[i]
                const file = fields[i + 1]
                if (!code || !file) continue
                status.set(file, code.startsWith("A") ? "added" : code.startsWith("D") ? "deleted" : "modified")
              }

              const numstat = yield* git(
                [...quote, ...args(["diff", "--no-ext-diff", "--no-renames", "--numstat", "-z", from, to, "--", "."])],
                {
                  cwd: state.directory,
                },
              )

              const rows = numstat.text
                .split("\0")
                .filter(Boolean)
                .flatMap((line) => {
                  // The path itself may hold a tab.
                  const [adds, dels] = line.split("\t")
                  const file = line.split("\t").slice(2).join("\t")
                  if (!file) return []
                  const binary = adds === "-" && dels === "-"
                  const additions = binary ? 0 : parseInt(adds)
                  const deletions = binary ? 0 : parseInt(dels)
                  return [
                    {
                      file,
                      status: status.get(file) ?? "modified",
                      binary,
                      additions: Number.isFinite(additions) ? additions : 0,
                      deletions: Number.isFinite(deletions) ? deletions : 0,
                    } satisfies Row,
                  ]
                })

              // Hide ignored-file removals from the user-facing diff output.
              const ignored = yield* ignore(rows.map((r) => r.file))
              if (ignored.size > 0) {
                const filtered = rows.filter((r) => !ignored.has(r.file))
                rows.length = 0
                rows.push(...filtered)
              }

              const step = 100
              const patch = (file: string, before: string, after: string) =>
                formatPatch(structuredPatch(file, file, before, after, "", "", { context: Number.MAX_SAFE_INTEGER }))

              for (let i = 0; i < rows.length; i += step) {
                const run = rows.slice(i, i + step)
                const text = yield* load(run)

                for (const row of run) {
                  const hit = text?.get(row.file) ?? { before: "", after: "" }
                  const [before, after] = row.binary ? ["", ""] : text ? [hit.before, hit.after] : yield* show(row)
                  result.push({
                    file: row.file,
                    patch: row.binary ? "" : patch(row.file, before, after),
                    additions: row.additions,
                    deletions: row.deletions,
                    status: row.status,
                  })
                }
              }

              return result
            }),
          )
        })

        if (!isolated)
          yield* cleanup().pipe(
            Effect.catchCause((cause) => Effect.logError("cleanup loop failed", { cause: Cause.pretty(cause) })),
            Effect.repeat(Schedule.spaced(Duration.hours(1))),
            Effect.delay(Duration.minutes(1)),
            Effect.forkScoped,
          )

        // Deleting one of this project's sessions sweeps its pins once deletions stop arriving, rather than at the next
        // day's sweep, so deleting many sessions reads the database once. Other folders of the project sweep at the same
        // time and share that read.
        const scope = yield* Scope.Scope
        const unsubscribe = yield* events.listen((event) => {
          if (isolated || event.type !== SessionV1.Event.Deleted.type) return Effect.void
          const data = event.data
          if (typeof data !== "object" || data === null || !("info" in data)) return Effect.void
          const info = data.info
          if (typeof info !== "object" || info === null || !("projectID" in info)) return Effect.void
          if (info.projectID !== ctx.project.id) return Effect.void
          reads.deleted += 1
          swept.delete(state.gitdir)
          cache.deleted = Date.now()
          if (cache.sweep) return Effect.void
          cache.sweep = true
          const settled: Effect.Effect<void> = Effect.suspend(() => {
            const left = cache.deleted + settle - Date.now()
            return left > 0 ? Effect.sleep(Duration.millis(left)).pipe(Effect.andThen(settled)) : Effect.void
          })
          return settled.pipe(
            Effect.andThen(
              Effect.gen(function* () {
                cache.sweep = false
                if (!(yield* enabled())) return
                if (!(yield* exists(state.gitdir))) return
                yield* release()
              }),
            ),
            Effect.catchCause((cause) => Effect.logWarning("snapshot sweep failed", { cause: Cause.pretty(cause) })),
            Effect.forkIn(scope),
            Effect.asVoid,
          )
        })
        yield* Effect.addFinalizer(() => unsubscribe)

        return { cleanup, track, patch, undo, restore, changed, revert, diff, diffFull }
      }),
    )

    return Service.of({
      init: Effect.fn("Snapshot.init")(function* () {
        yield* InstanceState.get(state)
      }),
      cleanup: Effect.fn("Snapshot.cleanup")(function* () {
        return yield* InstanceState.useEffect(state, (s) => s.cleanup())
      }),
      track: Effect.fn("Snapshot.track")(function* () {
        return yield* InstanceState.useEffect(state, (s) => s.track())
      }),
      patch: Effect.fn("Snapshot.patch")(function* (hash: string) {
        return yield* InstanceState.useEffect(state, (s) => s.patch(hash))
      }),
      undo: Effect.fn("Snapshot.undo")(function* (
        patches: readonly Patch[],
        pending?: Pending,
        overwrite?: readonly string[],
      ) {
        return yield* InstanceState.useEffect(state, (s) => s.undo(patches, pending, overwrite))
      }),
      restore: Effect.fn("Snapshot.restore")(function* (undo: Pending, overwrite?: readonly string[]) {
        return yield* InstanceState.useEffect(state, (s) => s.restore(undo, overwrite))
      }),
      changed: Effect.fn("Snapshot.changed")(function* (undo: Pending, next?: readonly Patch[]) {
        return yield* InstanceState.useEffect(state, (s) => s.changed(undo, next))
      }),
      revert: Effect.fn("Snapshot.revert")(function* (patches: Patch[]) {
        return yield* InstanceState.useEffect(state, (s) => s.revert(patches))
      }),
      diff: Effect.fn("Snapshot.diff")(function* (hash: string) {
        return yield* InstanceState.useEffect(state, (s) => s.diff(hash))
      }),
      diffFull: Effect.fn("Snapshot.diffFull")(function* (from: string, to: string) {
        return yield* InstanceState.useEffect(state, (s) => s.diffFull(from, to))
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [FSUtil.node, AppProcess.node, Config.node, Database.node, EventV2.node],
})

export * as Snapshot from "."
