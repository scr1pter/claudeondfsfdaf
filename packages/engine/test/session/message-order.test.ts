import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { Database } from "@vectordevai/core/database/database"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { ModelV2 } from "@vectordevai/core/model"
import { ProviderV2 } from "@vectordevai/core/provider"
import { SessionProjector } from "@vectordevai/core/session/projector"
import type { SessionV1 } from "@vectordevai/core/v1/session"
import { BackgroundJob } from "@/background/job"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Identifier } from "@/id/id"
import { MessageV2 } from "@/session/message-v2"
import { MessageID, PartID, SessionID } from "@/session/schema"
import { Session } from "@/session/session"
import { SessionCodeReview } from "../../src/session/code-review"
import { SessionCodiumAuto } from "../../src/session/codium-auto"
import { SessionCompaction } from "../../src/session/compaction"
import { PlanMessage } from "../../src/session/plan-message"
import { SessionRevert } from "../../src/session/revert"
import { SessionSummary } from "../../src/session/summary"
import { SessionTaskSize } from "../../src/session/task-size"
import { Snapshot } from "../../src/snapshot"
import { ProviderTest } from "../fake/provider"
import { testEffect } from "../lib/effect"

// The time in an id starts over every 795 days, last on 14 August 2026 at 11:19 UTC. These conversations began before
// that day and go on after it, so what was written later has the lower ids. The times are the engine's own.
const JULY = Date.UTC(2026, 6, 20, 9)
const DECEMBER = Date.UTC(2026, 11, 20, 9)
const MINUTE = 60_000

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
      Database.node,
    ]),
  ),
)

const model = ProviderTest.model()
const ref = { providerID: ProviderV2.ID.make("lmstudio"), modelID: ModelV2.ID.make("test-model") }
const messageID = (at: number) => MessageID.make(Identifier.create("msg", "ascending", at))
const partID = (at: number) => PartID.make(Identifier.create("prt", "ascending", at))

type Written =
  | Omit<SessionV1.TextPart, "id" | "sessionID" | "messageID">
  | Omit<SessionV1.ToolPart, "id" | "sessionID" | "messageID">
  | Omit<SessionV1.PatchPart, "id" | "sessionID" | "messageID">

const words = (text: string) => ({ type: "text" as const, text })
const edit = (file: string) => ({
  type: "tool" as const,
  tool: "edit",
  callID: `call_${file}`,
  state: {
    status: "completed" as const,
    input: { filePath: file },
    output: "done",
    title: file,
    metadata: {},
    time: { start: 1, end: 2 },
  },
})

const user = (sessionID: SessionID, at: number, text: string, info: Partial<SessionV1.User> = {}) => {
  const id = messageID(at)
  return {
    info: { id, sessionID, role: "user" as const, agent: "build", model: ref, time: { created: at }, ...info },
    parts: [{ ...words(text), id: partID(at), sessionID, messageID: id }],
  } satisfies SessionV1.WithParts
}
const assistant = (
  parent: SessionV1.WithParts,
  at: number,
  parts: readonly Written[],
  info: Partial<SessionV1.Assistant> = {},
): SessionV1.WithParts => {
  const id = messageID(at)
  const sessionID = parent.info.sessionID
  return {
    info: {
      id,
      sessionID,
      role: "assistant",
      parentID: parent.info.id,
      agent: "build",
      mode: "build",
      modelID: ref.modelID,
      providerID: ref.providerID,
      path: { cwd: "/repo", root: "/repo" },
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      finish: "stop",
      time: { created: at, completed: at + 1 },
      ...info,
    },
    parts: parts.map((part) => ({ ...part, id: partID(at), sessionID, messageID: id }) as SessionV1.Part),
  }
}

const conversation = (sessionID: SessionID) => {
  const asked = user(sessionID, JULY, "Implement the parser change in parser.ts", { codeReview: true })
  const edited = assistant(asked, JULY + MINUTE, [edit("/repo/parser.ts")], { finish: "tool-calls" })
  const answered = assistant(asked, JULY + 2 * MINUTE, [words("The parser change is complete.")])
  const again = user(sessionID, DECEMBER, "Implement the printer change in printer.ts", { codeReview: true })
  const editedAgain = assistant(again, DECEMBER + MINUTE, [edit("/repo/printer.ts")], { finish: "tool-calls" })
  const answeredAgain = assistant(again, DECEMBER + 2 * MINUTE, [words("The printer change is complete.")])
  return {
    asked,
    edited,
    answered,
    again,
    editedAgain,
    answeredAgain,
    all: [asked, edited, answered, again, editedAgain, answeredAgain] as SessionV1.WithParts[],
  }
}
const fixture = conversation(SessionID.make("ses_message_order"))
const ids = (messages: readonly SessionV1.WithParts[]) => messages.map((message) => message.info.id)

// Written the later ones first, so only the engine's own order can put them right.
const stored = Effect.fnUntraced(function* (
  change: (messages: SessionV1.WithParts[]) => SessionV1.WithParts[] = (m) => m,
) {
  const sessions = yield* Session.Service
  const session = yield* sessions.create({ title: "Across the day" })
  const written = conversation(session.id)
  for (const message of change(written.all).toReversed()) {
    yield* sessions.updateMessage(message.info)
    for (const part of message.parts) yield* sessions.updatePart(part)
  }
  return { ...written, sessionID: session.id }
})

test("the ids of the fixtures stand the wrong way round", () => {
  expect(fixture.answeredAgain.info.id < fixture.asked.info.id).toBe(true)
})

describe("a stored conversation", () => {
  it.instance("is read in the order it was written, whole and page by page", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const saved = yield* stored()
      expect(ids(yield* sessions.messages({ sessionID: saved.sessionID }))).toEqual(ids(saved.all))
      const newest = yield* MessageV2.page({ sessionID: saved.sessionID, limit: 4 })
      const older = yield* MessageV2.page({ sessionID: saved.sessionID, limit: 4, before: newest.cursor })
      expect([...ids(older.items), ...ids(newest.items)]).toEqual(ids(saved.all))
      expect(older.more).toBe(false)
    }),
  )

  it.instance("a fork from a message takes everything before it and nothing after", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const saved = yield* stored()
      const texts = Effect.fnUntraced(function* (messageID: MessageID) {
        const copy = yield* sessions.fork({ sessionID: saved.sessionID, messageID })
        return (yield* sessions.messages({ sessionID: copy.id })).flatMap((message) =>
          message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])),
        )
      })
      expect(yield* texts(saved.again.info.id)).toEqual([
        "Implement the parser change in parser.ts",
        "The parser change is complete.",
      ])
      expect(yield* texts(saved.answered.info.id)).toEqual(["Implement the parser change in parser.ts"])
    }),
  )

  it.instance("an undo removes the message it starts at and what came after it, and keeps the rest", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const revert = yield* SessionRevert.Service
      const saved = yield* stored()
      yield* revert.cleanup(yield* revert.revert({ sessionID: saved.sessionID, messageID: saved.again.info.id }))
      expect(ids(yield* sessions.messages({ sessionID: saved.sessionID }))).toEqual(ids(saved.all.slice(0, 3)))
    }),
  )

  it.instance("an undo in the part from before that day removes the part after it too", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const revert = yield* SessionRevert.Service
      const saved = yield* stored()
      yield* revert.cleanup(yield* revert.revert({ sessionID: saved.sessionID, messageID: saved.asked.info.id }))
      expect(yield* sessions.messages({ sessionID: saved.sessionID })).toEqual([])
    }),
  )

  it.instance("a pending undo counts the changes of the requests before it", () =>
    Effect.gen(function* () {
      const snapshot = yield* Snapshot.Service
      const changed = (message: SessionV1.WithParts, file: string): SessionV1.WithParts =>
        message.info.role === "user"
          ? {
              ...message,
              info: {
                ...message.info,
                summary: { diffs: [{ file, patch: "", status: "modified", additions: 1, deletions: 0 }] },
              },
            }
          : message
      const messages = fixture.all.map((message) =>
        changed(message, message === fixture.asked ? "parser.ts" : "printer.ts"),
      )
      const left = yield* SessionSummary.left(snapshot, messages, { messageID: fixture.again.info.id })
      expect(left.flat().map((diff) => diff.file)).toEqual(["parser.ts"])
    }),
  )
})

describe("work that goes on after that day", () => {
  const sized = (messages: SessionV1.WithParts[]) => SessionTaskSize.size({ messages, caching: false, lifetime: 0 })

  test("opens the newest request", () => {
    expect(sized(fixture.all).map((request) => ids(request.messages))).toEqual([
      ids(fixture.all.slice(0, 3)),
      ids(fixture.all.slice(3)),
    ])
  })

  test("counts the files changed after a message", () => {
    expect(SessionTaskSize.changedFiles({ messages: fixture.all }, fixture.answered.info.id)).toEqual([
      "/repo/printer.ts",
    ])
    expect(SessionTaskSize.changedFiles({ messages: fixture.all }, fixture.answeredAgain.info.id)).toEqual([])
  })

  test("is judged from the last verdict on", () => {
    const requests = SessionTaskSize.size({ messages: fixture.all, caching: false, lifetime: 0, judge: "changes" })
    expect(SessionTaskSize.judgeable(requests, fixture.answered.info.id)?.files).toEqual(["/repo/printer.ts"])
    expect(SessionTaskSize.judgeable(requests, fixture.answeredAgain.info.id)).toBeUndefined()
  })

  test("is reviewed on its own once it is done", () => {
    const eligible = (reviewedThrough?: string) =>
      SessionCodeReview.eligible({
        session: { parentID: undefined, internal: undefined, revert: undefined },
        messages: fixture.all,
        idleAt: DECEMBER + 3 * MINUTE,
        stopped: false,
        guest: false,
        ...(reviewedThrough ? { previous: { reviewedThrough, running: false } } : {}),
      })
    expect(eligible()?.files).toEqual(["/repo/parser.ts", "/repo/printer.ts"])
    expect(eligible(fixture.answered.info.id)?.files).toEqual(["/repo/printer.ts"])
    expect(eligible(fixture.answeredAgain.info.id)).toBeUndefined()
  })

  test("is measured from the newest answer after a summary", () => {
    const tokens = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }
    const summary = assistant(fixture.asked, JULY + 3 * MINUTE, [words("Summary")], { summary: true, tokens })
    const answer = assistant(fixture.again, DECEMBER + MINUTE, [words("Done")], {
      tokens: { ...tokens, input: 20_000 },
    })
    expect(SessionCodiumAuto.contextTokens([summary, fixture.again, answer])).toBe(20_000)
  })

  test("a message after a ready plan is not its go-ahead when the person wrote another since", () => {
    const plan = { version: "v1", title: "Plan", goal: "", steps: [] }
    const view = {
      state: "ready" as const,
      status: {},
      reached: {},
      changed: [],
      plan,
      versions: [{ version: "v1", messageID: fixture.answered.info.id, at: JULY + 2 * MINUTE, plan }],
    }
    expect(PlanMessage.straightAfter(view, fixture.all.slice(0, 3))).toEqual({ op: "typed", version: "v1" })
    expect(PlanMessage.straightAfter(view, fixture.all)).toBeUndefined()
  })

  it.effect("a fork's kept turns start at its own first message", () =>
    Effect.gen(function* () {
      const kept = yield* SessionCompaction.select({
        messages: fixture.all,
        cfg: {},
        model,
        floor: fixture.again.info.id,
      })
      expect(kept.tail_start_id).toBe(fixture.again.info.id)
      expect(ids(kept.head)).toEqual(ids(fixture.all.slice(0, 3)))
    }),
  )
})
