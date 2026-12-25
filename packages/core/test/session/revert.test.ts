import { $ } from "bun"
import { expect } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { eq } from "drizzle-orm"
import { DateTime, Effect, Schema } from "effect"
import { Database } from "@vectordevai/core/database/database"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { EventV2 } from "@vectordevai/core/event"
import { Global } from "@vectordevai/core/global"
import { Location } from "@vectordevai/core/location"
import { ModelV2 } from "@vectordevai/core/model"
import { Project } from "@vectordevai/core/project"
import { ProjectTable } from "@vectordevai/core/project/sql"
import { ProviderV2 } from "@vectordevai/core/provider"
import { AbsolutePath } from "@vectordevai/core/schema"
import { SessionV2 } from "@vectordevai/core/session"
import { SessionExecution } from "@vectordevai/core/session/execution"
import { SessionMessage } from "@vectordevai/core/session/message"
import { SessionProjector } from "@vectordevai/core/session/projector"
import { SessionRevert } from "@vectordevai/core/session/revert"
import { SessionMessageTable, SessionTable } from "@vectordevai/core/session/sql"
import { Snapshot } from "@vectordevai/core/snapshot"
import { tmpdir } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Database.node, EventV2.node, SessionProjector.node, SessionV2.node]), [
    [SessionExecution.node, SessionExecution.noopLayer],
  ]),
)
const sessionID = SessionV2.ID.make("ses_revert_test")
const encode = Schema.encodeSync(SessionMessage.Message)

/** A repository with one session, and a way to run a turn that changes files in it. */
const setup = Effect.gen(function* () {
  const tmp = yield* Effect.acquireRelease(
    Effect.promise(() => tmpdir()),
    (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
  )
  const dir = path.join(tmp.path, "project")
  const write = (files: Record<string, string>) =>
    Promise.all(Object.entries(files).map((file) => Bun.write(path.join(dir, file[0]), file[1])))
  const put = (files: Record<string, string>) => Effect.promise(() => write(files))
  yield* put({ "a.txt": "a0", "b.txt": "b0", "gone.txt": "gone0" })
  yield* Effect.promise(async () => {
    await $`git init`.cwd(dir).quiet()
    await $`git config core.fsmonitor false`.cwd(dir).quiet()
  })
  const db = (yield* Database.Service).db
  yield* db
    .insert(ProjectTable)
    .values({ id: Project.ID.global, worktree: AbsolutePath.make(dir), sandboxes: [] })
    .run()
  yield* db
    .insert(SessionTable)
    .values({ id: sessionID, project_id: Project.ID.global, slug: "test", directory: dir, title: "t", version: "t" })
    .run()
  const place = AppNodeBuilder.build(Snapshot.node, [
    [Location.node, Location.boundNode(Location.Ref.make({ directory: AbsolutePath.make(dir) }))],
    [Global.node, Global.layerWith({ data: path.join(tmp.path, "data"), config: path.join(tmp.path, "config") })],
  ])
  const time = { created: DateTime.makeUnsafe(0) }
  const row = (message: SessionMessage.Message, seq: number) => {
    const { id: _, type, ...data } = encode(message)
    return { id: message.id, session_id: sessionID, type, seq, time_created: 0, data }
  }
  const sessions = yield* SessionV2.Service
  return {
    write,
    put,
    files: Effect.promise(async () => {
      const names = (await fs.readdir(dir)).filter((name) => name !== ".git")
      return Object.fromEntries(
        await Promise.all(names.map(async (name) => [name, await Bun.file(path.join(dir, name)).text()])),
      ) as Record<string, string>
    }),
    turn: Effect.fnUntraced(function* (seq: number, act: () => Promise<unknown>) {
      const snapshot = yield* Snapshot.Service
      const start = yield* snapshot.capture()
      yield* Effect.promise(act)
      const end = yield* snapshot.capture()
      if (!start || !end) throw new Error("expected snapshots")
      const id = SessionMessage.ID.make(`msg_user_${seq}`)
      yield* db
        .insert(SessionMessageTable)
        .values([
          row(SessionMessage.User.make({ id, type: "user", text: "do it", time }), seq),
          row(
            SessionMessage.Assistant.make({
              id: SessionMessage.ID.make(`msg_assistant_${seq}`),
              type: "assistant",
              agent: "build",
              model: { id: ModelV2.ID.make("model"), providerID: ProviderV2.ID.make("provider") },
              content: [],
              time,
              snapshot: { start, end, files: yield* snapshot.files({ from: start, to: end }) },
            }),
            seq + 1,
          ),
        ])
        .run()
      return id
    }),
    stage: Effect.fnUntraced(function* (messageID: SessionMessage.ID) {
      return yield* SessionRevert.stage({ session: yield* sessions.get(sessionID), messageID })
    }),
    clear: Effect.gen(function* () {
      yield* SessionRevert.clear(yield* sessions.get(sessionID))
    }),
    /** As an older version stored it: without the folder after the revert. */
    forget: Effect.gen(function* () {
      const revert = (yield* sessions.get(sessionID)).revert
      if (!revert) throw new Error("expected a staged revert")
      yield* db
        .update(SessionTable)
        .set({ revert: { ...revert, after: undefined } })
        .where(eq(SessionTable.id, sessionID))
        .run()
    }),
    dir,
    place,
  }
})

// About forty git processes; on a busy runner they take longer than the default 5 seconds.
it.live(
  "a cleared revert and one further up leave the files that changed since the revert as they are",
  () =>
    Effect.gen(function* () {
      const app = yield* setup
      yield* Effect.gen(function* () {
        const at = (name: string) => path.join(app.dir, name)
        const first = yield* app.turn(1, () =>
          Promise.all([fs.writeFile(at("a.txt"), "a1"), fs.writeFile(at("b.txt"), "b1")]),
        )
        const second = yield* app.turn(3, () =>
          Promise.all([
            fs.writeFile(at("a.txt"), "a2"),
            fs.writeFile(at("b.txt"), "b2"),
            fs.writeFile(at("made.txt"), "made"),
            fs.rm(at("gone.txt")),
          ]),
        )
        const after = { "a.txt": "a2", "b.txt": "b2", "made.txt": "made" }

        // Nothing changed since: everything comes back.
        yield* app.stage(second)
        expect(yield* app.files).toEqual({ "a.txt": "a1", "b.txt": "b1", "gone.txt": "gone0" })
        yield* app.stage(first)
        expect(yield* app.files).toEqual({ "a.txt": "a0", "b.txt": "b0", "gone.txt": "gone0" })
        yield* app.clear
        expect(yield* app.files).toEqual(after)

        // One changed by hand, and one that no revert touched.
        yield* app.stage(second)
        yield* app.put({ "a.txt": "by hand", "new.txt": "new" })
        yield* app.clear
        expect(yield* app.files).toEqual({ ...after, "a.txt": "by hand", "new.txt": "new" })

        // The same through two reverts further up, and back.
        yield* app.put({ "a.txt": "a2" })
        yield* app.stage(second)
        yield* app.put({ "a.txt": "by hand" })
        expect((yield* app.stage(first)).kept).toEqual(["a.txt"])
        yield* app.stage(first)
        expect(yield* app.files).toEqual({ "a.txt": "by hand", "b.txt": "b0", "gone.txt": "gone0", "new.txt": "new" })
        yield* app.clear
        expect(yield* app.files).toEqual({ ...after, "a.txt": "by hand", "new.txt": "new" })
      }).pipe(Effect.provide(app.place))
    }),
  30_000,
)

it.live(
  "a cleared revert keeps a file grown too large for a snapshot, and every file when the folder after it is unknown",
  () =>
    Effect.gen(function* () {
      const app = yield* setup
      yield* Effect.gen(function* () {
        const turn = yield* app.turn(1, () =>
          Promise.all([
            Bun.write(path.join(app.dir, "a.txt"), "a1"),
            Bun.write(path.join(app.dir, "made.txt"), "made"),
          ]),
        )
        const large = "x".repeat(2 * 1024 * 1024 + 1)
        yield* app.stage(turn)
        yield* app.put({ "made.txt": large })
        yield* app.clear
        const files = yield* app.files
        expect(files["a.txt"]).toBe("a1")
        expect(files["made.txt"] === large).toBe(true)

        yield* app.put({ "made.txt": "made" })
        yield* app.stage(turn)
        yield* app.forget
        yield* app.clear
        expect(yield* app.files).toEqual({ "a.txt": "a0", "b.txt": "b0", "gone.txt": "gone0" })
      }).pipe(Effect.provide(app.place))
    }),
  30_000,
)

it.live(
  "a cleared revert keeps a folder made where a file was, and a file made where its folder was",
  () =>
    Effect.gen(function* () {
      const app = yield* setup
      yield* Effect.gen(function* () {
        const at = (name: string) => path.join(app.dir, name)
        const turn = yield* app.turn(1, () =>
          Promise.all([Bun.write(at("made.txt"), "made"), Bun.write(at("sub/deep/file.txt"), "file")]),
        )
        yield* app.stage(turn)
        yield* Effect.promise(() => fs.rm(at("sub"), { recursive: true, force: true }))
        yield* app.put({ "made.txt/mine.txt": "mine", sub: "mine too" })
        yield* app.clear
        expect(yield* Effect.promise(() => Bun.file(at("made.txt/mine.txt")).text())).toBe("mine")
        expect(yield* Effect.promise(() => Bun.file(at("sub")).text())).toBe("mine too")

        // A turn that swaps the two itself is taken back and brought back whole.
        const swap = yield* app.turn(3, async () => {
          await fs.rm(at("made.txt"), { recursive: true })
          await fs.rm(at("sub"))
          await app.write({ "made.txt": "a file", "sub/inner.txt": "in a folder" })
        })
        yield* app.stage(swap)
        expect(yield* Effect.promise(() => Bun.file(at("made.txt/mine.txt")).text())).toBe("mine")
        expect(yield* Effect.promise(() => Bun.file(at("sub")).text())).toBe("mine too")
        yield* app.clear
        expect(yield* Effect.promise(() => Bun.file(at("made.txt")).text())).toBe("a file")
        expect(yield* Effect.promise(() => Bun.file(at("sub/inner.txt")).text())).toBe("in a folder")
      }).pipe(Effect.provide(app.place))
    }),
  30_000,
)

// Some disks take two names that differ in upper and lower case only for one file.
it.live(
  "a revert and its clearing lose no file that was deleted and made again in another case",
  () =>
    Effect.gen(function* () {
      const app = yield* setup
      yield* Effect.gen(function* () {
        const rest = { "a.txt": "a0", "b.txt": "b0", "gone.txt": "gone0" }
        yield* app.put({ "Name.txt": "old" })
        const turn = yield* app.turn(1, () => fs.rm(path.join(app.dir, "Name.txt")))
        yield* app.turn(3, () => fs.writeFile(path.join(app.dir, "name.txt"), "new"))
        yield* app.stage(turn)
        expect(yield* app.files).toEqual({ ...rest, "Name.txt": "old" })
        yield* app.clear
        expect(yield* app.files).toEqual({ ...rest, "name.txt": "new" })

        yield* app.stage(turn)
        yield* app.put({ "Name.txt": "by hand" })
        yield* app.clear
        const single = yield* Effect.promise(() => Bun.file(path.join(app.dir, "A.TXT")).exists())
        expect(yield* app.files).toEqual({ ...rest, "Name.txt": "by hand", ...(single ? {} : { "name.txt": "new" }) })
      }).pipe(Effect.provide(app.place))
    }),
  30_000,
)
