import { afterEach, expect } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdir, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { ConfigProvider, Effect, Layer, Schema } from "effect"
import { eq, sql } from "drizzle-orm"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { Database } from "@vectordevai/core/database/database"
import { Flag } from "@vectordevai/core/flag/flag"
import { ModelV2 } from "@vectordevai/core/model"
import { ProviderV2 } from "@vectordevai/core/provider"
import { SessionAudience } from "@vectordevai/core/session/audience"
import { SessionTable } from "@vectordevai/core/session/sql"
import { WorkspaceV2 } from "@vectordevai/core/workspace"
import { Artifact } from "@vectordevai/schema/artifact"
import { Session } from "@/session/session"
import { MessageID, PartID, type SessionID } from "@/session/schema"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, provideInstance, TestInstance, tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { httpApiLayer, requestInDirectory } from "./httpapi-layer"

const services = AppNodeBuilder.build(
  LayerNode.group([Session.node, SessionAudience.node, CrossSpawnSpawner.node, Database.node]),
)
const it = testEffect(Layer.mergeAll(services, httpApiLayer))
const options = { trusted: true, git: true, config: { formatter: false, lsp: false } } as const
// A request the owner's control plane relays for a guest.
const relay = { "x-vector-guest-request": "1" }

afterEach(async () => {
  await disposeAllInstances()
  await resetDatabase()
})

const message = Effect.fnUntraced(function* (sessionID: SessionID) {
  const sessions = yield* Session.Service
  return yield* sessions.updateMessage({
    id: MessageID.ascending(),
    sessionID,
    role: "user",
    agent: "build",
    model: { providerID: ProviderV2.ID.make("test"), modelID: ModelV2.ID.make("test") },
    time: { created: 1 },
  })
})

type Call = {
  tool: string
  at?: number
  title?: string
  input?: Record<string, unknown>
  metadata?: Record<string, unknown>
  image?: string
}

/** A completed tool call, in the message given or in one of its own. */
const call = Effect.fnUntraced(function* (sessionID: SessionID, input: Call, messageID?: MessageID) {
  const sessions = yield* Session.Service
  const target = messageID ?? (yield* message(sessionID)).id
  const id = PartID.ascending()
  return yield* sessions.updatePart({
    id,
    sessionID,
    messageID: target,
    type: "tool",
    tool: input.tool,
    callID: id,
    state: {
      status: "completed",
      input: input.input ?? {},
      output: "done",
      title: input.title ?? "",
      metadata: input.metadata ?? {},
      time: { start: 1, end: input.at ?? 1 },
      ...(input.image
        ? {
            attachments: [
              {
                id: PartID.ascending(),
                sessionID,
                messageID: target,
                type: "file",
                mime: "image/png",
                url: input.image,
              },
            ],
          }
        : {}),
    },
  })
})

const wrote = (sessionID: SessionID, filepath: string, at?: number, messageID?: MessageID) =>
  call(
    sessionID,
    { tool: "write", at, input: { filePath: filepath, content: "SECRET-BODY" }, metadata: { filepath, exists: false } },
    messageID,
  )

const list = Effect.fnUntraced(function* (directory: string, sessionID?: string) {
  const response = yield* requestInDirectory(`/artifact${sessionID ? `?sessionID=${sessionID}` : ""}`, directory)
  const text = yield* response.text
  expect({ status: response.status, text: response.status === 200 ? "" : text }).toEqual({ status: 200, text: "" })
  return { text, ...Schema.decodeUnknownSync(Schema.fromJsonString(Artifact.List))(text) }
})

const files = (items: readonly Artifact.Info[]) =>
  items.flatMap((item) => (item.source.type === "file" ? [item.source] : []))
const paths = (items: readonly Artifact.Info[]) => files(items).map((source) => source.path)

const updated = Effect.fnUntraced(function* (sessionID: SessionID, time: number) {
  const database = yield* Database.Service
  yield* database.db
    .update(SessionTable)
    .set({ time_updated: time })
    .where(eq(SessionTable.id, sessionID))
    .run()
    .pipe(Effect.orDie)
})

it.instance(
  "gives a file's presence and size, and sends no content and no image bytes",
  () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const session = yield* (yield* Session.Service).create({ title: "Made things" })
      yield* Effect.promise(async () => {
        await writeFile(path.join(directory, "present.md"), "SECRET-BODY")
        await writeFile(path.join(directory, "empty.txt"), "")
        await writeFile(path.join(directory, "large.html"), Buffer.alloc(6 * 1024 * 1024, "SECRET-BODY"))
        await mkdir(path.join(directory, "folder.md"))
      })
      for (const [index, name] of ["present.md", "empty.txt", "large.html", "deleted.svg", "folder.md"].entries())
        yield* wrote(session.id, path.join(directory, name), index + 1)
      yield* call(session.id, {
        tool: "apply_patch",
        at: 6,
        metadata: {
          diff: "SECRET-BODY",
          files: [{ filePath: path.join(directory, "patched.mmd"), type: "add", patch: "SECRET-BODY" }, "odd", null],
        },
      })
      const shot = yield* call(session.id, {
        tool: "browser",
        at: 7,
        title: "screenshot — Plans",
        input: { action: "screenshot" },
        metadata: { url: "http://localhost:3000/plans?token=SECRET-TOKEN" },
        image: "data:image/png;base64,SECRET-IMAGE",
      })
      yield* call(session.id, {
        tool: "browser",
        at: 8,
        input: { action: "screenshot" },
        metadata: { url: "http://localhost:3000/none" },
      })
      yield* call(session.id, {
        tool: "research_report",
        at: 9,
        title: "What people ask",
        metadata: { runID: "run_1", version: 2 },
      })
      yield* call(session.id, {
        tool: "research_report",
        at: 10,
        title: "Refused",
        metadata: { runID: "run_2", version: 1, refused: true },
      })
      yield* updated(session.id, 500)

      const project = yield* list(directory)
      const single = yield* list(directory, session.id)
      expect(single).toEqual(project)
      expect(project.text).not.toContain("SECRET")
      expect(project.more).toBe(false)
      expect(project.sessions).toEqual([{ id: session.id, title: "Made things", updated: 500 }])
      expect(project.items.map((item) => item.updated)).toEqual([9, 7, 7, 6, 5, 4, 3, 2, 1])
      expect(files(project.items)).toEqual([
        { type: "file", path: "patched.mmd", exists: false },
        { type: "file", path: "folder.md", exists: false },
        { type: "file", path: "deleted.svg", exists: false },
        { type: "file", path: "large.html", exists: true, size: 6 * 1024 * 1024 },
        { type: "file", path: "empty.txt", exists: true, size: 0 },
        { type: "file", path: "present.md", exists: true, size: 11 },
      ])
      expect(project.items.find((item) => item.kind === "report")).toMatchObject({
        id: "report:run_1",
        title: "What people ask",
        source: { type: "report", runID: "run_1", version: 2 },
      })
      expect(project.items.find((item) => item.id === `shot:${shot.id}`)?.title).toBe("Plans")
      expect(project.items.find((item) => item.source.type === "url")?.source).toEqual({
        type: "url",
        url: "http://localhost:3000/plans",
        shotPartID: shot.id,
      })
    }),
  options,
)

it.instance(
  "stops at 200 items, newest first, and says there are more",
  () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const session = yield* (yield* Session.Service).create({})
      const add = (count: number, prefix: string, at: number) =>
        call(session.id, {
          tool: "apply_patch",
          at,
          metadata: {
            files: Array.from({ length: count }, (_, index) => ({
              filePath: path.join(directory, `${prefix}${index}.md`),
              type: "add",
            })),
          },
        })
      yield* add(1, "oldest", 1)
      yield* add(199, "newer", 2)
      const full = yield* list(directory)
      expect([full.items.length, full.more]).toEqual([200, false])
      yield* add(1, "newest", 3)
      const cut = yield* list(directory, session.id)
      expect([cut.items.length, cut.more]).toEqual([200, true])
      expect(paths(cut.items)[0]).toBe("newest0.md")
      expect(paths(cut.items)).not.toContain("oldest0.md")
    }),
  options,
)

it.instance(
  "takes the 50 most recently updated sessions, newest first, and lists only those with items",
  () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const sessions = yield* Session.Service
      const created = yield* Effect.forEach(
        Array.from({ length: 51 }, (_, index) => index),
        (index) => sessions.create({ title: `s${index}` }),
      )
      yield* wrote(created[0].id, path.join(directory, "oldest.md"))
      yield* wrote(created[1].id, path.join(directory, "second.md"))
      yield* wrote(created[50].id, path.join(directory, "latest.md"))
      yield* Effect.forEach(created, (item, index) => updated(item.id, 1_000 + index))
      const result = yield* list(directory)
      expect(result.sessions.map((item) => item.title)).toEqual(["s50", "s1"])
      expect(paths(result.items).toSorted()).toEqual(["latest.md", "second.md"])
      expect(result.more).toBe(true)
      expect(paths((yield* list(directory, created[0].id)).items)).toEqual(["oldest.md"])
    }),
  options,
)

it.instance(
  "lists a helper's files under the main session, and leaves out archived and internal ones",
  () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const sessions = yield* Session.Service
      const root = yield* sessions.create({ title: "Main" })
      const helper = yield* sessions.create({ parentID: root.id })
      const nested = yield* sessions.create({ parentID: helper.id })
      const archived = yield* sessions.create({ title: "Archived" })
      const internal = yield* sessions.create({ internal: "codespace.edit" })
      yield* wrote(helper.id, path.join(directory, "helper.md"))
      yield* wrote(nested.id, path.join(directory, "nested.md"))
      yield* call(helper.id, {
        tool: "browser",
        input: { action: "screenshot" },
        metadata: { url: "https://example.com/" },
        image: "data:image/png;base64,AAAA",
      })
      yield* wrote(archived.id, path.join(directory, "archived.md"))
      yield* wrote(internal.id, path.join(directory, "internal.md"))
      yield* sessions.setArchived({ sessionID: archived.id, time: 5 })
      const project = yield* list(directory)
      expect(project.items.map((item) => item.id).toSorted()).toEqual([
        `file:${root.id}:helper.md`,
        `file:${root.id}:nested.md`,
      ])
      expect(project.items.every((item) => item.sessionID === root.id)).toBe(true)
      expect(project.sessions.map((item) => item.id)).toEqual([root.id])
      expect((yield* list(directory, root.id)).items).toEqual(project.items)
    }),
  options,
)

it.instance(
  "never lists another project or directory",
  () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const sessions = yield* Session.Service
      const nested = path.join(directory, "packages")
      yield* Effect.promise(() => mkdir(nested))
      const other = yield* tmpdirScoped({ git: true })
      const here = yield* sessions.create({ title: "here" })
      const below = yield* sessions.create({ title: "below" }).pipe(provideInstance(nested))
      const foreign = yield* sessions.create({ title: "foreign" }).pipe(provideInstance(other))
      yield* wrote(here.id, path.join(directory, "here.md"))
      yield* wrote(here.id, path.join(other, "outside.md"))
      yield* wrote(below.id, path.join(nested, "below.md"))
      yield* wrote(foreign.id, path.join(other, "foreign.md"))
      expect(paths((yield* list(directory)).items)).toEqual(["here.md"])
      expect(paths((yield* list(nested)).items)).toEqual(["below.md"])
      for (const id of [below.id, foreign.id, "ses_missing"])
        expect((yield* requestInDirectory(`/artifact?sessionID=${id}`, directory)).status).toBe(404)
    }),
  options,
)

it.instance(
  "leaves out a file whose link leads outside the project",
  () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const session = yield* (yield* Session.Service).create({})
      const outside = yield* tmpdirScoped()
      yield* Effect.promise(async () => {
        await writeFile(path.join(outside, "private.md"), "outside")
        await writeFile(path.join(directory, "target.md"), "inside")
        await symlink(outside, path.join(directory, "linked"), "junction")
        if (process.platform === "win32") return
        await symlink(path.join(outside, "private.md"), path.join(directory, "file.md"))
        await symlink(path.join(outside, "gone.md"), path.join(directory, "dangling.md"))
        await symlink(path.join(directory, "target.md"), path.join(directory, "inner.md"))
      })
      yield* Effect.forEach(["linked/private.md", "linked/missing.md", "file.md", "dangling.md"], (name) =>
        wrote(session.id, path.join(directory, name)),
      )
      const none = yield* list(directory)
      // Windows needs a privilege for file links, so only the folder's link exists there.
      if (process.platform === "win32")
        return expect(paths(none.items).some((name) => name.startsWith("linked"))).toBe(false)
      expect(none.items).toEqual([])
      expect(none.sessions).toEqual([])
      yield* wrote(session.id, path.join(directory, "inner.md"))
      expect(files((yield* list(directory)).items)).toEqual([{ type: "file", path: "inner.md", exists: true, size: 6 }])
    }),
  options,
)

it.instance(
  "skips parts it cannot read",
  () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const { db } = yield* Database.Service
      const session = yield* (yield* Session.Service).create({})
      const target = yield* message(session.id)
      yield* wrote(session.id, path.join(directory, "good.md"))
      const state = (extra: object) => ({ status: "completed", title: "x", time: { start: 1, end: 1 }, ...extra })
      const metadata = { filepath: path.join(directory, "bad.md"), exists: false }
      for (const data of [
        "{not json",
        "",
        "null",
        "[]",
        JSON.stringify({ type: "tool", tool: "write" }),
        JSON.stringify({ type: "tool", tool: "write", state: state({ metadata, time: { end: "late" } }) }),
        JSON.stringify({ type: "tool", tool: "write", state: state({ metadata, title: 4 }) }),
        JSON.stringify({ type: "tool", tool: "write", state: state({ metadata: [metadata] }) }),
        JSON.stringify({ type: "tool", tool: "write", state: { ...state({ metadata }), status: "error" } }),
        JSON.stringify({ type: "tool", tool: "apply_patch", state: state({ metadata: { files: metadata } }) }),
        JSON.stringify({ type: "tool", tool: "browser", state: state({ attachments: "none", input: "screenshot" }) }),
      ])
        yield* db
          .run(
            sql`INSERT INTO part (id, message_id, session_id, time_created, time_updated, data)
              VALUES (${PartID.ascending()}, ${target.id}, ${session.id}, 1, 1, ${data})`,
          )
          .pipe(Effect.orDie)
      expect(paths((yield* list(directory)).items)).toEqual(["good.md"])
    }),
  options,
)

it.instance(
  "leaves out what an undone message made",
  () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})
      yield* wrote(session.id, path.join(directory, "kept.md"), 1)
      const undone = yield* message(session.id)
      yield* wrote(session.id, path.join(directory, "before.md"), 2, undone.id)
      const part = yield* wrote(session.id, path.join(directory, "part.md"), 3, undone.id)
      yield* wrote(session.id, path.join(directory, "after.md"), 4)
      const summary = { additions: 0, deletions: 0, files: 0 }
      yield* sessions.setRevert({ sessionID: session.id, revert: { messageID: undone.id }, summary })
      expect(paths((yield* list(directory)).items)).toEqual(["kept.md"])
      yield* sessions.setRevert({ sessionID: session.id, revert: { messageID: undone.id, partID: part.id }, summary })
      expect(paths((yield* list(directory)).items)).toEqual(["before.md", "kept.md"])
      yield* sessions.clearRevert(session.id)
      expect((yield* list(directory)).items).toHaveLength(4)
    }),
  options,
)

it.instance(
  "leaves out what helpers made for an undone message, while it is undone and once it is removed",
  () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const sessions = yield* Session.Service
      const file = (sessionID: SessionID, name: string, at: number) => wrote(sessionID, path.join(directory, name), at)
      const helper = (parentID: SessionID, launch: { messageID: MessageID; callID: string }) =>
        sessions.create({
          parentID,
          metadata: { subagent: { parentMessageID: launch.messageID, callID: launch.callID } },
        })
      const task = (sessionID: SessionID, messageID?: MessageID) => call(sessionID, { tool: "task" }, messageID)

      const root = yield* sessions.create({})
      const first = yield* task(root.id)
      const early = yield* helper(root.id, first)
      const resumed = yield* helper(root.id, first)
      // A helper from before its launch was recorded.
      const plain = yield* sessions.create({ parentID: root.id })
      yield* file(early.id, "early.md", 1)
      yield* file(resumed.id, "before.md", 2)

      const undone = yield* message(root.id)
      const answer = yield* message(root.id)
      const kept = yield* task(root.id, answer.id)
      const second = yield* task(root.id, answer.id)
      const step = yield* helper(root.id, kept)
      yield* file(step.id, "step.md", 3)
      const late = yield* helper(root.id, second)
      yield* file(late.id, "report.md", 4)
      const below = yield* helper(late.id, yield* task(late.id))
      yield* file(below.id, "below.md", 5)
      // One of the first helpers went on by itself, the other was started again by the undone message.
      yield* file(early.id, "later.md", 6)
      yield* sessions.setMetadata({
        sessionID: resumed.id,
        metadata: { subagent: { parentMessageID: second.messageID, callID: second.callID } },
      })
      yield* file(resumed.id, "again.md", 7)
      yield* file(plain.id, "plain.md", 8)
      const listed = Effect.gen(function* () {
        return paths((yield* list(directory)).items).toSorted()
      })
      const everything = [
        "again.md",
        "before.md",
        "below.md",
        "early.md",
        "later.md",
        "plain.md",
        "report.md",
        "step.md",
      ]
      const before = ["before.md", "early.md", "later.md", "plain.md"]
      expect(yield* listed).toEqual(everything)

      const summary = { additions: 0, deletions: 0, files: 0 }
      yield* sessions.setRevert({ sessionID: root.id, revert: { messageID: undone.id }, summary })
      expect(yield* listed).toEqual(before)
      // From the second call on only.
      yield* sessions.setRevert({ sessionID: root.id, revert: { messageID: answer.id, partID: second.id }, summary })
      expect(yield* listed).toEqual([...before, "step.md"])
      yield* sessions.clearRevert(root.id)
      expect(yield* listed).toEqual(everything)

      // The next prompt removes what is undone (SessionRevert.cleanup).
      yield* sessions.removePart({ sessionID: root.id, messageID: answer.id, partID: second.id })
      expect(yield* listed).toEqual([...before, "step.md"])
      yield* sessions.removeMessage({ sessionID: root.id, messageID: answer.id })
      expect(yield* listed).toEqual(before)
    }),
  options,
)

it.instance(
  "a relayed guest must name a session, never a private one, and never learns of a private file",
  () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const sessions = yield* Session.Service
      const audience = yield* SessionAudience.Service
      const visible = yield* sessions.create({ title: "visible" })
      const isolated = yield* sessions.create({ title: "isolated" })
      const secret = path.join(directory, "private-task")
      yield* Effect.promise(async () => {
        await mkdir(secret)
        await writeFile(path.join(secret, "owner.md"), "owner")
        await writeFile(path.join(directory, "open.md"), "open")
      })
      yield* wrote(visible.id, path.join(directory, "open.md"), 1)
      yield* wrote(visible.id, path.join(secret, "owner.md"), 2)
      yield* audience.fenceIsolation({ sessionID: isolated.id, actor: "owner", directory: secret })
      const refused = yield* requestInDirectory("/artifact", directory, { headers: relay })
      expect(refused.status).toBe(403)
      expect(yield* refused.json).toMatchObject({ _tag: "ForbiddenError" })
      for (const id of [isolated.id, "ses_missing"])
        expect((yield* requestInDirectory(`/artifact?sessionID=${id}`, directory, { headers: relay })).status).toBe(403)
      const guest = yield* requestInDirectory(`/artifact?sessionID=${visible.id}`, directory, { headers: relay })
      expect(guest.status).toBe(200)
      const text = yield* guest.text
      expect(paths(Schema.decodeUnknownSync(Schema.fromJsonString(Artifact.List))(text).items)).toEqual(["open.md"])
      expect(text).not.toContain("private-task")
      expect(paths((yield* list(directory)).items)).toEqual(["private-task/owner.md", "open.md"])
    }),
  options,
)

// The credentials are read when the server's layers are built, so the guest's directory is named before the test.
const guestDirectory = path.join(realpathSync.native(tmpdir()), `vector-test-artifact-${crypto.randomUUID()}`)
// As an invite may name it: on Windows the letter case and the slashes of a folder say nothing.
const guestClaim = process.platform === "win32" ? guestDirectory.toLowerCase().replaceAll("\\", "/") : guestDirectory
const guests = testEffect(
  Layer.mergeAll(services, httpApiLayer).pipe(
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          VECTOR_SERVER_USERNAME: "vector",
          VECTOR_SERVER_PASSWORD: "owner-secret",
          VECTOR_SERVER_GUEST_USERNAME: "guest",
          VECTOR_SERVER_GUEST_PASSWORD: "guest-secret",
          VECTOR_SERVER_GUEST_WORKSPACES: "wrk_allowed",
          VECTOR_SERVER_GUEST_WORKSPACE_DIRECTORIES: JSON.stringify({ wrk_allowed: guestClaim }),
        }),
      ),
    ),
  ),
)

guests.instance(
  "a guest credential reads only the sessions it may open",
  () =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.promise(() => mkdir(guestDirectory)),
        () => Effect.promise(() => rm(guestDirectory, { recursive: true, force: true })),
      )
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const previous = Flag.VECTOR_WORKSPACE_ID
          Flag.VECTOR_WORKSPACE_ID = "wrk_allowed"
          return previous
        }),
        (previous) =>
          Effect.sync(() => {
            Flag.VECTOR_WORKSPACE_ID = previous
          }),
      )
      const sessions = yield* Session.Service
      const create = (workspaceID: string, parentID?: SessionID) =>
        sessions
          .create({ parentID, workspaceID: WorkspaceV2.ID.make(workspaceID) })
          .pipe(provideInstance(guestDirectory))
      const allowed = yield* create("wrk_allowed")
      const denied = yield* create("wrk_denied")
      const hidden = yield* create("wrk_denied", allowed.id)
      yield* wrote(allowed.id, path.join(guestDirectory, "allowed.md"))
      yield* wrote(denied.id, path.join(guestDirectory, "denied.md"))
      yield* wrote(hidden.id, path.join(guestDirectory, "hidden.md"))
      const get = (route: string, credential: string) =>
        requestInDirectory(route, guestDirectory, {
          headers: { authorization: `Basic ${Buffer.from(credential).toString("base64")}` },
        })
      expect((yield* get("/artifact", "guest:guest-secret")).status).toBe(403)
      expect((yield* get(`/artifact?sessionID=${denied.id}`, "guest:guest-secret")).status).toBe(403)
      const read = Effect.fnUntraced(function* (credential: string) {
        const response = yield* get(`/artifact?sessionID=${allowed.id}`, credential)
        expect(response.status).toBe(200)
        return paths(Schema.decodeUnknownSync(Artifact.List)(yield* response.json).items).toSorted()
      })
      expect(yield* read("guest:guest-secret")).toEqual(["allowed.md"])
      expect(yield* read("vector:owner-secret")).toEqual(["allowed.md", "hidden.md"])
    }),
  options,
)
