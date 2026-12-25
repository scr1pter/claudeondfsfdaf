import { describe, expect, test } from "bun:test"
import { Effect, Layer, Schema } from "effect"
import { Database } from "../../src/database/database"
import { AppNodeBuilder } from "../../src/effect/app-node-builder"
import { LayerNode } from "../../src/effect/layer-node"
import { EventV2 } from "../../src/event"
import { Identifier } from "../../src/id/id"
import { ProjectV2 } from "../../src/project"
import { AbsolutePath } from "../../src/schema"
import { MessageTable, PartTable } from "../../src/session/sql"
import { SessionArchive } from "../../src/share/archive"
import { SessionV1 } from "../../src/v1/session"
import { testEffect } from "../lib/effect"

// The time in an id starts over every 795 days, last on 14 August 2026 at 11:19 UTC. These conversations began before
// that day and go on after it, so what was written later has the lower ids.
const JULY = Date.UTC(2026, 6, 20, 9)
const DECEMBER = Date.UTC(2026, 11, 20, 9)
const TURN = Date.UTC(2026, 7, 14, 11, 19)
const MINUTE = 60_000

const messageID = (at: number) => SessionV1.MessageID.make(Identifier.create("msg", "ascending", at))
const partID = (at: number) => SessionV1.PartID.make(Identifier.create("prt", "ascending", at))

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([SessionArchive.node, Database.node, EventV2.node]), [
    [Database.node, Database.layerFromPath(":memory:")],
    [
      ProjectV2.node,
      Layer.succeed(ProjectV2.Service, {
        resolve: (directory) => Effect.succeed({ id: ProjectV2.ID.global, directory }),
        directories: () => Effect.succeed([]),
        commit: () => Effect.void,
      }),
    ],
  ]),
)

const user = (at: number, text: string, agent = "build", id = messageID(at)) => ({
  info: {
    id,
    role: "user" as const,
    agent,
    time: { created: at },
    model: { providerID: "vector", modelID: "fixture" },
  },
  parts: [{ id: partID(at), type: "text" as const, text }],
})
const assistant = (at: number, parentID: string, texts: readonly { at: number; text: string }[]) => ({
  info: {
    id: messageID(at),
    role: "assistant" as const,
    parentID,
    time: { created: at, completed: at + MINUTE },
    modelID: "fixture",
    providerID: "vector",
    mode: "build",
    agent: "build",
    path: { cwd: "/tmp", root: "/tmp" },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  },
  parts: texts.map((part) => ({ id: partID(part.at), type: "text" as const, text: part.text })),
})
type Row = ReturnType<typeof user> | ReturnType<typeof assistant>

const july = user(JULY, "July question")
const reply = assistant(JULY + MINUTE, july.info.id, [{ at: JULY + MINUTE, text: "July answer" }])
const december = user(DECEMBER, "December question")
const answer = assistant(DECEMBER + MINUTE, december.info.id, [{ at: DECEMBER + MINUTE, text: "December answer" }])
const conversation: Row[] = [july, reply, december, answer]

// Stored as the engine stores them, later rows first, so only the query gives the order.
const store = Effect.fnUntraced(function* (rows: readonly Row[]) {
  const archives = yield* SessionArchive.Service
  const { db } = yield* Database.Service
  const { sessionID } = yield* archives.import({
    archive: { version: 1, engine: "v1", title: "Across the day", messages: [] },
    location: { directory: AbsolutePath.make("/across-the-day") },
  })
  for (const row of rows.toReversed()) {
    const { id, ...data } = row.info
    yield* db
      .insert(MessageTable)
      .values({ id, session_id: sessionID, time_created: data.time.created, data: data as never })
      .run()
    for (const { id: part, ...data } of row.parts)
      yield* db
        .insert(PartTable)
        .values({ id: part, message_id: id, session_id: sessionID, data: data as never })
        .run()
  }
  return sessionID
}, Effect.orDie)

const texts = (local: SessionArchive.Local) =>
  "engine" in local
    ? []
    : local.messages.flatMap((message) => message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])))

test("the ids of the fixtures stand the wrong way round", () => {
  expect(december.info.id < july.info.id).toBe(true)
  expect(answer.parts[0]!.id < reply.parts[0]!.id).toBe(true)
})

test("ids are compared by when they were made, across the day their time starts over", () => {
  const ids = [JULY, TURN - 5 * MINUTE, TURN + 5 * MINUTE, DECEMBER].map(messageID)
  expect(ids.toReversed().toSorted(Identifier.compare)).toEqual(ids)
  // Two of one moment, and ones no clock made, keep their plain order.
  expect(["msg_b", "msg_c", "msg_a"].toSorted(Identifier.compare)).toEqual(["msg_a", "msg_b", "msg_c"])
  const same = [partID(DECEMBER), partID(DECEMBER)]
  expect(same.toReversed().toSorted(Identifier.compare)).toEqual(same)
})

describe("a shared or exported conversation", () => {
  it.live("holds its messages in the order they were written", () =>
    Effect.gen(function* () {
      const archives = yield* SessionArchive.Service
      const local = yield* archives.export({ sessionID: yield* store(conversation), engine: "v1" })
      expect(texts(local)).toEqual(["July question", "July answer", "December question", "December answer"])
      // A copy made from it keeps that order too.
      const copy = yield* archives.import({
        archive: "engine" in local ? undefined : Schema.encodeSync(SessionArchive.Legacy)(local),
        location: { directory: AbsolutePath.make("/copy") },
      })
      expect(texts(yield* archives.export({ sessionID: copy.sessionID, engine: "v1" }))).toEqual(texts(local))
    }),
  )

  it.live("holds the parts of an answer that was being written on that day in their order", () =>
    Effect.gen(function* () {
      const archives = yield* SessionArchive.Service
      const asked = user(TURN - 2 * MINUTE, "Question")
      const written = assistant(TURN - MINUTE, asked.info.id, [
        { at: TURN - MINUTE, text: "Before" },
        { at: TURN + MINUTE, text: "After" },
      ])
      const local = yield* archives.export({ sessionID: yield* store([asked, written]), engine: "v1" })
      expect(texts(local)).toEqual(["Question", "Before", "After"])
    }),
  )

  it.live("that ends at a message holds everything written before it", () =>
    Effect.gen(function* () {
      const archives = yield* SessionArchive.Service
      const local = yield* archives.export({ sessionID: yield* store(conversation), engine: "v1" })
      const shown = (untilMessageID: string) =>
        SessionArchive.publicArchive(local, { untilMessageID })
          .messages.filter((message) => message.role !== "notice")
          .map((message) => message.id)
      expect(shown(december.info.id)).toEqual([july.info.id, reply.info.id, december.info.id])
      expect(shown(answer.info.id)).toEqual(conversation.map((message) => message.info.id))
      expect(shown(reply.info.id)).toEqual([july.info.id, reply.info.id])
    }),
  )
})
