import { describe, expect } from "bun:test"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { SessionProjector } from "@vectordevai/core/session/projector"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { Global } from "@vectordevai/core/global"
import { Hash } from "@vectordevai/core/util/hash"
import { ProviderV2 } from "@vectordevai/core/provider"
import { ModelV2 } from "@vectordevai/core/model"
import { EventV2 } from "@vectordevai/core/event"
import { SessionEvent } from "@vectordevai/schema/session-event"
import { SessionMessage } from "@vectordevai/schema/session-message"
import fs from "fs/promises"
import path from "path"
import { DateTime, Effect } from "effect"
import { Session } from "@/session/session"
import { BackgroundJob } from "@/background/job"
import { SessionRevert } from "../../src/session/revert"
import { Snapshot } from "../../src/snapshot"
import { MessageID, PartID, SessionID } from "../../src/session/schema"
import { provideTmpdirInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

// File undo lasts as long as the session: a snapshot is pinned while any session names it, and a sweep unpins the
// rest once they are old enough that no step can still be about to record them.

const it = testEffect(
  LayerNode.compile(
    LayerNode.group([
      Session.node,
      SessionRevert.node,
      Snapshot.node,
      SessionProjector.node,
      EventV2.node,
      CrossSpawnSpawner.node,
      BackgroundJob.node,
    ]),
  ),
)

const tokens = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }

const read = (file: string) => Effect.promise(() => fs.readFile(file, "utf-8"))
const write = (file: string, text: string) => Effect.promise(() => fs.writeFile(file, text))
const remove = (file: string) => Effect.promise(() => fs.rm(file, { force: true }))

const git = (gitdir: string, args: string[], env?: Record<string, string>) =>
  Effect.promise(async () => {
    const proc = Bun.spawn(["git", "--git-dir", gitdir, ...args], {
      stdout: "pipe",
      stderr: "ignore",
      env: { ...process.env, ...env },
    })
    const [text, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
    return { code, text: text.trim() }
  })

const shadowGitdir = (worktree: string) =>
  Effect.promise(async () => {
    const root = path.join(Global.Path.data, "snapshot")
    const projects = await fs.readdir(root, { withFileTypes: true }).catch(() => [])
    const found = await Promise.all(
      projects
        .filter((project) => project.isDirectory())
        .map((project) => path.join(root, project.name, Hash.fast(worktree)))
        .map((dir) =>
          fs
            .stat(dir)
            .then(() => dir)
            .catch(() => undefined),
        ),
    )
    const dir = found.find((item) => item !== undefined)
    if (!dir) throw new Error("no shadow repo")
    return dir
  })

// The snapshot hashes that still have a pin.
const pinned = (gitdir: string) =>
  git(gitdir, ["for-each-ref", "--format=%(refname)", "refs/vector/snapshot/"]).pipe(
    Effect.map(
      (result) =>
        new Set(
          result.text
            .split("\n")
            .filter(Boolean)
            .map((ref) => ref.split("/").at(-1)),
        ),
    ),
  )

// Rewrites every pin as if it was written long ago.
const age = (gitdir: string) =>
  Effect.gen(function* () {
    const refs = (yield* git(gitdir, [
      "for-each-ref",
      "--format=%(refname) %(objectname)",
      "refs/vector/snapshot/",
    ])).text
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split(" "))
    const date = "1700000000 +0000"
    yield* Effect.forEach(refs, (ref) =>
      Effect.gen(function* () {
        const commit = yield* git(gitdir, ["commit-tree", `${ref[1]}^{tree}`, "-m", "old"], {
          GIT_AUTHOR_NAME: "Vector",
          GIT_AUTHOR_EMAIL: "noreply@vectordev.ai",
          GIT_COMMITTER_NAME: "Vector",
          GIT_COMMITTER_EMAIL: "noreply@vectordev.ai",
          GIT_AUTHOR_DATE: date,
          GIT_COMMITTER_DATE: date,
        })
        expect(commit.code).toBe(0)
        expect((yield* git(gitdir, ["update-ref", ref[0], commit.text])).code).toBe(0)
      }),
    )
    expect(refs.length).toBeGreaterThan(0)
  })

const until = (check: Effect.Effect<boolean>, tries = 100): Effect.Effect<boolean> =>
  check.pipe(
    Effect.flatMap((done) =>
      done || tries === 0
        ? Effect.succeed(done)
        : Effect.sleep("50 millis").pipe(Effect.andThen(until(check, tries - 1))),
    ),
  )

// One turn of a session: the step's snapshots and patch recorded as the processor records them.
const turn = Effect.fn("test.turn")(function* (sessionID: SessionID, dir: string, file: string, next: string) {
  const session = yield* Session.Service
  const snapshot = yield* Snapshot.Service
  const user = yield* session.updateMessage({
    id: MessageID.ascending(),
    role: "user" as const,
    sessionID,
    agent: "default",
    model: { providerID: ProviderV2.ID.make("openai"), modelID: ModelV2.ID.make("gpt-4") },
    time: { created: Date.now() },
  })
  yield* session.updatePart({
    id: PartID.ascending(),
    messageID: user.id,
    sessionID,
    type: "text" as const,
    text: `${file}:${next}`,
  })
  const assistant = yield* session.updateMessage({
    id: MessageID.ascending(),
    role: "assistant" as const,
    sessionID,
    mode: "default",
    agent: "default",
    path: { cwd: dir, root: dir },
    cost: 0,
    tokens,
    modelID: ModelV2.ID.make("gpt-4"),
    providerID: ProviderV2.ID.make("openai"),
    parentID: user.id,
    time: { created: Date.now() },
    finish: "end_turn",
  })
  const before = yield* snapshot.track()
  if (!before) throw new Error("expected snapshot")
  yield* write(path.join(dir, file), next)
  const after = yield* snapshot.track()
  if (!after) throw new Error("expected snapshot")
  const patch = yield* snapshot.patch(before)
  yield* session.updatePart({
    id: PartID.ascending(),
    messageID: assistant.id,
    sessionID,
    type: "step-start",
    snapshot: before,
  })
  yield* session.updatePart({
    id: PartID.ascending(),
    messageID: assistant.id,
    sessionID,
    type: "step-finish",
    reason: "stop",
    snapshot: after,
    cost: 0,
    tokens,
  })
  yield* session.updatePart({
    id: PartID.ascending(),
    messageID: assistant.id,
    sessionID,
    type: "patch",
    hash: patch.hash,
    files: patch.files,
  })
  return { user: user.id, before, after }
})

// A snapshot no session records, as when a step is cancelled before its part is written. Its pin shows a sweep ran.
const stray = Effect.fn("test.stray")(function* (dir: string) {
  const snapshot = yield* Snapshot.Service
  const file = path.join(dir, `stray-${crypto.randomUUID()}.txt`)
  yield* write(file, "stray")
  const hash = yield* snapshot.track()
  if (!hash) throw new Error("expected snapshot")
  yield* remove(file)
  return hash
})

describe("snapshot retention", () => {
  it.live(
    "a sweep unpins old snapshots no session names, and undo still works for the session",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service
          const snapshot = yield* Snapshot.Service
          yield* write(path.join(dir, "a.txt"), "a0")

          const info = yield* session.create({})
          const step = yield* turn(info.id, dir, "a.txt", "a1")

          // A snapshot no session records, as when a step is cancelled before its part is written.
          yield* write(path.join(dir, "stray.txt"), "stray")
          const stray = yield* snapshot.track()
          if (!stray) throw new Error("expected snapshot")
          yield* remove(path.join(dir, "stray.txt"))
          expect(yield* snapshot.track()).toBe(step.after)

          const gitdir = yield* shadowGitdir(dir)
          yield* age(gitdir)
          yield* snapshot.cleanup()

          const pins = yield* pinned(gitdir)
          expect(pins.has(step.before)).toBe(true)
          expect(pins.has(step.after)).toBe(true)
          expect(pins.has(stray)).toBe(false)

          // Unpinned, the stray tree can be collected; the session's trees cannot.
          expect((yield* git(gitdir, ["gc", "--prune=now"])).code).toBe(0)
          expect((yield* git(gitdir, ["cat-file", "-e", `${stray}^{tree}`])).code).not.toBe(0)

          yield* revert.revert({ sessionID: info.id, messageID: step.user })
          expect(yield* read(path.join(dir, "a.txt"))).toBe("a0")
        }),
      { git: true },
    ),
  )

  it.live(
    "a recent snapshot no session names yet keeps its pin",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const snapshot = yield* Snapshot.Service
          yield* write(path.join(dir, "a.txt"), "a0")
          const fresh = yield* snapshot.track()
          if (!fresh) throw new Error("expected snapshot")
          yield* snapshot.cleanup()
          expect((yield* pinned(yield* shadowGitdir(dir))).has(fresh)).toBe(true)
        }),
      { git: true },
    ),
  )

  it.live(
    "a swept snapshot is pinned again when a later step takes the same tree",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const snapshot = yield* Snapshot.Service
          yield* write(path.join(dir, "a.txt"), "a0")
          const hash = yield* snapshot.track()
          if (!hash) throw new Error("expected snapshot")
          const gitdir = yield* shadowGitdir(dir)
          yield* age(gitdir)
          yield* snapshot.cleanup()
          expect((yield* pinned(gitdir)).has(hash)).toBe(false)

          expect(yield* snapshot.track()).toBe(hash)
          expect((yield* pinned(gitdir)).has(hash)).toBe(true)
        }),
      { git: true },
    ),
  )

  it.live(
    "deleting a session unpins the snapshots only it named",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service
          yield* write(path.join(dir, "a.txt"), "a0")
          yield* write(path.join(dir, "b.txt"), "b0")

          const first = yield* session.create({})
          const one = yield* turn(first.id, dir, "a.txt", "a1")
          const second = yield* session.create({})
          const two = yield* turn(second.id, dir, "b.txt", "b2")
          // The second session's opening snapshot is the first one's closing snapshot.
          expect(two.before).toBe(one.after)

          const gitdir = yield* shadowGitdir(dir)
          yield* age(gitdir)
          yield* session.remove(first.id)

          expect(yield* until(pinned(gitdir).pipe(Effect.map((pins) => !pins.has(one.before))))).toBe(true)
          const pins = yield* pinned(gitdir)
          expect(pins.has(two.before)).toBe(true)
          expect(pins.has(two.after)).toBe(true)

          expect((yield* git(gitdir, ["gc", "--prune=now"])).code).toBe(0)
          yield* revert.revert({ sessionID: second.id, messageID: two.user })
          expect(yield* read(path.join(dir, "b.txt"))).toBe("b0")
          expect(yield* read(path.join(dir, "a.txt"))).toBe("a1")
        }),
      { git: true },
    ),
  )
  // Undo saves the files as they are when it runs, edits made after the last step included, and redo restores them. No
  // step names that snapshot: only the session's pending undo does.
  it.live(
    "a pending undo keeps the snapshot redo restores",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service
          const snapshot = yield* Snapshot.Service
          const file = path.join(dir, "undo.txt")
          const original = `original ${crypto.randomUUID()}`
          yield* write(file, original)

          const info = yield* session.create({})
          const step = yield* turn(info.id, dir, "undo.txt", `step ${crypto.randomUUID()}`)
          const edited = `edited ${crypto.randomUUID()}`
          yield* write(file, edited)
          // One more file by hand, so no step names the folder after the undo either.
          yield* write(path.join(dir, "side.txt"), `side ${crypto.randomUUID()}`)
          yield* revert.revert({ sessionID: info.id, messageID: step.user })
          expect(yield* read(file)).toBe(original)
          const saved = (yield* session.get(info.id)).revert?.snapshot
          if (!saved) throw new Error("expected the undo to save the files")
          expect([step.before, step.after]).not.toContain(saved)

          const unnamed = yield* stray(dir)
          const gitdir = yield* shadowGitdir(dir)
          yield* age(gitdir)
          yield* snapshot.cleanup()
          const pins = yield* pinned(gitdir)
          expect(pins.has(unnamed)).toBe(false)
          expect(pins.has(saved)).toBe(true)
          expect(pins.has((yield* session.get(info.id)).revert?.after ?? "")).toBe(true)

          expect((yield* git(gitdir, ["gc", "--prune=now"])).code).toBe(0)
          yield* revert.unrevert({ sessionID: info.id })
          expect(yield* read(file)).toBe(edited)
        }),
      { git: true },
    ),
  )

  // The newer message records keep a step's snapshots in the message itself, not in parts.
  it.live(
    "snapshots only the newer message records name keep their pins",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const snapshot = yield* Snapshot.Service
          const events = yield* EventV2.Service
          const file = path.join(dir, "message.txt")
          yield* write(file, `start ${crypto.randomUUID()}`)
          const start = yield* snapshot.track()
          yield* write(file, `end ${crypto.randomUUID()}`)
          const end = yield* snapshot.track()
          if (!start || !end) throw new Error("expected snapshots")

          const info = yield* session.create({})
          const assistantMessageID = SessionMessage.ID.make("msg_retention_step")
          const model = { id: ModelV2.ID.make("gpt-4"), providerID: ProviderV2.ID.make("openai") }
          yield* events.publish(SessionEvent.Prompted, {
            sessionID: info.id,
            timestamp: DateTime.makeUnsafe(Date.now()),
            messageID: SessionMessage.ID.make("msg_retention_prompt"),
            prompt: { text: "edit message.txt" },
            delivery: "steer",
          })
          yield* events.publish(SessionEvent.Step.Started, {
            sessionID: info.id,
            timestamp: DateTime.makeUnsafe(Date.now()),
            assistantMessageID,
            agent: "build",
            model,
            snapshot: start,
          })
          yield* events.publish(SessionEvent.Step.Ended, {
            sessionID: info.id,
            timestamp: DateTime.makeUnsafe(Date.now() + 5),
            assistantMessageID,
            finish: "stop",
            cost: 0,
            tokens,
            snapshot: end,
          })

          const unnamed = yield* stray(dir)
          const gitdir = yield* shadowGitdir(dir)
          yield* age(gitdir)
          yield* snapshot.cleanup()
          const pins = yield* pinned(gitdir)
          expect(pins.has(unnamed)).toBe(false)
          expect(pins.has(start)).toBe(true)
          expect(pins.has(end)).toBe(true)

          expect((yield* git(gitdir, ["gc", "--prune=now"])).code).toBe(0)
          expect((yield* git(gitdir, ["cat-file", "-e", `${start}^{tree}`])).code).toBe(0)
          expect((yield* git(gitdir, ["cat-file", "-e", `${end}^{tree}`])).code).toBe(0)
        }),
      { git: true },
    ),
  )

  // A sweep reads the database a few hundred records at a time, so a step recorded after many others is still found.
  it.live(
    "a step recorded after more parts than one read takes keeps its pins",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const snapshot = yield* Snapshot.Service
          yield* write(path.join(dir, "late.txt"), `late ${crypto.randomUUID()}`)

          const info = yield* session.create({})
          const user = yield* session.updateMessage({
            id: MessageID.ascending(),
            role: "user" as const,
            sessionID: info.id,
            agent: "default",
            model: { providerID: ProviderV2.ID.make("openai"), modelID: ModelV2.ID.make("gpt-4") },
            time: { created: Date.now() },
          })
          yield* Effect.forEach(
            Array.from({ length: 300 }, (_, index) => index),
            (index) =>
              session.updatePart({
                id: PartID.ascending(),
                messageID: user.id,
                sessionID: info.id,
                type: "text" as const,
                text: `filler ${index}`,
              }),
          )
          const step = yield* turn(info.id, dir, "late.txt", `later ${crypto.randomUUID()}`)

          const unnamed = yield* stray(dir)
          const gitdir = yield* shadowGitdir(dir)
          yield* age(gitdir)
          yield* snapshot.cleanup()
          const pins = yield* pinned(gitdir)
          expect(pins.has(unnamed)).toBe(false)
          expect(pins.has(step.before)).toBe(true)
          expect(pins.has(step.after)).toBe(true)
        }),
      { git: true },
    ),
  )

  // Finding what sessions name reads every step record, so the hourly cleanup sweeps a shadow repo once a day. Deleting
  // a session sweeps it again at once.
  it.live(
    "a shadow repo is swept once a day unless a session of its project is deleted",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const snapshot = yield* Snapshot.Service
          yield* write(path.join(dir, "daily.txt"), `daily ${crypto.randomUUID()}`)

          const first = yield* stray(dir)
          const gitdir = yield* shadowGitdir(dir)
          yield* age(gitdir)
          yield* snapshot.cleanup()
          expect((yield* pinned(gitdir)).has(first)).toBe(false)

          const second = yield* stray(dir)
          yield* age(gitdir)
          yield* snapshot.cleanup()
          expect((yield* pinned(gitdir)).has(second)).toBe(true)

          const info = yield* session.create({})
          yield* session.remove(info.id)
          expect(yield* until(pinned(gitdir).pipe(Effect.map((pins) => !pins.has(second))))).toBe(true)
        }),
      { git: true },
    ),
  )
})
