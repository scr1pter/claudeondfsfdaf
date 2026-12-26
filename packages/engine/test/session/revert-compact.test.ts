import { describe, expect } from "bun:test"
import { SessionV1 } from "@vectordevai/core/v1/session"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { SessionProjector } from "@vectordevai/core/session/projector"
import fs from "fs/promises"
import path from "path"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { Effect } from "effect"
import { Session } from "@/session/session"
import { BackgroundJob } from "@/background/job"

import { SessionRevert } from "../../src/session/revert"
import { SessionSummary } from "../../src/session/summary"
import { EventV2Bridge } from "../../src/event-v2-bridge"
import { MessageV2 } from "../../src/session/message-v2"
import { Snapshot } from "../../src/snapshot"
import { MessageID, PartID, SessionID } from "../../src/session/schema"
import { provideTmpdirInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { ProviderV2 } from "@vectordevai/core/provider"
import { ModelV2 } from "@vectordevai/core/model"

const it = testEffect(
  LayerNode.compile(
    LayerNode.group([
      Session.node,
      SessionRevert.node,
      SessionSummary.node,
      EventV2Bridge.node,
      Snapshot.node,
      SessionProjector.node,
      CrossSpawnSpawner.node,
      BackgroundJob.node,
    ]),
  ),
)

const user = Effect.fn("test.user")(function* (sessionID: SessionID, agent = "default") {
  const session = yield* Session.Service
  return yield* session.updateMessage({
    id: MessageID.ascending(),
    role: "user" as const,
    sessionID,
    agent,
    model: { providerID: ProviderV2.ID.make("openai"), modelID: ModelV2.ID.make("gpt-4") },
    time: { created: Date.now() },
  })
})

const assistant = Effect.fn("test.assistant")(function* (sessionID: SessionID, parentID: MessageID, dir: string) {
  const session = yield* Session.Service
  return yield* session.updateMessage({
    id: MessageID.ascending(),
    role: "assistant" as const,
    sessionID,
    mode: "default",
    agent: "default",
    path: { cwd: dir, root: dir },
    cost: 0,
    tokens: { output: 0, input: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    modelID: ModelV2.ID.make("gpt-4"),
    providerID: ProviderV2.ID.make("openai"),
    parentID,
    time: { created: Date.now() },
    finish: "end_turn",
  })
})

const text = Effect.fn("test.text")(function* (sessionID: SessionID, messageID: MessageID, content: string) {
  const session = yield* Session.Service
  return yield* session.updatePart({
    id: PartID.ascending(),
    messageID,
    sessionID,
    type: "text" as const,
    text: content,
  })
})

const tool = Effect.fn("test.tool")(function* (sessionID: SessionID, messageID: MessageID) {
  const session = yield* Session.Service
  return yield* session.updatePart({
    id: PartID.ascending(),
    messageID,
    sessionID,
    type: "tool" as const,
    tool: "bash",
    callID: "call-1",
    state: {
      status: "completed" as const,
      input: {},
      output: "done",
      title: "",
      metadata: {},
      time: { start: 0, end: 1 },
    },
  })
})

const read = (file: string) => Effect.promise(() => fs.readFile(file, "utf-8"))
const write = (file: string, text: string) => Effect.promise(() => fs.writeFile(file, text))

const tokens = {
  input: 0,
  output: 0,
  reasoning: 0,
  cache: { read: 0, write: 0 },
}

describe("revert + compact workflow", () => {
  it.live(
    "should properly handle compact command after revert",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service

          const info = yield* session.create({})
          const sessionID = info.id

          const userMsg1 = yield* session.updateMessage({
            id: MessageID.ascending(),
            role: "user",
            sessionID,
            agent: "default",
            model: {
              providerID: ProviderV2.ID.make("openai"),
              modelID: ModelV2.ID.make("gpt-4"),
            },
            time: {
              created: Date.now(),
            },
          })

          yield* session.updatePart({
            id: PartID.ascending(),
            messageID: userMsg1.id,
            sessionID,
            type: "text",
            text: "Hello, please help me",
          })

          const assistantMsg1: SessionV1.Assistant = {
            id: MessageID.ascending(),
            role: "assistant",
            sessionID,
            mode: "default",
            agent: "default",
            path: {
              cwd: dir,
              root: dir,
            },
            cost: 0,
            tokens: {
              output: 0,
              input: 0,
              reasoning: 0,
              cache: { read: 0, write: 0 },
            },
            modelID: ModelV2.ID.make("gpt-4"),
            providerID: ProviderV2.ID.make("openai"),
            parentID: userMsg1.id,
            time: {
              created: Date.now(),
            },
            finish: "end_turn",
          }
          yield* session.updateMessage(assistantMsg1)

          yield* session.updatePart({
            id: PartID.ascending(),
            messageID: assistantMsg1.id,
            sessionID,
            type: "text",
            text: "Sure, I'll help you!",
          })

          const userMsg2 = yield* session.updateMessage({
            id: MessageID.ascending(),
            role: "user",
            sessionID,
            agent: "default",
            model: {
              providerID: ProviderV2.ID.make("openai"),
              modelID: ModelV2.ID.make("gpt-4"),
            },
            time: {
              created: Date.now(),
            },
          })

          yield* session.updatePart({
            id: PartID.ascending(),
            messageID: userMsg2.id,
            sessionID,
            type: "text",
            text: "What's the capital of France?",
          })

          const assistantMsg2: SessionV1.Assistant = {
            id: MessageID.ascending(),
            role: "assistant",
            sessionID,
            mode: "default",
            agent: "default",
            path: {
              cwd: dir,
              root: dir,
            },
            cost: 0,
            tokens: {
              output: 0,
              input: 0,
              reasoning: 0,
              cache: { read: 0, write: 0 },
            },
            modelID: ModelV2.ID.make("gpt-4"),
            providerID: ProviderV2.ID.make("openai"),
            parentID: userMsg2.id,
            time: {
              created: Date.now(),
            },
            finish: "end_turn",
          }
          yield* session.updateMessage(assistantMsg2)

          yield* session.updatePart({
            id: PartID.ascending(),
            messageID: assistantMsg2.id,
            sessionID,
            type: "text",
            text: "The capital of France is Paris.",
          })

          let messages = yield* session.messages({ sessionID })
          expect(messages.length).toBe(4)
          const messageIds = messages.map((m) => m.info.id)
          expect(messageIds).toContain(userMsg1.id)
          expect(messageIds).toContain(userMsg2.id)
          expect(messageIds).toContain(assistantMsg1.id)
          expect(messageIds).toContain(assistantMsg2.id)

          yield* revert.revert({
            sessionID,
            messageID: userMsg2.id,
          })

          let sessionInfo = yield* session.get(sessionID)
          expect(sessionInfo.revert).toBeDefined()
          expect(sessionInfo.revert?.messageID).toBeDefined()

          messages = yield* session.messages({ sessionID })
          expect(messages.length).toBe(4)

          yield* revert.cleanup(sessionInfo)

          messages = yield* session.messages({ sessionID })
          const remainingIds = messages.map((m) => m.info.id)
          expect(messages.length).toBeLessThan(4)
          expect(remainingIds).not.toContain(userMsg2.id)
          expect(remainingIds).not.toContain(assistantMsg2.id)

          sessionInfo = yield* session.get(sessionID)
          expect(sessionInfo.revert).toBeUndefined()

          yield* session.remove(sessionID)
        }),
      { git: true },
    ),
  )

  it.live(
    "should properly clean up revert state before creating compaction message",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service

          const info = yield* session.create({})
          const sessionID = info.id

          const userMsg = yield* session.updateMessage({
            id: MessageID.ascending(),
            role: "user",
            sessionID,
            agent: "default",
            model: {
              providerID: ProviderV2.ID.make("openai"),
              modelID: ModelV2.ID.make("gpt-4"),
            },
            time: {
              created: Date.now(),
            },
          })

          yield* session.updatePart({
            id: PartID.ascending(),
            messageID: userMsg.id,
            sessionID,
            type: "text",
            text: "Hello",
          })

          const assistantMsg: SessionV1.Assistant = {
            id: MessageID.ascending(),
            role: "assistant",
            sessionID,
            mode: "default",
            agent: "default",
            path: {
              cwd: dir,
              root: dir,
            },
            cost: 0,
            tokens: {
              output: 0,
              input: 0,
              reasoning: 0,
              cache: { read: 0, write: 0 },
            },
            modelID: ModelV2.ID.make("gpt-4"),
            providerID: ProviderV2.ID.make("openai"),
            parentID: userMsg.id,
            time: {
              created: Date.now(),
            },
            finish: "end_turn",
          }
          yield* session.updateMessage(assistantMsg)

          yield* session.updatePart({
            id: PartID.ascending(),
            messageID: assistantMsg.id,
            sessionID,
            type: "text",
            text: "Hi there!",
          })

          yield* revert.revert({
            sessionID,
            messageID: userMsg.id,
          })

          let sessionInfo = yield* session.get(sessionID)
          expect(sessionInfo.revert).toBeDefined()

          yield* revert.cleanup(sessionInfo)

          sessionInfo = yield* session.get(sessionID)
          expect(sessionInfo.revert).toBeUndefined()

          const messages = yield* session.messages({ sessionID })
          expect(messages.length).toBe(0)

          yield* session.remove(sessionID)
        }),
      { git: true },
    ),
  )

  it.live(
    "cleanup with partID removes parts from the revert point onward",
    provideTmpdirInstance(
      () =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service

          const info = yield* session.create({})
          const sid = info.id

          const u1 = yield* user(sid)
          const p1 = yield* text(sid, u1.id, "first part")
          const p2 = yield* tool(sid, u1.id)
          yield* text(sid, u1.id, "third part")

          yield* session.setRevert({
            sessionID: sid,
            revert: { messageID: u1.id, partID: p2.id },
            summary: { additions: 0, deletions: 0, files: 0 },
          })

          const state = yield* session.get(sid)
          yield* revert.cleanup(state)

          const msgs = yield* session.messages({ sessionID: sid })
          expect(msgs.length).toBe(1)
          expect(msgs[0].parts.length).toBe(1)
          expect(msgs[0].parts[0].id).toBe(p1.id)

          const cleared = yield* session.get(sid)
          expect(cleared.revert).toBeUndefined()
        }),
      { git: true },
    ),
  )

  it.live(
    "cleanup removes messages after revert point but keeps earlier ones",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service

          const info = yield* session.create({})
          const sid = info.id

          const u1 = yield* user(sid)
          yield* text(sid, u1.id, "hello")
          const a1 = yield* assistant(sid, u1.id, dir)
          yield* text(sid, a1.id, "hi back")

          const u2 = yield* user(sid)
          yield* text(sid, u2.id, "second question")
          const a2 = yield* assistant(sid, u2.id, dir)
          yield* text(sid, a2.id, "second answer")

          yield* session.setRevert({
            sessionID: sid,
            revert: { messageID: u2.id },
            summary: { additions: 0, deletions: 0, files: 0 },
          })

          const state = yield* session.get(sid)
          yield* revert.cleanup(state)

          const msgs = yield* session.messages({ sessionID: sid })
          const ids = msgs.map((m) => m.info.id)
          expect(ids).toContain(u1.id)
          expect(ids).toContain(a1.id)
          expect(ids).not.toContain(u2.id)
          expect(ids).not.toContain(a2.id)
        }),
      { git: true },
    ),
  )

  it.live(
    "an undo that is complete keeps what was sent after it, also when an older copy asks again",
    provideTmpdirInstance(
      () =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service
          const { id } = yield* session.create({})
          const kept = yield* user(id)
          const taken = yield* user(id)
          yield* session.setRevert({
            sessionID: id,
            revert: { messageID: taken.id },
            summary: { additions: 0, deletions: 0, files: 0 },
          })
          const older = yield* session.get(id)
          yield* revert.cleanup(older)
          const next = yield* user(id)
          yield* revert.cleanup(older)
          expect((yield* session.messages({ sessionID: id })).map((message) => message.info.id)).toEqual([
            kept.id,
            next.id,
          ])
        }),
      { git: true },
    ),
  )

  it.live(
    "a compaction that was stopped does not come back with an undo or in a copy that ends there",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service
          const { id } = yield* session.create({})
          const compact = Effect.fnUntraced(function* () {
            const message = yield* user(id)
            yield* session.updatePart({
              id: PartID.ascending(),
              messageID: message.id,
              sessionID: id,
              type: "compaction",
              auto: false,
            })
            return message
          })
          const first = yield* user(id)
          const reply = yield* assistant(id, first.id, dir)
          yield* compact()
          const next = yield* user(id)
          // The one summary for both, which was stopped.
          const summary = yield* assistant(id, (yield* compact()).id, dir)
          yield* session.updateMessage({
            ...summary,
            summary: true,
            finish: undefined,
            error: new SessionV1.AbortedError({ message: "Aborted" }).toObject(),
          })

          const copy = yield* session.fork({ sessionID: id, messageID: next.id })
          expect((yield* session.messages({ sessionID: copy.id })).map((message) => message.info.role)).toEqual([
            "user",
            "assistant",
          ])
          yield* session.setRevert({
            sessionID: id,
            revert: { messageID: next.id },
            summary: { additions: 0, deletions: 0, files: 0 },
          })
          yield* revert.cleanup(yield* session.get(id))
          expect((yield* session.messages({ sessionID: id })).map((message) => message.info.id)).toEqual([
            first.id,
            reply.id,
          ])
        }),
      { git: true },
    ),
  )

  it.live(
    "cleanup stops background commands that the removed messages started, and leaves earlier ones running",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service
          const jobs = yield* BackgroundJob.Service

          const info = yield* session.create({})
          const sid = info.id
          const u1 = yield* user(sid)
          const a1 = yield* assistant(sid, u1.id, dir)
          const u2 = yield* user(sid)
          const a2 = yield* assistant(sid, u2.id, dir)
          // Background commands (5.H) name the message and call that started them, as background subagents do.
          const command = (id: string, messageID: MessageID, callID: string) =>
            jobs.start({
              id,
              type: "shell",
              title: id,
              metadata: { parentSessionId: sid, background: true, parentMessageId: messageID, callID },
              run: Effect.never,
            })
          yield* command("shl_0123456789abKeptCommand01", a1.id, "call-1")
          yield* command("shl_0123456789abUndoneCommand1", a2.id, "call-2")

          yield* session.setRevert({
            sessionID: sid,
            revert: { messageID: u2.id },
            summary: { additions: 0, deletions: 0, files: 0 },
          })
          yield* revert.cleanup(yield* session.get(sid))

          expect((yield* jobs.get("shl_0123456789abUndoneCommand1"))?.status).toBe("cancelled")
          expect((yield* jobs.get("shl_0123456789abKeptCommand01"))?.status).toBe("running")
          yield* jobs.cancel("shl_0123456789abKeptCommand01")
        }),
      { git: true },
    ),
  )

  it.live(
    "cleanup stops a background connect review that a removed call started, and leaves an earlier one running",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service
          const jobs = yield* BackgroundJob.Service

          const info = yield* session.create({})
          const sid = info.id
          const u1 = yield* user(sid)
          const a1 = yield* assistant(sid, u1.id, dir)
          const u2 = yield* user(sid)
          const a2 = yield* assistant(sid, u2.id, dir)
          // A background VectorScope review (connect) names the message and call that started it, as commands do.
          const review = (id: string, messageID: MessageID, callID: string) =>
            jobs.start({
              id,
              type: "connect",
              title: id,
              metadata: { parentSessionId: sid, background: true, runID: id, parentMessageId: messageID, callID },
              run: Effect.never,
            })
          yield* review("cr_keptReview01", a1.id, "call-1")
          yield* review("cr_undoneReview1", a2.id, "call-2")

          yield* session.setRevert({
            sessionID: sid,
            revert: { messageID: u2.id },
            summary: { additions: 0, deletions: 0, files: 0 },
          })
          yield* revert.cleanup(yield* session.get(sid))

          expect((yield* jobs.get("cr_undoneReview1"))?.status).toBe("cancelled")
          expect((yield* jobs.get("cr_keptReview01"))?.status).toBe("running")
          yield* jobs.cancel("cr_keptReview01")
        }),
      { git: true },
    ),
  )

  it.live(
    "cleanup is a no-op when session has no revert state",
    provideTmpdirInstance(
      () =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service

          const info = yield* session.create({})
          const sid = info.id

          const u1 = yield* user(sid)
          yield* text(sid, u1.id, "hello")

          const state = yield* session.get(sid)
          expect(state.revert).toBeUndefined()
          yield* revert.cleanup(state)

          const msgs = yield* session.messages({ sessionID: sid })
          expect(msgs.length).toBe(1)
        }),
      { git: true },
    ),
  )

  it.live(
    "restore messages in sequential order",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service
          const snapshot = yield* Snapshot.Service

          yield* write(path.join(dir, "a.txt"), "a0")
          yield* write(path.join(dir, "b.txt"), "b0")
          yield* write(path.join(dir, "c.txt"), "c0")

          const info = yield* session.create({})
          const sid = info.id

          const turn = Effect.fn("test.turn")(function* (file: string, next: string) {
            const u = yield* user(sid)
            yield* text(sid, u.id, `${file}:${next}`)
            const a = yield* assistant(sid, u.id, dir)
            const before = yield* snapshot.track()
            if (!before) throw new Error("expected snapshot")
            yield* write(path.join(dir, file), next)
            const after = yield* snapshot.track()
            if (!after) throw new Error("expected snapshot")
            const patch = yield* snapshot.patch(before)
            yield* session.updatePart({
              id: PartID.ascending(),
              messageID: a.id,
              sessionID: sid,
              type: "step-start",
              snapshot: before,
            })
            yield* session.updatePart({
              id: PartID.ascending(),
              messageID: a.id,
              sessionID: sid,
              type: "step-finish",
              reason: "stop",
              snapshot: after,
              cost: 0,
              tokens,
            })
            yield* session.updatePart({
              id: PartID.ascending(),
              messageID: a.id,
              sessionID: sid,
              type: "patch",
              hash: patch.hash,
              files: patch.files,
            })
            return u.id
          })

          const first = yield* turn("a.txt", "a1")
          const second = yield* turn("b.txt", "b2")
          const third = yield* turn("c.txt", "c3")

          yield* revert.revert({
            sessionID: sid,
            messageID: first,
          })
          expect((yield* session.get(sid)).revert?.messageID).toBe(first)
          expect(yield* read(path.join(dir, "a.txt"))).toBe("a0")
          expect(yield* read(path.join(dir, "b.txt"))).toBe("b0")
          expect(yield* read(path.join(dir, "c.txt"))).toBe("c0")

          yield* revert.revert({
            sessionID: sid,
            messageID: second,
          })
          expect((yield* session.get(sid)).revert?.messageID).toBe(second)
          expect(yield* read(path.join(dir, "a.txt"))).toBe("a1")
          expect(yield* read(path.join(dir, "b.txt"))).toBe("b0")
          expect(yield* read(path.join(dir, "c.txt"))).toBe("c0")

          yield* revert.revert({
            sessionID: sid,
            messageID: third,
          })
          expect((yield* session.get(sid)).revert?.messageID).toBe(third)
          expect(yield* read(path.join(dir, "a.txt"))).toBe("a1")
          expect(yield* read(path.join(dir, "b.txt"))).toBe("b2")
          expect(yield* read(path.join(dir, "c.txt"))).toBe("c0")

          yield* revert.unrevert({
            sessionID: sid,
          })
          expect((yield* session.get(sid)).revert).toBeUndefined()
          expect(yield* read(path.join(dir, "a.txt"))).toBe("a1")
          expect(yield* read(path.join(dir, "b.txt"))).toBe("b2")
          expect(yield* read(path.join(dir, "c.txt"))).toBe("c3")
        }),
      { git: true },
    ),
  )

  it.live(
    "restore same file in sequential order",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service
          const snapshot = yield* Snapshot.Service

          yield* write(path.join(dir, "a.txt"), "a0")

          const info = yield* session.create({})
          const sid = info.id

          const turn = Effect.fn("test.turnSame")(function* (next: string) {
            const u = yield* user(sid)
            yield* text(sid, u.id, `a.txt:${next}`)
            const a = yield* assistant(sid, u.id, dir)
            const before = yield* snapshot.track()
            if (!before) throw new Error("expected snapshot")
            yield* write(path.join(dir, "a.txt"), next)
            const after = yield* snapshot.track()
            if (!after) throw new Error("expected snapshot")
            const patch = yield* snapshot.patch(before)
            yield* session.updatePart({
              id: PartID.ascending(),
              messageID: a.id,
              sessionID: sid,
              type: "step-start",
              snapshot: before,
            })
            yield* session.updatePart({
              id: PartID.ascending(),
              messageID: a.id,
              sessionID: sid,
              type: "step-finish",
              reason: "stop",
              snapshot: after,
              cost: 0,
              tokens,
            })
            yield* session.updatePart({
              id: PartID.ascending(),
              messageID: a.id,
              sessionID: sid,
              type: "patch",
              hash: patch.hash,
              files: patch.files,
            })
            return u.id
          })

          const first = yield* turn("a1")
          const second = yield* turn("a2")
          const third = yield* turn("a3")
          expect(yield* read(path.join(dir, "a.txt"))).toBe("a3")

          yield* revert.revert({
            sessionID: sid,
            messageID: first,
          })
          expect((yield* session.get(sid)).revert?.messageID).toBe(first)
          expect(yield* read(path.join(dir, "a.txt"))).toBe("a0")

          yield* revert.revert({
            sessionID: sid,
            messageID: second,
          })
          expect((yield* session.get(sid)).revert?.messageID).toBe(second)
          expect(yield* read(path.join(dir, "a.txt"))).toBe("a1")

          yield* revert.revert({
            sessionID: sid,
            messageID: third,
          })
          expect((yield* session.get(sid)).revert?.messageID).toBe(third)
          expect(yield* read(path.join(dir, "a.txt"))).toBe("a2")

          yield* revert.unrevert({
            sessionID: sid,
          })
          expect((yield* session.get(sid)).revert).toBeUndefined()
          expect(yield* read(path.join(dir, "a.txt"))).toBe("a3")
        }),
      { git: true },
    ),
  )

  it.live(
    "the session's changes are what is left: after an edit, after an undo and after restoring",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service
          const summary = yield* SessionSummary.Service
          const snapshot = yield* Snapshot.Service
          const events = yield* EventV2Bridge.Service
          const sid = (yield* session.create({})).id
          const told: string[][] = []
          const unsubscribe = yield* events.listen((event) =>
            Effect.sync(() => {
              if (event.type !== Session.Event.Diff.type) return
              const data = event.data as { diff: { file: string; additions: number; deletions: number }[] }
              told.push(data.diff.map((item) => `${item.file} +${item.additions} -${item.deletions}`))
            }),
          )
          const files = { a: path.join(dir, "a.txt"), b: path.join(dir, "b.txt") }
          yield* write(files.a, "one\n")
          yield* write(files.b, "one\n")

          const step = Effect.fn("test.step")(function* (messageID: MessageID, edits: [string, string][]) {
            const base = { messageID, sessionID: sid }
            const before = yield* snapshot.track()
            yield* session.updatePart({ ...base, id: PartID.ascending(), type: "step-start", snapshot: before })
            const part = yield* tool(sid, messageID)
            for (const edit of edits) yield* write(edit[0], edit[1])
            const after = yield* snapshot.track()
            yield* session.updatePart({
              ...base,
              id: PartID.ascending(),
              type: "step-finish",
              reason: "stop",
              snapshot: after,
              cost: 0,
              tokens,
            })
            const changed = yield* snapshot.patch(before!)
            yield* session.updatePart({
              ...base,
              id: PartID.ascending(),
              type: "patch",
              hash: changed.hash,
              files: changed.files,
            })
            return part
          })

          const u1 = yield* user(sid)
          const a1 = yield* assistant(sid, u1.id, dir)
          yield* step(a1.id, [[files.a, "two\n"]])
          yield* summary.summarize({ sessionID: sid, messageID: u1.id })
          const u2 = yield* user(sid)
          yield* text(sid, u2.id, "Change both")
          // The next request begins: what the session changed before stays.
          yield* summary.summarize({ sessionID: sid, messageID: u2.id })
          const a2 = yield* assistant(sid, u2.id, dir)
          yield* step(a2.id, [
            [files.a, "two\nthree\n"],
            [files.b, "two\n"],
          ])
          const second = yield* step(a2.id, [[files.b, "two\nthree\n"]])
          yield* summary.summarize({ sessionID: sid, messageID: u2.id })

          const one = ["a.txt +1 -1"]
          const both = ["a.txt +2 -1", "b.txt +2 -1"]
          expect(told).toEqual([one, one, both])
          expect((yield* session.get(sid)).summary).toEqual({ files: 2, additions: 4, deletions: 2 })
          expect((yield* summary.diff({ sessionID: sid })).map((item) => item.file)).toEqual(["a.txt", "b.txt"])

          yield* revert.revert({ sessionID: sid, messageID: u2.id })
          expect(told.at(-1)).toEqual(one)
          expect((yield* session.get(sid)).summary).toEqual({ files: 1, additions: 1, deletions: 1 })
          expect((yield* summary.diff({ sessionID: sid })).map((item) => item.file)).toEqual(["a.txt"])
          // A count that ends after the undo does not bring the undone files back.
          yield* summary.summarize({ sessionID: sid, messageID: u2.id })
          expect(told.at(-1)).toEqual(one)

          yield* revert.unrevert({ sessionID: sid })
          expect(told.at(-1)).toEqual(both)
          expect((yield* session.get(sid)).summary).toEqual({ files: 2, additions: 4, deletions: 2 })

          // Cut in the middle of the second request, and then kept that way.
          const cut = ["a.txt +2 -1", "b.txt +1 -1"]
          yield* revert.revert({ sessionID: sid, messageID: a2.id, partID: second.id })
          expect(told.at(-1)).toEqual(cut)
          const read = (yield* summary.diff({ sessionID: sid })).map(
            (item) => `${item.file} +${item.additions} -${item.deletions}`,
          )
          expect(read).toEqual(cut)
          yield* revert.cleanup(yield* session.get(sid))
          expect(told.at(-1)).toEqual(cut)
          expect((yield* session.get(sid)).summary).toEqual({ files: 2, additions: 3, deletions: 2 })

          // A request that is stopped in its first step has no closing snapshot of its own.
          const u3 = yield* user(sid)
          const a3 = yield* assistant(sid, u3.id, dir)
          yield* session.updatePart({
            messageID: a3.id,
            sessionID: sid,
            id: PartID.ascending(),
            type: "step-start",
            snapshot: yield* snapshot.track(),
          })
          yield* write(files.a, "two\nthree\nfour\n")
          yield* summary.summarize({ sessionID: sid, messageID: u3.id, to: yield* snapshot.track() })
          expect(told.at(-1)).toEqual(["a.txt +3 -1", "b.txt +1 -1"])
          yield* unsubscribe
        }),
      { git: true },
    ),
  )
})

// A request whose answer did this work in the folder, with the parts an undo and the counts read.
const work = Effect.fn("test.work")(function* (sessionID: SessionID, dir: string, act: () => Promise<unknown>) {
  const session = yield* Session.Service
  const snapshot = yield* Snapshot.Service
  const summary = yield* SessionSummary.Service
  const request = yield* user(sessionID)
  yield* text(sessionID, request.id, "do it")
  const base = { messageID: (yield* assistant(sessionID, request.id, dir)).id, sessionID }
  const before = yield* snapshot.track()
  if (!before) throw new Error("expected snapshot")
  yield* session.updatePart({ ...base, id: PartID.ascending(), type: "step-start", snapshot: before })
  yield* Effect.promise(act)
  const after = yield* snapshot.track()
  yield* session.updatePart({
    ...base,
    id: PartID.ascending(),
    type: "step-finish",
    reason: "stop",
    snapshot: after,
    cost: 0,
    tokens,
  })
  yield* session.updatePart({ ...base, id: PartID.ascending(), type: "patch", ...(yield* snapshot.patch(before)) })
  yield* summary.summarize({ sessionID, messageID: request.id })
  return request.id
})

// What a folder holds, without git's own files: a link by where it points, a file by its text.
const folder = (dir: string) =>
  Effect.promise(async () => {
    const names = await fs.readdir(dir, { recursive: true, withFileTypes: true })
    const files = names
      .filter((item) => !item.isDirectory())
      .map((item) => path.join(item.parentPath, item.name))
      .filter((file) => !path.relative(dir, file).startsWith(".git" + path.sep))
    return Object.fromEntries(
      await Promise.all(
        files.map(async (file) => [
          path.relative(dir, file).split(path.sep).join("/"),
          (await fs.lstat(file)).isSymbolicLink() ? `-> ${await fs.readlink(file)}` : await fs.readFile(file, "utf-8"),
        ]),
      ),
    ) as Record<string, string>
  })

const put = (dir: string, files: Record<string, string>) =>
  Effect.promise(() => Promise.all(Object.entries(files).map(([file, text]) => Bun.write(path.join(dir, file), text))))

describe("files changed since an undo", () => {
  it.live(
    "a restore puts back what the undo changed and keeps what changed since",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service
          yield* put(dir, {
            "same.txt": "same0",
            "hand.txt": "hand0",
            "other.txt": "other0",
            "removed.txt": "removed0",
          })
          const sessionID = (yield* session.create({})).id
          const messageID = yield* work(sessionID, dir, async () => {
            await fs.writeFile(path.join(dir, "same.txt"), "same1")
            await fs.writeFile(path.join(dir, "hand.txt"), "hand1")
            await fs.writeFile(path.join(dir, "added.txt"), "added1")
            await fs.rm(path.join(dir, "removed.txt"))
          })
          yield* revert.revert({ sessionID, messageID })
          expect(yield* folder(dir)).toEqual({
            "same.txt": "same0",
            "hand.txt": "hand0",
            "other.txt": "other0",
            "removed.txt": "removed0",
          })

          yield* put(dir, { "hand.txt": "by hand", "other.txt": "other by hand", "new.txt": "new by hand" })
          yield* revert.unrevert({ sessionID })
          expect((yield* session.get(sessionID)).revert).toBeUndefined()
          expect(yield* folder(dir)).toEqual({
            "same.txt": "same1",
            "added.txt": "added1",
            "hand.txt": "by hand",
            "other.txt": "other by hand",
            "new.txt": "new by hand",
          })
        }),
      { git: true },
    ),
  )

  it.live(
    "an undo further up keeps what changed since the first one, and a restore brings the rest back",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service
          yield* put(dir, { "both.txt": "both0", "early.txt": "early0", "late.txt": "late0", "other.txt": "other0" })
          const sessionID = (yield* session.create({})).id
          const first = yield* work(sessionID, dir, () =>
            Promise.all([
              fs.writeFile(path.join(dir, "both.txt"), "both1"),
              fs.writeFile(path.join(dir, "early.txt"), "early1"),
            ]),
          )
          const second = yield* work(sessionID, dir, () =>
            Promise.all([
              fs.writeFile(path.join(dir, "both.txt"), "both2"),
              fs.writeFile(path.join(dir, "late.txt"), "late2"),
            ]),
          )
          yield* revert.revert({ sessionID, messageID: second })
          yield* put(dir, { "both.txt": "by hand", "other.txt": "other by hand" })
          yield* revert.revert({ sessionID, messageID: first })
          expect(yield* folder(dir)).toEqual({
            "both.txt": "by hand",
            "early.txt": "early0",
            "late.txt": "late0",
            "other.txt": "other by hand",
          })

          yield* revert.unrevert({ sessionID })
          expect(yield* folder(dir)).toEqual({
            "both.txt": "by hand",
            "early.txt": "early1",
            "late.txt": "late2",
            "other.txt": "other by hand",
          })
        }),
      { git: true },
    ),
  )

  it.live(
    "each further undo asks again about a file that was kept, and takes it along only when it is listed",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service
          yield* put(dir, { "a.txt": "a0", "b.txt": "b0" })
          const sessionID = (yield* session.create({})).id
          const write = (text: string) =>
            Promise.all([fs.writeFile(path.join(dir, "a.txt"), text), fs.writeFile(path.join(dir, "b.txt"), text)])
          const turns = [
            yield* work(sessionID, dir, () => write("1")),
            yield* work(sessionID, dir, () => write("2")),
            yield* work(sessionID, dir, () => write("3")),
          ]
          const changed = (messageID?: MessageID) => revert.changed({ sessionID, messageID })
          expect(yield* changed(turns[2])).toEqual({ files: [], uncovered: false })
          yield* revert.revert({ sessionID, messageID: turns[2] })
          expect(yield* changed()).toEqual({ files: [], uncovered: false })
          yield* put(dir, { "a.txt": "by hand" })
          const kept = { files: [{ file: "a.txt", removed: false }], uncovered: false }
          expect(yield* changed()).toEqual(kept)
          expect(yield* changed(turns[1])).toEqual(kept)

          yield* revert.revert({ sessionID, messageID: turns[1] })
          expect(yield* folder(dir)).toEqual({ "a.txt": "by hand", "b.txt": "1" })
          // A restore has nothing to do with it any more; a further undo would.
          expect((yield* changed()).files).toEqual([])
          expect(yield* changed(turns[0])).toEqual(kept)
          yield* revert.revert({ sessionID, messageID: turns[0] })
          expect(yield* folder(dir)).toEqual({ "a.txt": "by hand", "b.txt": "b0" })

          // Forward again, now with the old version, and all the way back.
          yield* revert.revert({ sessionID, messageID: turns[1], overwrite: ["a.txt"] })
          expect(yield* folder(dir)).toEqual({ "a.txt": "1", "b.txt": "1" })
          expect((yield* session.get(sessionID)).revert?.kept).toBeUndefined()
          yield* revert.unrevert({ sessionID })
          expect(yield* folder(dir)).toEqual({ "a.txt": "by hand", "b.txt": "3" })
        }),
      { git: true },
    ),
  )

  it.live(
    "a restore writes a changed file when it is listed, and the counts are what the requests changed",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service
          const summary = yield* SessionSummary.Service
          yield* put(dir, { "a.txt": "a0\n", "b.txt": "b0\n" })
          const sessionID = (yield* session.create({})).id
          const messageID = yield* work(sessionID, dir, () =>
            Promise.all([fs.writeFile(path.join(dir, "a.txt"), "a1\n"), fs.writeFile(path.join(dir, "b.txt"), "b1\n")]),
          )
          const counts = { files: 2, additions: 2, deletions: 2 }
          expect((yield* session.get(sessionID)).summary).toEqual(counts)

          yield* revert.revert({ sessionID, messageID })
          expect((yield* session.get(sessionID)).summary).toEqual({ files: 0, additions: 0, deletions: 0 })
          yield* put(dir, { "a.txt": "by hand\n", "b.txt": "by hand\n" })
          yield* revert.unrevert({ sessionID, overwrite: ["b.txt", "../other.txt"] })
          expect(yield* folder(dir)).toEqual({ "a.txt": "by hand\n", "b.txt": "b1\n" })
          // The list and its number agree, and the next request counts on from them.
          expect((yield* session.get(sessionID)).summary).toEqual(counts)
          expect((yield* summary.diff({ sessionID })).map((item) => item.file)).toEqual(["a.txt", "b.txt"])
          yield* summary.summarize({ sessionID, messageID })
          expect((yield* session.get(sessionID)).summary).toEqual(counts)
        }),
      { git: true },
    ),
  )

  it.live(
    "an undo stored without the folder after it keeps every file it changed, and says so",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service
          yield* put(dir, { "a.txt": "a0", "b.txt": "b0", "other.txt": "other0" })
          const sessionID = (yield* session.create({})).id
          const messageID = yield* work(sessionID, dir, () =>
            Promise.all([fs.writeFile(path.join(dir, "a.txt"), "a1"), fs.writeFile(path.join(dir, "b.txt"), "b1")]),
          )
          yield* revert.revert({ sessionID, messageID })
          const info = yield* session.get(sessionID)
          yield* session.setRevert({
            sessionID,
            revert: { messageID, snapshot: info.revert?.snapshot, diff: info.revert?.diff },
            summary: info.summary,
          })
          yield* put(dir, { "other.txt": "by hand" })
          expect((yield* revert.changed({ sessionID })).files.map((item) => item.file)).toEqual(["a.txt", "b.txt"])
          yield* revert.unrevert({ sessionID, overwrite: ["b.txt"] })
          expect(yield* folder(dir)).toEqual({ "a.txt": "a0", "b.txt": "b1", "other.txt": "by hand" })
        }),
      { git: true },
    ),
  )

  it.live(
    "a restore that fails leaves the undo pending, and says which files no snapshot holds",
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const revert = yield* SessionRevert.Service
          yield* put(dir, { "a.txt": "a0" })
          const sessionID = (yield* session.create({})).id
          const messageID = yield* work(sessionID, dir, () => fs.writeFile(path.join(dir, "secret.txt"), "a key"))
          yield* work(sessionID, dir, () => fs.writeFile(path.join(dir, "a.txt"), "a1"))
          yield* put(dir, { ".gitignore": "secret.txt\n", "secret.txt": "another key" })
          yield* revert.revert({ sessionID, messageID })
          expect(yield* revert.changed({ sessionID })).toEqual({ files: [], uncovered: true })

          const info = yield* session.get(sessionID)
          const pending = info.revert
          const gone = { messageID, snapshot: "0".repeat(40), after: "1".repeat(40) }
          yield* session.setRevert({ sessionID, revert: gone, summary: info.summary })
          const failed = yield* Effect.flip(revert.unrevert({ sessionID }))
          expect(failed).toBeInstanceOf(Snapshot.SnapshotUnavailableError)
          expect((yield* session.get(sessionID)).revert).toMatchObject(gone)
          expect(yield* folder(dir)).toEqual({ ".gitignore": "secret.txt\n", "a.txt": "a0" })

          yield* session.setRevert({ sessionID, revert: pending, summary: info.summary })
          yield* revert.unrevert({ sessionID })
          expect(yield* folder(dir)).toEqual({ ".gitignore": "secret.txt\n", "a.txt": "a1" })
        }),
      { git: true },
    ),
  )
})
