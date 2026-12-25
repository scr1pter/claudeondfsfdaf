export * as FileUndo from "./file-undo"

import { randomUUID } from "node:crypto"
import { chmod, chown, lstat, mkdir, open, readFile, rename, rm, rmdir, unlink } from "node:fs/promises"
import path from "node:path"
import { formatPatch, structuredPatch } from "diff"
import { Context, Effect, Layer, Schema } from "effect"
import { Database } from "@vectordevai/core/database/database"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Watcher } from "@vectordevai/core/filesystem/watcher"
import { FSUtil } from "@vectordevai/core/fs-util"
import { PositiveInt } from "@vectordevai/core/schema"
import { MessageOrder } from "@vectordevai/core/session/message-order"
import { FileBlock } from "@vectordevai/core/util/file-block"
import { LockFs } from "@vectordevai/core/util/lock-fs"
import { InstanceState } from "@/effect/instance-state"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Git } from "@/git"
import { MessageV2 } from "@/session/message-v2"
import { MessageID, SessionID } from "@/session/schema"
import { Session } from "@/session/session"
import { SessionStatus } from "@/session/status"
import { SessionSummary } from "@/session/summary"
import { UndoNotes } from "@/session/undo-notes"
import { Snapshot } from "@/snapshot"
import { FileLock } from "@/tool/file-lock"
import { FileState } from "@/tool/file-state"
import { Vcs } from "./vcs"

/**
 * Takes one block of a change out of a file on disk, and puts it back. The block is found again in a comparison made
 * now, never by the line numbers a viewer drew, and only a block that is still exactly the one drawn is touched.
 */

/** What the diff was drawn from: the working tree against HEAD or the branch's base, or one turn's own changes. */
export const Source = Schema.Literals(["git", "branch", "turn"])

export const Input = Schema.Struct({
  file: Schema.String.annotate({ description: "The path the diff names: relative to the repository's root" }),
  source: Source,
  sessionID: Schema.optional(SessionID),
  messageID: Schema.optional(MessageID),
  block: Schema.Struct({
    line: PositiveInt.annotate({ description: "First line of the block in the version the file is compared with" }),
    before: Schema.String,
    after: Schema.String,
  }),
})
export type Input = typeof Input.Type

export const Result = Schema.Struct({
  id: Schema.String,
  file: Schema.String,
  change: Schema.Literals(["block", "file-removed", "file-restored"]),
}).annotate({ identifier: "FileUndoResult" })
export type Result = typeof Result.Type

export const RestoreInput = Schema.Struct({ id: Schema.String, file: Schema.String })
export type RestoreInput = typeof RestoreInput.Type

export const RestoreResult = Schema.Struct({ file: Schema.String }).annotate({ identifier: "FileUndoRestoreResult" })
export type RestoreResult = typeof RestoreResult.Type

export const Reason = Schema.Literals(["busy", "changed", "unsupported", "read-only", "too-large", "expired", "failed"])

export class UndoError extends Schema.TaggedErrorClass<UndoError>()("FileUndoError", {
  message: Schema.String,
  reason: Reason,
}) {}

export interface Interface {
  readonly undo: (input: Input) => Effect.Effect<Result, UndoError>
  readonly restore: (input: RestoreInput) => Effect.Effect<RestoreResult, UndoError>
}

export class Service extends Context.Service<Service, Interface>()("@vector/FileUndo") {}

/** A file as it is on disk; its content as a byte string, so nothing in it is lost to an encoding. */
type Disk = {
  readonly content: string
  readonly mode: number
  /** Who the file belongs to; none for a file that is made new. */
  readonly owner?: { readonly uid: number; readonly gid: number }
}

type Turn = {
  readonly sessionID: SessionID
  readonly messageID: MessageID
  readonly index: number
  readonly diff: Snapshot.FileDiff
  readonly base: readonly string[]
  /** The turn's version of the file without the block; none when the whole file left the turn's changes. */
  readonly change?: FileBlock.Change
}

type Undone = {
  readonly directory: string
  readonly file: string
  readonly sessions: readonly string[]
  /** Every file whose text this may be: this one, and those a rename could have moved it from or to. */
  readonly names?: readonly string[]
  readonly turn?: Turn
  readonly change:
    | ({ readonly kind: "block"; readonly was: string } & Pick<FileBlock.Change, "start" | "removed" | "put">)
    | { readonly kind: "file-removed"; readonly disk: Disk }
    | {
        readonly kind: "file-restored"
        readonly content: string
        readonly created?: string
        readonly indexed: boolean
      }
}

// The Changes view leaves the text of a larger diff out, so no block of it can be asked for.
const MAX_BYTES = 10_000_000
// Undone blocks are kept for the notice that offers them back, for as long as this process runs.
const MAX_RECORDS = 100
const MAX_RECORD_BYTES = 64_000_000
const MAX_NAMES = 1_000

const refuse = (reason: typeof Reason.Type, message: string) => new UndoError({ reason, message })
const CHANGED = "The file changed since this diff was drawn, so nothing was changed. Look at the diff again."

const io = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => refuse("failed", `Nothing was changed: ${LockFs.describe(cause)}`),
  })

// Windows refuses to replace or delete a file while another program reads it, usually for a moment.
const settled = (run: () => Promise<void>, start = performance.now()): Promise<void> =>
  run().catch(async (cause) => {
    if (process.platform !== "win32" || !LockFs.isTransient(cause)) throw cause
    if (performance.now() - start > LockFs.TRANSIENT_WINDOW_MS) throw cause
    await new Promise((resolve) => setTimeout(resolve, LockFs.TRANSIENT_MAX_DELAY_MS))
    return settled(run, start)
  })

const look = Effect.fnUntraced(function* (directory: string, target: string) {
  const info = yield* io(() =>
    lstat(target).catch((cause) => {
      if (LockFs.isGone(cause)) return undefined
      throw cause
    }),
  )
  if (!FSUtil.writableInside(directory, target))
    return yield* refuse(
      "unsupported",
      info?.isSymbolicLink()
        ? "This is a link to another file, so Vector does not change it."
        : info?.isFile() && info.nlink > 1
          ? "This file has a second name (a hard link), so Vector does not change it."
          : "This is not a plain file inside the repository, so Vector does not change it.",
    )
  if (!info) return
  if ((info.mode & 0o200) === 0) return yield* refuse("read-only", "The file is read-only, so nothing was changed.")
  if (info.size > MAX_BYTES) return yield* refuse("too-large", "The file is too large to undo a part of it.")
  return {
    content: (yield* io(() => readFile(target))).toString("latin1"),
    mode: info.mode & 0o7777,
    owner: { uid: info.uid, gid: info.gid },
  } satisfies Disk
})

// An editor or a formatter does not take Vector's lock, so the file is compared once more right before it is replaced.
const unchanged = Effect.fnUntraced(function* (directory: string, target: string, was: Disk | undefined) {
  if ((yield* look(directory, target))?.content !== was?.content) return yield* refuse("changed", CHANGED)
})

const replace = Effect.fnUntraced(function* (input: {
  readonly directory: string
  readonly target: string
  readonly was?: Disk
  readonly next: Disk
}) {
  const temp = path.join(path.dirname(input.target), `.vector-undo-${randomUUID()}`)
  yield* io(async () => {
    // A new file gets the permissions this computer gives new files; one that was there gets its own back.
    const handle = await open(temp, "wx", input.next.owner ? 0o600 : input.next.mode)
    await handle
      .writeFile(Buffer.from(input.next.content, "latin1"))
      .then(() => handle.sync())
      .finally(() => handle.close())
    const owner = input.next.owner
    if (!owner) return
    const made = await lstat(temp)
    if (process.platform !== "win32" && (made.uid !== owner.uid || made.gid !== owner.gid))
      await chown(temp, owner.uid, owner.gid)
    await chmod(temp, input.next.mode)
  }).pipe(
    Effect.andThen(unchanged(input.directory, input.target, input.was)),
    Effect.andThen(io(() => settled(() => rename(temp, input.target)))),
    Effect.ensuring(Effect.promise(() => rm(temp, { force: true }).catch(() => undefined))),
  )
})

const patch = (file: string, before: string, after: string) =>
  formatPatch(structuredPatch(file, file, before, after, "", "", { context: Number.MAX_SAFE_INTEGER }))

const listed = (sign: "-" | "+", lines: readonly string[]) =>
  lines.map((line) => sign + FileBlock.text(line).replace(/\r?\n$/, ""))

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const git = yield* Git.Service
    const vcs = yield* Vcs.Service
    const snapshot = yield* Snapshot.Service
    const sessions = yield* Session.Service
    const status = yield* SessionStatus.Service
    const events = yield* EventV2Bridge.Service
    const database = yield* Database.Service
    const records = new Map<string, Undone>()

    const weight = (record: Undone) => {
      if (record.change.kind === "block") return record.change.was.length
      if (record.change.kind === "file-removed") return record.change.disk.content.length
      return record.change.content.length
    }
    const keep = (id: string, record: Undone) => {
      records.set(id, record)
      const newest = [...records].toReversed()
      const sizes = newest.map((item) => weight(item[1]))
      newest
        .filter(
          (_, index) =>
            index > 0 &&
            (index >= MAX_RECORDS || sizes.slice(0, index + 1).reduce((sum, size) => sum + size, 0) > MAX_RECORD_BYTES),
        )
        .forEach((item) => records.delete(item[0]))
    }

    // An agent may write anywhere in the checkout, also when only a subfolder of it is open. The agent's tools take the
    // same file lock and check the file against what they last read, so a run that starts right after this still cannot
    // write over the undo.
    const idle = Effect.fnUntraced(function* () {
      const ctx = yield* InstanceState.context
      if (yield* status.working(ctx.worktree))
        return yield* refuse(
          "busy",
          "An agent is still working in this folder. Wait for it to finish, or stop it, and try again.",
        )
    })

    const published = (target: string, event: "add" | "change" | "unlink") =>
      events.publish(Watcher.Event.Updated, { file: target, event })

    const tracked = Effect.fnUntraced(function* (source: "git" | "branch", file: string) {
      const ctx = yield* InstanceState.context
      const against = yield* vcs.base(source).pipe(Effect.mapError((error) => refuse("failed", error.message)))
      if (!against) return yield* refuse("changed", CHANGED)
      const spec = `:(top,literal)${file}`
      const run = Effect.fnUntraced(function* (args: string[]) {
        const result = yield* git.run(args, { cwd: ctx.worktree })
        if (result.exitCode === 0) return result.stdout.toString("latin1")
        return yield* refuse("failed", "Git could not compare this file, so nothing was changed.")
      })
      const added = Effect.fnUntraced(function* () {
        const entry = yield* run([
          "status",
          "--porcelain=v1",
          "-z",
          "--untracked-files=all",
          "--no-renames",
          "--",
          spec,
        ])
        if (entry.startsWith("??") || (!against.ref && entry.startsWith("A"))) return { status: "added" as const }
        return yield* refuse("changed", CHANGED)
      })
      const ref = against.ref
      if (!ref) return yield* added()
      const codes = (yield* run(["diff", "--no-ext-diff", "--no-renames", "--name-status", "-z", ref, "--", spec]))
        .split("\0")
        .filter((_, index) => index % 2 === 0)
        .filter(Boolean)
      if (codes.length === 0) return yield* added()
      if (codes.length > 1 || !["A", "D", "M"].includes(codes[0]))
        return yield* refuse(
          "unsupported",
          codes.some((code) => code.startsWith("U"))
            ? "This file has a merge conflict. Resolve it first."
            : "Git records more than a change of text here, so Vector does not undo a part of it.",
        )
      // Git holds these files in another form than the one on disk, so its lines are not the file's.
      const converted = Effect.fnUntraced(function* () {
        const values = (yield* run(["check-attr", "-z", "filter", "working-tree-encoding", "ident", "--", file])).split(
          "\0",
        )
        return values.some((value, index) => index % 3 === 2 && value !== "unspecified" && value !== "unset")
      })
      // A diff driver may show a file as another text than it holds, such as the words of a document.
      const redrawn = Effect.fnUntraced(function* () {
        const driver = (yield* run(["check-attr", "-z", "diff", "--", file])).split("\0")[2]
        if (!driver || ["unspecified", "unset", "set"].includes(driver)) return false
        return (yield* git.run(["config", "--get", `diff.${driver}.textconv`], { cwd: ctx.worktree })).exitCode === 0
      })
      if (codes[0] === "A") return { status: "added" as const }
      if (codes[0] === "D") {
        const entry = /^(\d+) blob /.exec(yield* run(["ls-tree", "-z", "--full-tree", ref, "--", file]))?.[1]
        if ((entry !== "100644" && entry !== "100755") || (yield* converted()))
          return yield* refuse("unsupported", "Git cannot bring this file back exactly, so nothing was changed.")
        return {
          status: "deleted" as const,
          stored: yield* run(["cat-file", "blob", `${ref}:${file}`]),
          // As a checkout would write it, with the line endings this repository uses on this computer.
          content: yield* run(["cat-file", "--filters", `${ref}:${file}`]),
          mode: entry === "100755" ? 0o777 : 0o666,
          index: (yield* run(["ls-files", "-z", "--", spec])) === "",
        }
      }
      const drawn = FileBlock.sides(
        yield* run([
          "diff",
          "--patch",
          "--no-ext-diff",
          "--no-renames",
          "--no-color",
          "--unified=2147483647",
          ref,
          "--",
          spec,
        ]),
      )
      if (!drawn) return yield* refuse("unsupported", "There is no block of text to undo in this file.")
      return { status: "modified" as const, base: drawn.before, drawn: drawn.after, converted, redrawn }
    })

    const turn = Effect.fnUntraced(function* (input: Input) {
      const sessionID = input.sessionID
      const messageID = input.messageID
      if (!sessionID || !messageID) return yield* refuse("changed", CHANGED)
      const ctx = yield* InstanceState.context
      const session = yield* sessions.get(sessionID).pipe(Effect.mapError(() => refuse("changed", CHANGED)))
      const message = yield* MessageV2.getInfo({ sessionID, messageID }).pipe(
        Effect.provideService(Database.Service, database),
        Effect.mapError(() => refuse("changed", CHANGED)),
      )
      const diffs = message.role === "user" ? (message.summary?.diffs ?? []) : []
      const index = diffs.findIndex((item) => item.file === input.file)
      if (session.directory !== ctx.directory || index < 0) return yield* refuse("changed", CHANGED)
      const diff = diffs[index]
      const drawn = FileBlock.sides(FileBlock.bytes(diff.patch ?? ""))
      if (!drawn) return yield* refuse("unsupported", "There is no block of text to undo in this file.")
      return {
        status: diff.status ?? ("modified" as const),
        base: drawn.before,
        drawn: drawn.after,
        turn: { sessionID, messageID, index, diff, base: drawn.before } satisfies Turn,
      }
    })

    // A rename shows as one file gone and another new, and nothing says which belong together. So the text of a file that
    // is there may have been that of any file that is gone, and the other way round, also of one undone before. None when
    // git cannot tell, or tells of too many.
    const namesOf = Effect.fnUntraced(function* (input: Input, there: boolean) {
      const ctx = yield* InstanceState.context
      const base = input.source === "branch" ? yield* vcs.base("branch").pipe(Effect.option) : undefined
      if (base?._tag === "None") return
      const ref = base?.value?.ref
      const list = Effect.fnUntraced(function* (args: string[]) {
        const result = yield* git.run(args, { cwd: ctx.worktree })
        return result.exitCode === 0 ? result.stdout.toString("utf8").split("\0") : undefined
      })
      const working = yield* list(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"])
      const branch = ref ? yield* list(["diff", "--no-ext-diff", "--no-renames", "--name-status", "-z", ref]) : []
      if (!working || !branch) return
      const message =
        input.sessionID && input.messageID
          ? yield* MessageV2.getInfo({ sessionID: input.sessionID, messageID: input.messageID }).pipe(
              Effect.provideService(Database.Service, database),
              Effect.option,
            )
          : undefined
      const diffs = message?._tag === "Some" && message.value.role === "user" ? message.value.summary?.diffs : undefined
      const files = [
        ...working.flatMap((item) => ((there ? /^(D|.D)/ : /^(A|.A|\?\?)/).test(item) ? [item.slice(3)] : [])),
        ...branch.flatMap((item, index) =>
          index % 2 === 1 && branch[index - 1] === (there ? "D" : "A") ? [item] : [],
        ),
        ...(diffs ?? []).flatMap((item) =>
          item.file && item.status === (there ? "deleted" : "added") ? [item.file] : [],
        ),
        ...[...records.values()].flatMap((item) =>
          item.directory === ctx.directory && item.change.kind === (there ? "file-restored" : "file-removed")
            ? [item.file]
            : [],
        ),
      ]
      const names = [...new Set([input.file, ...files])].map((file) => path.resolve(ctx.worktree, file))
      return names.length > MAX_NAMES ? undefined : names
    })

    // The turns' changes usually list what the comparison with git shows as well. Where the last turn that changed the
    // file holds exactly this one, and the file was still as that turn left it, it leaves them with the undo and returns
    // with it, as in the turn view. A block that an earlier turn made in a file a later one changed too stays counted.
    const shared = Effect.fnUntraced(function* (
      input: Input,
      file: { readonly was?: string; readonly next?: string; readonly line?: number },
    ) {
      const sessionID = input.sessionID
      if (!sessionID) return
      const revert = (yield* sessions.get(sessionID).pipe(Effect.orElseSucceed(() => undefined)))?.revert
      const messages = yield* sessions.messages({ sessionID }).pipe(Effect.orElseSucceed(() => []))
      const order = revert && MessageOrder.to(messages, revert.messageID)
      const last = messages.findLast(
        (item) =>
          item.info.role === "user" &&
          (!order || order(item) < 0) &&
          item.info.summary?.diffs?.some((diff) => diff.file === input.file),
      )
      if (!last) return
      const found = yield* turn({ ...input, messageID: last.info.id }).pipe(Effect.option)
      if (found._tag === "None") return
      const own = found.value
      const whole = (lines: readonly string[]) => FileBlock.text(lines.join(""))
      if (file.was === undefined)
        return own.status === "deleted" && matches(file.next ?? "", whole(own.base)) ? own.turn : undefined
      if (!matches(file.was, whole(own.drawn))) return
      if (file.next === undefined) return own.status === "added" ? own.turn : undefined
      const run = FileBlock.runs(own.base.map(FileBlock.text), own.drawn.map(FileBlock.text))?.find(
        (item) => item.after.start === file.line,
      )
      if (!run || own.status !== "modified") return
      const change = FileBlock.undo({
        disk: own.drawn,
        base: own.base,
        fold: false,
        block: {
          line: run.before.start + 1,
          before: whole(own.base.slice(run.before.start, run.before.start + run.before.count)),
          after: whole(own.drawn.slice(run.after.start, run.after.start + run.after.count)),
        },
      })
      if (typeof change === "string" || !matches(file.next, whole(change.lines))) return
      return { ...own.turn, change } satisfies Turn
    })

    // The snapshot the turn started from. Only its own checkout writes the file as it was: bytes, mode and endings.
    const opening = Effect.fnUntraced(function* (input: Turn) {
      const messages = yield* sessions
        .messages({ sessionID: input.sessionID })
        .pipe(Effect.mapError(() => refuse("changed", CHANGED)))
      return messages
        .filter(
          (item) =>
            item.info.id === input.messageID ||
            (item.info.role === "assistant" && item.info.parentID === input.messageID),
        )
        .flatMap((item) => item.parts)
        .flatMap((part) => (part.type === "step-start" && part.snapshot ? [part.snapshot] : []))
        .at(0)
    })

    // The turn's record is what the Changes view draws, so the block leaves it with the undo and returns with it.
    const rewrite = Effect.fnUntraced(function* (
      input: Turn,
      update: (diffs: readonly Snapshot.FileDiff[]) => Snapshot.FileDiff[],
    ) {
      const message = yield* MessageV2.getInfo(input).pipe(
        Effect.provideService(Database.Service, database),
        Effect.option,
      )
      if (message._tag === "None" || message.value.role !== "user") return
      yield* sessions.updateMessage({
        ...message.value,
        summary: { ...message.value.summary, diffs: update(message.value.summary?.diffs ?? []) },
      })
      const messages = yield* sessions.messages({ sessionID: input.sessionID }).pipe(Effect.orElseSucceed(() => []))
      const session = yield* sessions.get(input.sessionID).pipe(Effect.orElseSucceed(() => undefined))
      yield* SessionSummary.publish(sessions, events, {
        sessionID: input.sessionID,
        diff: SessionSummary.total(yield* SessionSummary.left(snapshot, messages, session?.revert)),
      })
    })
    const entry = (input: Turn, after: readonly string[]): Snapshot.FileDiff[] => {
      const runs = FileBlock.runs(input.base, after) ?? []
      if (runs.length === 0) return []
      return [
        {
          ...input.diff,
          patch: patch(input.diff.file ?? "", FileBlock.text(input.base.join("")), FileBlock.text(after.join(""))),
          additions: runs.reduce((sum, run) => sum + run.after.count, 0),
          deletions: runs.reduce((sum, run) => sum + run.before.count, 0),
        },
      ]
    }

    const finish = Effect.fnUntraced(function* (input: {
      readonly record: Undone
      readonly target: string
      readonly event: "add" | "change" | "unlink"
      readonly diff: readonly string[]
    }) {
      const id = randomUUID()
      keep(id, input.record)
      const stamp = yield* FileState.stamp(input.target).pipe(Effect.orElseSucceed(() => undefined))
      if (stamp) FileState.userUndid(input.target, stamp)
      UndoNotes.add(input.record.sessions, {
        id,
        file: input.record.file,
        target: input.target,
        names: input.record.names,
        action: "undid",
        diff: input.diff.join("\n"),
      })
      const recorded = input.record.turn
      if (recorded)
        yield* rewrite(recorded, (diffs) =>
          diffs.flatMap((item) => {
            if (item.file !== input.record.file) return [item]
            return recorded.change ? entry(recorded, recorded.change.lines) : []
          }),
        )
      yield* published(input.target, input.event)
      return { id, file: input.record.file, change: input.record.change.kind } satisfies Result
    })

    const undo = Effect.fn("FileUndo.undo")(function* (input: Input) {
      const ctx = yield* InstanceState.context
      if (ctx.project.vcs !== "git")
        return yield* refuse("unsupported", "Vector keeps no earlier version of the files in a folder without Git.")
      const target = path.resolve(ctx.worktree, input.file)
      return yield* FileLock.withFiles([target])(
        Effect.gen(function* () {
          yield* idle()
          const disk = yield* look(ctx.directory, target)
          const compared = input.source === "turn" ? yield* turn(input) : yield* tracked(input.source, input.file)
          const record = {
            directory: ctx.directory,
            file: input.file,
            sessions: [...new Set([...(input.sessionID ? [input.sessionID] : []), ...FileState.readers(target)])],
            names: yield* namesOf(input, compared.status !== "deleted"),
          }

          if (compared.status === "added") {
            if (!disk || input.block.before !== "" || !matches(disk.content, input.block.after))
              return yield* refuse("changed", CHANGED)
            yield* unchanged(ctx.directory, target, disk)
            yield* io(() => settled(() => unlink(target)))
            return yield* finish({
              record: {
                ...record,
                turn: "turn" in compared ? compared.turn : yield* shared(input, { was: disk.content }),
                change: { kind: "file-removed", disk },
              },
              target,
              event: "unlink",
              diff: listed("-", FileBlock.lines(disk.content)),
            })
          }

          if (compared.status === "deleted") {
            if (disk || input.block.after !== "") return yield* refuse("changed", CHANGED)
            const stored = "stored" in compared ? compared.stored : compared.base.join("")
            if (FileBlock.text(stored) !== input.block.before) return yield* refuse("changed", CHANGED)
            const created = yield* io(() => mkdir(path.dirname(target), { recursive: true }))
            const written = yield* Effect.gen(function* () {
              if ("content" in compared) {
                yield* replace({
                  directory: ctx.directory,
                  target,
                  next: { content: compared.content, mode: compared.mode },
                })
                return compared.content
              }
              const from = yield* opening(compared.turn)
              if (from)
                yield* snapshot
                  .revert([{ hash: from, files: [target] }])
                  .pipe(Effect.mapError(() => refuse("expired", "Vector no longer has the version from before.")))
              const back = yield* look(ctx.directory, target)
              if (back && matches(back.content, input.block.before)) return back.content
              // The path was empty before this, so what is there came from the snapshot just now.
              if (back) yield* io(() => unlink(target))
              return yield* refuse("expired", "Vector no longer has the version of this file from before the turn.")
            }).pipe(Effect.tapError(() => tidy(created, target)))
            // A file git was told to forget stays out of its comparison until the index lists the path again: as the last
            // commit has it, or as a new file whose content is not staged. `git add` would look inside a repository that
            // a command has put in the file's place meanwhile, and run what its settings name (core git-guard.ts).
            if ("index" in compared && compared.index) {
              yield* git.run(["update-index", "--add", "--", input.file], { cwd: ctx.worktree })
              yield* git.run(["reset", "--quiet", "--intent-to-add", "HEAD", "--", `:(top,literal)${input.file}`], {
                cwd: ctx.worktree,
              })
            }
            return yield* finish({
              record: {
                ...record,
                turn: "turn" in compared ? compared.turn : yield* shared(input, { next: written }),
                change: {
                  kind: "file-restored",
                  content: written,
                  created,
                  indexed: "index" in compared && compared.index,
                },
              },
              target,
              event: "add",
              diff: listed("+", FileBlock.lines(written)),
            })
          }

          if (!disk) return yield* refuse("changed", CHANGED)
          const lines = FileBlock.lines(disk.content)
          const fold =
            "converted" in compared
              ? FileBlock.folded(lines, compared.drawn)
              : !crlf(compared.base) && !crlf(compared.drawn) && crlf(lines)
          if (fold === undefined)
            return yield* "converted" in compared && ((yield* compared.converted()) || (yield* compared.redrawn()))
              ? refuse("unsupported", "Git compares this file in another form than the one on disk.")
              : refuse("changed", CHANGED)
          const change = FileBlock.undo({ disk: lines, base: compared.base, fold, block: input.block })
          if (change === "changed") return yield* refuse("changed", CHANGED)
          if (change === "too-large")
            return yield* refuse("too-large", "Too much of this file changed to undo one block of it.")
          const recorded =
            "turn" in compared
              ? FileBlock.undo({ disk: compared.drawn, base: compared.base, fold: false, block: input.block })
              : undefined
          if (typeof recorded === "string") return yield* refuse("changed", CHANGED)
          // A turn's record is text: bytes that are not UTF-8 were lost when it was written.
          if (recorded && change.put.some((line) => line.includes(LOST)))
            return yield* refuse("unsupported", "Vector did not keep every character of this block.")
          const next = { ...disk, content: change.lines.join("") }
          yield* replace({ directory: ctx.directory, target, was: disk, next })
          return yield* finish({
            record: {
              ...record,
              turn:
                "turn" in compared
                  ? { ...compared.turn, change: recorded }
                  : yield* shared(input, { was: disk.content, next: next.content, line: change.start }),
              change: {
                kind: "block",
                was: next.content,
                start: change.start,
                removed: change.removed,
                put: change.put,
              },
            },
            target,
            event: "change",
            diff: [`@@ line ${change.start + 1} @@`, ...listed("-", change.removed), ...listed("+", change.put)],
          })
        }).pipe(Effect.uninterruptible),
      )
    })

    const restore = Effect.fn("FileUndo.restore")(function* (input: RestoreInput) {
      const ctx = yield* InstanceState.context
      const target = path.resolve(ctx.worktree, input.file)
      return yield* FileLock.withFiles([target])(
        Effect.gen(function* () {
          const record = records.get(input.id)
          if (!record || record.directory !== ctx.directory || record.file !== input.file)
            return yield* refuse("expired", "Vector no longer has this undo, so it cannot be taken back.")
          yield* idle()
          const disk = yield* look(ctx.directory, target)
          const place = "The file changed in the same place since the undo, so nothing was put back."
          const done = yield* Effect.gen(function* () {
            const change = record.change
            if (change.kind === "file-removed") {
              if (disk)
                return yield* refuse("changed", "There is a file with this name again, so nothing was put back.")
              const created = yield* io(() => mkdir(path.dirname(target), { recursive: true }))
              yield* replace({ directory: ctx.directory, target, next: change.disk }).pipe(
                Effect.tapError(() => tidy(created, target)),
              )
              return { event: "add" as const, diff: listed("+", FileBlock.lines(change.disk.content)) }
            }
            if (change.kind === "file-restored") {
              if (disk?.content !== change.content) return yield* refuse("changed", place)
              yield* unchanged(ctx.directory, target, disk)
              yield* io(() => settled(() => unlink(target)))
              yield* tidy(change.created, target)
              // `git rm` looks inside a repository in its place, as `git add` does.
              if (change.indexed)
                yield* git.run(["update-index", "--force-remove", "--", record.file], { cwd: ctx.worktree })
              return { event: "unlink" as const, diff: listed("-", FileBlock.lines(change.content)) }
            }
            const back =
              disk && FileBlock.redo({ was: FileBlock.lines(change.was), now: FileBlock.lines(disk.content), change })
            if (!disk || !back) return yield* refuse("changed", place)
            yield* replace({
              directory: ctx.directory,
              target,
              was: disk,
              next: { ...disk, content: back.lines.join("") },
            })
            return {
              event: "change" as const,
              diff: [`@@ line ${back.start + 1} @@`, ...listed("-", back.removed), ...listed("+", back.put)],
            }
          })
          records.delete(input.id)
          FileState.userUndid(target)
          UndoNotes.add(UndoNotes.cancel(record.sessions, input.id), {
            id: randomUUID(),
            file: record.file,
            target,
            names: record.names,
            action: "put back",
            diff: done.diff.join("\n"),
          })
          const recorded = record.turn
          if (recorded)
            yield* rewrite(recorded, (diffs) => {
              const at = diffs.findIndex((item) => item.file === record.file)
              if (at < 0) return [...diffs.slice(0, recorded.index), recorded.diff, ...diffs.slice(recorded.index)]
              const now = FileBlock.sides(FileBlock.bytes(diffs[at].patch ?? ""))?.after
              const change = recorded.change
              const back = now && change && FileBlock.redo({ was: change.lines, now, change })
              return back ? [...diffs.slice(0, at), ...entry(recorded, back.lines), ...diffs.slice(at + 1)] : [...diffs]
            })
          yield* published(target, done.event)
          return { file: record.file }
        }).pipe(Effect.uninterruptible),
      )
    })

    return Service.of({ undo, restore })
  }),
)

// U+FFFD in UTF-8, which stands for bytes that were not text.
const LOST = "\u00ef\u00bf\u00bd"

const crlf = (lines: readonly string[]) => lines.some((line) => line.endsWith("\r\n"))

/** Whether the file's bytes are the text a diff drew, which git may have read with LF for the file's CRLF. */
function matches(content: string, drawn: string) {
  const current = FileBlock.text(content)
  return current === drawn || (!drawn.includes("\r\n") && current.replaceAll("\r\n", "\n") === drawn)
}

/** Removes the folders an undo made for a file, from the file's up to the first it made, as long as they are empty. */
const tidy = (created: string | undefined, target: string): Effect.Effect<void> => {
  if (!created) return Effect.void
  const folders = (folder: string): string[] =>
    folder === created || !FSUtil.contains(created, folder) ? [folder] : [folder, ...folders(path.dirname(folder))]
  return Effect.promise(() =>
    folders(path.dirname(target))
      .reduce((previous, folder) => previous.then(() => rmdir(folder)), Promise.resolve())
      .catch(() => undefined),
  )
}

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Git.node, Vcs.node, Snapshot.node, Session.node, SessionStatus.node, EventV2Bridge.node, Database.node],
})
