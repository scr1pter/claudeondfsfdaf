import { afterEach, describe, expect } from "bun:test"
import { SessionV1 } from "@vectordevai/core/v1/session"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Database } from "@vectordevai/core/database/database"
import { EventV2 } from "@vectordevai/core/event"
import { SessionEvent } from "@vectordevai/core/session/event"
import { SessionMessage } from "@vectordevai/core/session/message"
import { SessionProjector } from "@vectordevai/core/session/projector"
import { sql } from "drizzle-orm"
import { DateTime, Effect, Layer } from "effect"
import { HttpClientResponse } from "effect/unstable/http"
import { Session as SessionNs } from "@/session/session"
import { Identifier } from "../../src/id/id"
import { MessageV2 } from "../../src/session/message-v2"

import { MessageID, PartID, type SessionID } from "../../src/session/schema"
import { disposeAllInstances, TestInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { ProviderV2 } from "@vectordevai/core/provider"
import { ModelV2 } from "@vectordevai/core/model"
import { httpApiLayer, requestInDirectory } from "./httpapi-layer"

const it = testEffect(
  Layer.mergeAll(
    LayerNode.compile(LayerNode.group([SessionNs.node, EventV2.node, SessionProjector.node, Database.node])),
    httpApiLayer,
  ),
)

const model = {
  providerID: ProviderV2.ID.make("lmstudio"),
  modelID: ModelV2.ID.make("test"),
}

afterEach(async () => {
  await disposeAllInstances()
})

const withoutWatcher = <A, E, R>(effect: Effect.Effect<A, E, R>) => {
  if (process.platform !== "win32") return effect
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      const previous = process.env.VECTOR_EXPERIMENTAL_DISABLE_FILEWATCHER
      process.env.VECTOR_EXPERIMENTAL_DISABLE_FILEWATCHER = "true"
      return previous
    }),
    () => effect,
    (previous) =>
      Effect.sync(() => {
        if (previous === undefined) delete process.env.VECTOR_EXPERIMENTAL_DISABLE_FILEWATCHER
        else process.env.VECTOR_EXPERIMENTAL_DISABLE_FILEWATCHER = previous
      }),
  )
}

const sessionScoped = Effect.acquireRelease(SessionNs.use.create({}), (session) =>
  SessionNs.use.remove(session.id).pipe(Effect.ignore),
)

const fill = Effect.fn("SessionMessagesTest.fill")(function* (
  sessionID: SessionID,
  count: number,
  time = (i: number) => Date.now() + i,
) {
  const session = yield* SessionNs.Service
  return yield* Effect.forEach(
    Array.from({ length: count }, (_, i) => i),
    (i) =>
      Effect.gen(function* () {
        const id = MessageID.ascending()
        yield* session.updateMessage({
          id,
          sessionID,
          role: "user",
          time: { created: time(i) },
          agent: "test",
          model,
          tools: {},
        } satisfies SessionV1.User)
        yield* session.updatePart({
          id: PartID.ascending(),
          sessionID,
          messageID: id,
          type: "text",
          text: `m${i}`,
        } satisfies SessionV1.TextPart)
        return id
      }),
  )
})

/**
 * What the V2 engine records for one prompt of a launched agent: an edit, then its answer, 10 ms apart from `at`. The
 * prompt has the id the desktop gives it, which says nothing about when it was sent.
 */
const work = Effect.fn("SessionMessagesTest.work")(function* (sessionID: SessionID, text: string, at: number) {
  const events = yield* EventV2.Service
  const time = (step: number) => ({ sessionID, timestamp: DateTime.makeUnsafe(at + step * 10) })
  const [edit, answer] = [SessionMessage.ID.create(), SessionMessage.ID.create()]
  const step = {
    agent: "build",
    model: { providerID: model.providerID, id: model.modelID },
  }
  const settled = { cost: 0.25, tokens: { input: 10, output: 2, reasoning: 1, cache: { read: 4, write: 3 } } }
  yield* events.publish(SessionEvent.Prompted, {
    ...time(0),
    messageID: SessionMessage.ID.make(`msg_vector_${text}`),
    prompt: { text, files: [{ uri: "data:text/plain;base64,aGk=", mime: "text/plain", name: "note.txt" }] },
    delivery: "steer",
  })
  yield* events.publish(SessionEvent.Step.Started, { ...time(1), ...step, assistantMessageID: edit })
  const call = { ...time(2), assistantMessageID: edit, callID: "call_1" }
  yield* events.publish(SessionEvent.Tool.Input.Started, { ...call, name: "edit" })
  yield* events.publish(SessionEvent.Tool.Called, {
    ...call,
    tool: "edit",
    input: { path: "src/a.ts", oldString: "a", newString: "b" },
    provider: { executed: false },
  })
  yield* events.publish(SessionEvent.Tool.Success, {
    ...call,
    structured: { files: [{ file: "src/a.ts", patch: "@@", additions: 1, deletions: 1 }], replacements: 1 },
    content: [{ type: "text", text: "Edited src/a.ts" }],
    provider: { executed: false },
  })
  yield* events.publish(SessionEvent.Step.Ended, {
    ...time(3),
    ...settled,
    assistantMessageID: edit,
    finish: "tool-calls",
  })
  yield* events.publish(SessionEvent.Step.Started, { ...time(4), ...step, assistantMessageID: answer })
  yield* events.publish(SessionEvent.Text.Started, { ...time(5), assistantMessageID: answer, textID: "t" })
  yield* events.publish(SessionEvent.Text.Ended, {
    ...time(5),
    assistantMessageID: answer,
    textID: "t",
    text: `Did ${text}`,
  })
  yield* events.publish(SessionEvent.Step.Ended, { ...time(6), ...settled, assistantMessageID: answer, finish: "stop" })
  return { edit: MessageID.make(edit), answer: MessageID.make(answer) }
})

function request(path: string) {
  return TestInstance.pipe(Effect.flatMap((test) => requestInDirectory(path, test.directory)))
}

/** The answer's status and what it says. */
const remove = Effect.fnUntraced(function* (path: string) {
  const response = yield* requestInDirectory(path, (yield* TestInstance).directory, { method: "DELETE" })
  return { status: response.status, text: yield* response.text }
})

const post = Effect.fnUntraced(function* (path: string, body: unknown) {
  const test = yield* TestInstance
  const response = yield* requestInDirectory(path, test.directory, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  return { status: response.status, text: yield* response.text }
})

function json<T>(response: HttpClientResponse.HttpClientResponse) {
  return response.json.pipe(Effect.map((body) => body as T))
}

describe("session messages endpoint", () => {
  it.instance(
    "returns cursor headers for older pages",
    withoutWatcher(
      Effect.gen(function* () {
        const session = yield* sessionScoped
        const ids = yield* fill(session.id, 5)

        const a = yield* request(`/session/${session.id}/message?limit=2`)
        expect(a.status).toBe(200)
        const aBody = yield* json<SessionV1.WithParts[]>(a)
        expect(aBody.map((item) => item.info.id)).toEqual(ids.slice(-2))
        const cursor = a.headers["x-next-cursor"]
        expect(cursor).toBeTruthy()
        expect(a.headers["link"]).toContain('rel="next"')

        const b = yield* request(`/session/${session.id}/message?limit=2&before=${encodeURIComponent(cursor!)}`)
        expect(b.status).toBe(200)
        const bBody = yield* json<SessionV1.WithParts[]>(b)
        expect(bBody.map((item) => item.info.id)).toEqual(ids.slice(-4, -2))
      }),
    ),
    { git: true },
  )

  it.instance(
    "keeps full-history responses when limit is omitted",
    withoutWatcher(
      Effect.gen(function* () {
        const session = yield* sessionScoped
        const ids = yield* fill(session.id, 3)

        const res = yield* request(`/session/${session.id}/message`)
        expect(res.status).toBe(200)
        const body = yield* json<SessionV1.WithParts[]>(res)
        expect(body.map((item) => item.info.id)).toEqual(ids)
      }),
    ),
    { git: true },
  )

  it.instance(
    "rejects invalid cursors and missing sessions",
    withoutWatcher(
      Effect.gen(function* () {
        const session = yield* sessionScoped

        const bad = yield* request(`/session/${session.id}/message?limit=2&before=bad`)
        expect(bad.status).toBe(400)

        const miss = yield* request(`/session/ses_missing/message?limit=2`)
        expect(miss.status).toBe(404)
      }),
    ),
    { git: true },
  )

  it.instance(
    "does not truncate large legacy limit requests",
    withoutWatcher(
      Effect.gen(function* () {
        const session = yield* sessionScoped
        yield* fill(session.id, 520)

        const res = yield* request(`/session/${session.id}/message?limit=510`)
        expect(res.status).toBe(200)
        const body = yield* json<SessionV1.WithParts[]>(res)
        expect(body).toHaveLength(510)
      }),
    ),
    { git: true },
  )

  it.instance(
    "accepts directory query used by workspace routing",
    withoutWatcher(
      Effect.gen(function* () {
        const tmp = yield* TestInstance
        const session = yield* sessionScoped
        yield* fill(session.id, 1)

        const res = yield* request(
          `/session/${session.id}/message?limit=80&directory=${encodeURIComponent(tmp.directory)}`,
        )
        expect(res.status).toBe(200)
        const body = yield* json<unknown[]>(res)
        expect(Array.isArray(body)).toBe(true)
        expect(body).toHaveLength(1)
      }),
    ),
    { git: true },
  )

  // The desktop's launched agents and automations run on the V2 engine, which keeps its own messages. Their sessions
  // opened empty in the app, which reads this route.
  it.instance(
    "gives a session's V2 work in the classic shape",
    withoutWatcher(
      Effect.gen(function* () {
        const session = yield* sessionScoped
        const at = Date.now()
        const ids = yield* work(session.id, "one", at)

        const body = yield* json<SessionV1.WithParts[]>(yield* request(`/session/${session.id}/message`))

        const prompt = body[0].info.id
        // The app finds messages by id, so ids sort as the times do.
        expect(prompt < ids.edit && ids.edit < ids.answer).toBe(true)
        expect(body).toMatchObject([
          {
            info: { role: "user", sessionID: session.id, time: { created: at }, agent: "build", model },
            parts: [
              { type: "text", text: "one", messageID: prompt },
              { type: "file", filename: "note.txt", mime: "text/plain", url: "data:text/plain;base64,aGk=" },
            ],
          },
          {
            info: { id: ids.edit, role: "assistant", parentID: prompt, finish: "tool-calls", cost: 0.25, ...model },
            parts: [
              {
                type: "tool",
                tool: "edit",
                callID: "call_1",
                messageID: ids.edit,
                state: {
                  status: "completed",
                  input: { filePath: "src/a.ts", oldString: "a", newString: "b" },
                  output: "Edited src/a.ts",
                  metadata: { filediff: { file: "src/a.ts", patch: "@@", additions: 1, deletions: 1 } },
                },
              },
            ],
          },
          {
            info: {
              id: ids.answer,
              parentID: prompt,
              finish: "stop",
              time: { created: at + 40, completed: at + 60 },
              tokens: { input: 10, output: 2, reasoning: 1, cache: { read: 4, write: 3 } },
            },
            parts: [{ type: "text", text: "Did one" }],
          },
        ])
        const parts = body.flatMap((message) => message.parts.map((part) => part.id))
        expect(new Set(parts).size).toBe(parts.length)
        const one = yield* json<SessionV1.WithParts>(yield* request(`/session/${session.id}/message/${prompt}`))
        expect(one).toEqual(body[0])
      }),
    ),
    { git: true },
  )

  it.instance(
    "pages V2 work together with the classic messages of the same session",
    withoutWatcher(
      Effect.gen(function* () {
        const session = yield* sessionScoped
        const at = Date.now()
        const before = yield* fill(session.id, 1, () => at - 1_000)
        const ids = yield* work(session.id, "two", at)
        const after = yield* fill(session.id, 1, () => at + 1_000)
        const all = yield* json<SessionV1.WithParts[]>(yield* request(`/session/${session.id}/message`))
        expect(all.map((item) => item.info.id)).toEqual([before[0], all[1].info.id, ids.edit, ids.answer, after[0]])

        const newest = yield* request(`/session/${session.id}/message?limit=2`)
        // This page starts in the middle of the V2 turn, and its step still names the prompt it answers.
        expect(yield* json<SessionV1.WithParts[]>(newest)).toEqual(all.slice(3))
        const middle = yield* request(
          `/session/${session.id}/message?limit=2&before=${encodeURIComponent(newest.headers["x-next-cursor"]!)}`,
        )
        expect(yield* json<SessionV1.WithParts[]>(middle)).toEqual(all.slice(1, 3))
        const oldest = yield* request(
          `/session/${session.id}/message?limit=2&before=${encodeURIComponent(middle.headers["x-next-cursor"]!)}`,
        )
        expect(yield* json<SessionV1.WithParts[]>(oldest)).toEqual(all.slice(0, 1))
        expect(oldest.headers["x-next-cursor"]).toBeUndefined()
      }),
    ),
    { git: true },
  )

  it.instance(
    "says why a V2 step failed",
    withoutWatcher(
      Effect.gen(function* () {
        const session = yield* sessionScoped
        const events = yield* EventV2.Service
        const assistantMessageID = SessionMessage.ID.create()
        const base = { sessionID: session.id, timestamp: DateTime.makeUnsafe(Date.now()), assistantMessageID }
        yield* events.publish(SessionEvent.Step.Started, {
          ...base,
          agent: "build",
          model: { providerID: model.providerID, id: model.modelID },
        })
        yield* events.publish(SessionEvent.Step.Failed, {
          ...base,
          error: { type: "unknown", message: "Model unavailable: lmstudio/test" },
        })

        expect(yield* json(yield* request(`/session/${session.id}/message?limit=2`))).toMatchObject([
          {
            info: {
              finish: "error",
              error: { name: "UnknownError", data: { message: "Model unavailable: lmstudio/test" } },
            },
            parts: [],
          },
        ])
      }),
    ),
    { git: true },
  )

  // The classic engine answered a message there without the history, copied nothing and undid nothing, without a word.
  it.instance(
    "refuses to continue, copy or undo a session the V2 engine began, and says why",
    withoutWatcher(
      Effect.gen(function* () {
        const session = yield* sessionScoped
        const sessions = yield* SessionNs.Service
        const ids = yield* work(session.id, "three", Date.now())
        const url = `/session/${session.id}`
        const [prompt] = yield* json<SessionV1.WithParts[]>(yield* request(`${url}/message`))
        const said = { model, parts: [{ type: "text", text: "Go on" }] }

        for (const [path, body] of [
          ["message", said],
          ["prompt_async", said],
          ["command", { command: "init", arguments: "" }],
          ["summarize", model],
        ] as const)
          expect(yield* post(`${url}/${path}`, body)).toMatchObject({
            status: 400,
            text: expect.stringContaining("Start a new chat and say what to do next"),
          })
        for (const body of [{}, { messageID: ids.answer }])
          expect(yield* post(`${url}/fork`, body)).toMatchObject({
            status: 400,
            text: expect.stringContaining("cannot be copied to a new chat"),
          })
        for (const messageID of [prompt.info.id, ids.answer])
          expect(yield* post(`${url}/revert`, { messageID })).toMatchObject({
            status: 400,
            text: expect.stringContaining("Undo does not cover"),
          })
        const shown = yield* json<SessionV1.WithParts[]>(yield* request(`${url}/message`))
        for (const path of [`message/${ids.answer}`, `message/${ids.answer}/part/${shown[1]?.parts[0]?.id}`])
          expect(yield* remove(`${url}/${path}`)).toMatchObject({
            status: 400,
            text: expect.stringContaining("cannot be deleted from a chat"),
          })

        expect(yield* sessions.messages({ sessionID: session.id })).toEqual([])
        expect((yield* sessions.get(session.id)).revert).toBeUndefined()
        expect((yield* sessions.list({})).filter((item) => item.id !== session.id)).toEqual([])
      }),
    ),
    { git: true },
  )

  it.instance(
    "goes on with the user's own chat that an automation added to",
    withoutWatcher(
      Effect.gen(function* () {
        const session = yield* sessionScoped
        const at = Date.now()
        const [first] = yield* fill(session.id, 1, () => at - 2_000)
        yield* work(session.id, "four", at - 1_000)
        const [last] = yield* fill(session.id, 1)
        const url = `/session/${session.id}`

        expect(
          (yield* post(`${url}/message`, { model, noReply: true, parts: [{ type: "text", text: "Go on" }] })).status,
        ).toBe(200)
        // Only the part of the chat the classic engine holds can be copied or undone.
        const forked = yield* post(`${url}/fork`, { messageID: first })
        expect(forked.status).toBe(200)
        yield* SessionNs.use.remove(JSON.parse(forked.text).id)
        expect((yield* post(`${url}/fork`, { messageID: last })).status).toBe(400)
        expect((yield* post(`${url}/revert`, { messageID: first })).status).toBe(400)
        expect((yield* post(`${url}/revert`, { messageID: last })).status).toBe(200)
        expect((yield* remove(`${url}/message/${first}`)).status).toBe(200)
      }),
    ),
    { git: true },
  )

  it.instance(
    "tells an automation's work from before a message and after it by when it was done",
    withoutWatcher(
      Effect.gen(function* () {
        const session = yield* sessionScoped
        const sessions = yield* SessionNs.Service
        const at = Date.now()
        // Written in July 2026. The time in an id started over on 14 August, so its id is higher than those made since.
        const july = Date.UTC(2026, 6, 20)
        const first = MessageID.make(Identifier.create("msg", "ascending", july))
        yield* sessions.updateMessage({
          id: first,
          sessionID: session.id,
          role: "user",
          time: { created: july },
          agent: "test",
          model,
          tools: {},
        } satisfies SessionV1.User)
        yield* work(session.id, "since", at - 1_000)
        const url = `/session/${session.id}`

        expect((yield* post(`${url}/revert`, { messageID: first })).status).toBe(400)
        const forked = yield* post(`${url}/fork`, { messageID: first })
        expect(forked.status).toBe(200)
        yield* SessionNs.use.remove(JSON.parse(forked.text).id)
      }),
    ),
    { git: true },
  )

  // One such row made this route fail for the whole session.
  it.instance(
    "says in its place that a V2 message could not be read, and gives the rest",
    withoutWatcher(
      Effect.gen(function* () {
        const session = yield* sessionScoped
        const { db } = yield* Database.Service
        const ids = yield* work(session.id, "five", Date.now())
        const url = `/session/${session.id}/message`
        const whole = yield* json<SessionV1.WithParts[]>(yield* request(url))
        const damage = (id: string) =>
          db.run(sql`UPDATE session_message SET data = '{"time":{"created":"yesterday"}}' WHERE id = ${id}`)
        const text = "This message could not be read."

        yield* damage(ids.edit)
        const step = yield* json<SessionV1.WithParts[]>(yield* request(url))
        expect([step[0], step[2]]).toEqual([whole[0], whole[2]])
        expect(step[1]).toMatchObject({
          info: {
            id: ids.edit,
            role: "assistant",
            parentID: whole[0].info.id,
            time: { created: whole[1].info.time.created },
          },
          parts: [{ type: "text", text }],
        })
        expect(yield* json(yield* request(`${url}/${ids.edit}`))).toEqual(step[1])

        yield* damage("msg_vector_five")
        const prompt = yield* json<SessionV1.WithParts[]>(yield* request(`${url}?limit=3`))
        expect(prompt.map((message) => message.info.id)).toEqual(whole.map((message) => message.info.id))
        expect(prompt[0]).toMatchObject({ info: { role: "user" }, parts: [{ type: "text", text }] })
        expect(prompt[2]).toEqual(whole[2])
      }),
    ),
    { git: true },
  )
})
